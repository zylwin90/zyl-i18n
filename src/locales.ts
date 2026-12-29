import { parseTree, type Node, type ParseError, printParseErrorCode } from 'jsonc-parser';
import ts from 'typescript';

/** 统一的资源记录：key 为点分路径，offset/length 指向属性名，供跳转定义使用。 */
export interface Message {
  key: string;
  value: string;
  offset: number;
  length: number;
}
/** 按文件扩展名选择解析器，将语言资源统一转换成 Message 数组。 */
export function parseMessages(text: string, filename = 'locale.json'): Message[] {
  if (/\.(?:ts|js)$/i.test(filename)) return parseScriptMessages(text, filename);
  const errors: ParseError[] = [];
  // 虽然库支持 JSONC，这里明确按严格 JSON 处理，并保留每个节点的源码位置。
  const root = parseTree(text, errors, {
    disallowComments: true,
    allowTrailingComma: false,
  });
  if (errors.length) throw new Error(errors.map(e => `${printParseErrorCode(e.error)} at ${e.offset}`).join(', '));
  if (!root || root.type !== 'object') throw new Error('Locale JSON must be an object');
  const messages: Message[] = [];
  // 递归拼接路径：{ Login: { login: '登录' } } → Login.login。
  // JSON 当前只收集字符串叶子；数组及其他类型不会生成翻译记录。
  const walk = (node: Node, path: string[]): void => {
    if (node.type === 'object') {
      for (const property of node.children ?? []) {
        const [key, value] = property.children ?? [];
        if (key && value) {
          if (value.type === 'string')
            messages.push({
              key: [...path, String(key.value)].join('.'),
              value: value.value,
              offset: key.offset,
              length: key.length,
            });
          else walk(value, [...path, String(key.value)]);
        }
      }
    }
  };
  walk(root, []);
  return messages;
}

/** en.ts 按文件名取语言；en/common.ts 按第一层目录取语言，不增加 common 前缀。 */
export function localeFromPath(relativePath: string): string {
  const parts = relativePath.replace(/\\/g, '/').split('/');
  return normalizeLocale(parts.length > 1 ? parts[0] : parts[0].replace(/\.(?:json|ts|js)$/i, ''));
}

/** 让文件名 zh_CN 和配置 zh-CN 使用同一个索引键，并统一标准语言名的大小写。 */
export function normalizeLocale(locale: string): string {
  const normalized = locale.replace(/_/g, '-');
  try {
    return Intl.getCanonicalLocales(normalized)[0] ?? normalized;
  } catch {
    // 非标准的自定义语言名保留下来，避免配置读取直接失败。
    return normalized;
  }
}

/** 识别与资源放在同一目录的 vue-i18n 初始化脚本，避免把实例当成译文对象。 */
export function isI18nSetupFile(text: string, filename: string): boolean {
  if (!/\.(?:ts|js)$/i.test(filename)) return false;
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
  // 记录 createI18n 的实际导入名称，同时支持别名和命名空间导入。
  const factories = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== 'vue-i18n'
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === 'createI18n') factories.add(element.name.text);
      }
    }
  }
  // 文件中调用了这些工厂函数时，认为它是初始化模块；这是一项静态识别规则。
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (ts.isIdentifier(expression) && factories.has(expression.text)) found = true;
      if (
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        namespaces.has(expression.expression.text) &&
        expression.name.text === 'createI18n'
      )
        found = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** 静态值只允许字符串或嵌套对象；属性名节点保留下来，以便展开后仍能精确跳转。 */
type StaticValue = string | Map<string, { value: StaticValue; name: ts.PropertyName }>;

/**
 * TS/JS 静态解析流程：建语法树 → 收集本地 const 和默认导出 → 求静态值 → 展平路径。
 * 全程不执行用户模块；import、函数调用、getter 等无法静态确定的值会报错。
 */
function parseScriptMessages(text: string, filename: string): Message[] {
  const source = ts.createSourceFile(
    filename,
    text,
    ts.ScriptTarget.Latest,
    true,
    /\.ts$/i.test(filename) ? ts.ScriptKind.TS : ts.ScriptKind.JS
  );
  // 语法错误直接交给上层记录；不使用残缺资源生成缺失 key 诊断。
  const syntax = (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (syntax.length) throw new Error(ts.flattenDiagnosticMessageText(syntax[0].messageText, '\n'));
  // const messages = {...}; export default messages：先记下变量对应的初始化表达式。
  const bindings = new Map<string, ts.Expression>();
  let exported: ts.Expression | undefined;
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Const) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer)
          bindings.set(declaration.name.text, declaration.initializer);
      }
    }
    // ESM 默认导出：export default {...} 或 export default messages。
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) exported = statement.expression;
    // 兼容 export { messages as default }，不追踪其他模块的重新导出。
    if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        if (element.name.text === 'default') exported = element.propertyName ?? element.name;
      }
    }
    // CommonJS 导出：module.exports = {...}。
    if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression)) {
      const expression = statement.expression;
      if (
        expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        expression.left.getText(source).replace(/\s/g, '') === 'module.exports'
      )
        exported = expression.right;
    }
  }
  if (!exported) throw new Error('Expected export default or module.exports with a static locale object');
  // 只记录当前递归链中的变量，检测 a → b → a；解析完后移除，允许重复引用同一常量。
  const active = new Set<string>();
  const evaluate = (expression: ts.Expression): StaticValue => {
    // 括号、as const、类型断言和 satisfies 不改变要读取的对象值，剥掉外层继续解析。
    if (
      ts.isParenthesizedExpression(expression) ||
      ts.isAsExpression(expression) ||
      ts.isSatisfiesExpression(expression) ||
      ts.isTypeAssertionExpression(expression)
    )
      return evaluate(expression.expression);
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text;
    if (ts.isIdentifier(expression)) {
      // 标识符只在本文件的 const 表中查找，不加载依赖、不读取运行时变量。
      const initializer = bindings.get(expression.text);
      if (!initializer || active.has(expression.text))
        throw new Error(
          `Cannot statically resolve ${expression.text} (imports, mutable bindings and cycles are unsupported)`
        );
      active.add(expression.text);
      try {
        return evaluate(initializer);
      } finally {
        active.delete(expression.text);
      }
    }
    if (ts.isObjectLiteralExpression(expression)) {
      const object: Extract<StaticValue, Map<unknown, unknown>> = new Map();
      for (const property of expression.properties) {
        if (ts.isSpreadAssignment(property)) {
          // 按源码顺序合并 ...base；后面的同名属性覆盖前面的值，保留原属性的定义位置。
          const spread = evaluate(property.expression);
          if (typeof spread === 'string') throw new Error('Locale spreads must be static objects');
          for (const [key, value] of spread) object.set(key, value);
          continue;
        }
        if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property))
          throw new Error('Locale methods and accessors are unsupported');
        // 支持普通属性、可静态确定的计算属性名，以及 { common } 这样的简写属性。
        const name = property.name;
        const key = ts.isComputedPropertyName(name) ? evaluate(name.expression) : name.text;
        if (typeof key !== 'string') throw new Error('Locale property keys must be static strings');
        const value = evaluate(ts.isShorthandPropertyAssignment(property) ? property.name : property.initializer);
        object.set(key, { value, name });
      }
      return object;
    }
    throw new Error(
      `Unsupported locale expression at ${expression.getStart(source)}: only static strings, objects and local const references are supported`
    );
  };
  // 默认导出的根值必须是对象，最后统一展平为点分 key。
  const root = evaluate(exported);
  if (typeof root === 'string') throw new Error('Locale export must be an object');
  const messages: Message[] = [];
  function walk(object: Exclude<StaticValue, string>, path: string[]): void {
    for (const [key, { value, name }] of object) {
      const parts = [...path, key];
      if (typeof value === 'string')
        messages.push({
          key: parts.join('.'),
          value,
          offset: name.getStart(source),
          length: name.getWidth(source),
        });
      else walk(value, parts);
    }
  }
  walk(root, []);
  return messages;
}
