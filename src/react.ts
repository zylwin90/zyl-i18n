import ts from 'typescript';

/** React 的 t 函数绑定上下文；动态 namespace/prefix 不做猜测，避免错误诊断。 */
export interface TranslationContext {
  namespace?: string;
  keyPrefix?: string;
  unresolved?: boolean;
}
const literal = (node: ts.Node | undefined): string | undefined =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;

function namespaceValue(node: ts.Expression | undefined): string | undefined {
  return node && ts.isArrayLiteralExpression(node) ? literal(node.elements[0]) : literal(node);
}

function options(node: ts.Expression | undefined, inherited: TranslationContext): TranslationContext {
  const result = { ...inherited };
  if (!node) return result;
  if (!ts.isObjectLiteralExpression(node)) return { ...result, unresolved: true };
  for (const property of node.properties) {
    if (ts.isSpreadAssignment(property)) {
      result.unresolved = true;
      continue;
    }
    if (!ts.isPropertyAssignment(property)) continue;
    const name = property.name.getText().replace(/^['"]|['"]$/g, '');
    if (name !== 'ns' && name !== 'keyPrefix') continue;
    const value = name === 'ns' ? namespaceValue(property.initializer) : literal(property.initializer);
    if (value === undefined) result.unresolved = true;
    else if (name === 'ns') result.namespace = value;
    else result.keyPrefix = value;
  }
  return result;
}

/** 每个语法块独立记录 useTranslation 的 t/别名，避免同文件多个组件的 namespace 串用。 */
export function createReactResolver(source: ts.SourceFile) {
  const hooks = new Set(['useTranslation']);
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== 'react-i18next'
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings))
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === 'useTranslation') hooks.add(element.name.text);
      }
  }
  const environments = new Map<ts.Node, Map<string, TranslationContext | null>>();
  const scopeOf = (node: ts.Node): ts.Node => {
    let scope = node.parent;
    while (scope && !ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
    return scope ?? source;
  };
  const register = (scope: ts.Node, name: string, context: TranslationContext | null) => {
    const bindings = environments.get(scope) ?? new Map();
    bindings.set(name, context);
    environments.set(scope, bindings);
  };
  const names = (name: ts.BindingName): string[] =>
    ts.isIdentifier(name)
      ? [name.text]
      : name.elements.flatMap(element => (ts.isOmittedExpression(element) ? [] : names(element.name)));
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      const scope = scopeOf(node);
      for (const name of names(node.name)) register(scope, name, null);
      const init = node.initializer;
      if (
        ts.isVariableDeclaration(node) &&
        init &&
        ts.isCallExpression(init) &&
        ts.isIdentifier(init.expression) &&
        hooks.has(init.expression.text)
      ) {
        let context: TranslationContext = {};
        if (init.arguments[0]) {
          const namespace = namespaceValue(init.arguments[0]);
          context = namespace === undefined ? { unresolved: true } : { namespace };
        }
        context = options(init.arguments[1], context);
        if (ts.isObjectBindingPattern(node.name))
          for (const element of node.name.elements) {
            if ((element.propertyName ?? element.name).getText(source) === 't' && ts.isIdentifier(element.name))
              register(scope, element.name.text, context);
          }
        if (ts.isArrayBindingPattern(node.name)) {
          const first = node.name.elements[0];
          if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name))
            register(scope, first.name.text, context);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return (call: ts.CallExpression): TranslationContext | undefined => {
    let context: TranslationContext | undefined;
    if (ts.isIdentifier(call.expression)) {
      const name = call.expression.text;
      let scope: ts.Node | undefined = call;
      while (scope) {
        const bindings = environments.get(scope);
        if (bindings?.has(name)) {
          const bound = bindings.get(name);
          return bound === null
            ? undefined
            : options(literal(call.arguments[1]) !== undefined ? call.arguments[2] : call.arguments[1], bound ?? {});
        }
        scope = scope.parent;
      }
      if (name === 't' || name === '$t') context = {};
    } else if (
      ['i18n.t', 'i18next.t', 'props.t', 'this.props.t'].includes(call.expression.getText(source).replace(/\s/g, ''))
    )
      context = {};
    if (!context) return;
    // t('key', 'default text') 的第二个参数不是配置对象，不影响 key 定位。
    if (call.arguments[1] && literal(call.arguments[1]) !== undefined) return options(call.arguments[2], context);
    return options(call.arguments[1], context);
  };
}
