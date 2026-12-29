import ts from 'typescript';
import { parse } from '@vue/compiler-sfc';
import { createReactResolver, type TranslationContext } from './react';
import { baseParse, NodeTypes, type RootNode, type TemplateChildNode } from '@vue/compiler-dom';

/** 一次静态翻译调用；start/end 是整个文档中的偏移，不含引号，end 为右开边界。 */
export interface Reference extends TranslationContext {
  key: string;
  start: number;
  end: number;
}
/** 从 Vue 文件提取的脚本或模板表达式，offset 用于还原其在原文件中的位置。 */
interface Segment {
  text: string;
  offset: number;
}

/** 拆分可分析的代码片段，跳过样式、模板普通文本和 HTML 注释。 */
function segments(text: string, vue: boolean): Segment[] {
  // 普通 JS/TS 文件不需要拆分，整份内容直接交给 TypeScript 解析。
  if (!vue) return [{ text, offset: 0 }];
  // SFC 解析器负责定位 template、script 和 script setup 各块。
  const { descriptor } = parse(text);
  const result: Segment[] = [];
  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (block) result.push({ text: block.content, offset: block.loc.start.offset });
  }
  if (descriptor.template) {
    const block = descriptor.template;
    // 编辑过程中模板可能暂时不完整，允许恢复解析，避免一次语法错误中断所有功能。
    const root = baseParse(block.content, { onError: () => {} });
    const visit = (node: RootNode | TemplateChildNode): void => {
      if (node.type === NodeTypes.INTERPOLATION && node.content.type === NodeTypes.SIMPLE_EXPRESSION) {
        // {{ $t('key') }}：取出插值内部表达式；块偏移 + 表达式偏移 = 原文件偏移。
        result.push({
          text: node.content.content,
          offset: block.loc.start.offset + node.content.loc.start.offset,
        });
      }
      if (node.type === NodeTypes.ELEMENT) {
        // :title="$t('key')"、@click="t('key')" 等指令也可能包含翻译调用。
        for (const prop of node.props) {
          if (prop.type === NodeTypes.DIRECTIVE && prop.exp?.type === NodeTypes.SIMPLE_EXPRESSION) {
            result.push({
              text: prop.exp.content,
              offset: block.loc.start.offset + prop.exp.loc.start.offset,
            });
          }
        }
      }
      if (node.type === NodeTypes.ROOT || node.type === NodeTypes.ELEMENT) {
        for (const child of node.children) visit(child);
      }
    };
    visit(root);
  }
  return result;
}

/** 目前按调用名称识别，不追踪 useI18n 的解构别名、导入关系或变量作用域。 */
function isTranslationCall(expression: ts.LeftHandSideExpression, source: ts.SourceFile): boolean {
  const name = expression.getText(source).replace(/\s/g, '');
  return ['t', '$t', 'this.$t', 'i18n.global.t'].includes(name);
}

/** 遍历语法树，提取 t('key') 等调用，供原位显示、面板、跳转和诊断共同使用。 */
export function references(text: string, vue = false, language = 'typescript', react = false): Reference[] {
  const result: Reference[] = [];
  for (const segment of segments(text, vue)) {
    const source = ts.createSourceFile(
      'expression.ts',
      segment.text,
      ts.ScriptTarget.Latest,
      true,
      language === 'typescriptreact'
        ? ts.ScriptKind.TSX
        : language === 'javascriptreact'
          ? ts.ScriptKind.JSX
          : ts.ScriptKind.TS
    );
    const resolve = react ? createReactResolver(source) : () => undefined;
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        (react ? resolve(node) !== undefined : isTranslationCall(node.expression, source))
      ) {
        // 只认第一个参数中的静态字符串；t(variable)、t(`prefix.${value}`) 无法确定，跳过。
        const argument = node.arguments[0];
        if (argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) {
          result.push({
            ...(react ? resolve(node) : {}),
            key: argument.text,
            // 字符串节点范围包含引号，因此左右各缩一位，只记录 key 本身。
            start: segment.offset + argument.getStart(source) + 1,
            end: segment.offset + argument.getEnd() - 1,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return result;
}

/** 查找补全位置；除完整字符串外，也尝试恢复 t('com 这类尚未输入完的字符串。 */
export function completionReference(
  text: string,
  offset: number,
  vue = false,
  language = 'typescript',
  react = false
): Reference | undefined {
  // 完整 key 使用整个字符串范围，接受补全时可以同时替换光标后面的旧内容。
  const existing = references(text, vue, language, react).find(ref => offset >= ref.start && offset <= ref.end);
  if (existing) return existing;
  // 常规识别失败后，只在光标所在片段中尝试容错解析。
  for (const segment of segments(text, vue)) {
    if (offset < segment.offset || offset > segment.offset + segment.text.length) continue;
    const source = ts.createSourceFile(
      'completion.ts',
      segment.text,
      ts.ScriptTarget.Latest,
      true,
      language === 'typescriptreact'
        ? ts.ScriptKind.TSX
        : language === 'javascriptreact'
          ? ts.ScriptKind.JSX
          : ts.ScriptKind.TS
    );
    const resolve = react ? createReactResolver(source) : () => undefined;
    let found: Reference | undefined;
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        (react ? resolve(node) !== undefined : isTranslationCall(node.expression, source))
      ) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) {
          const start = segment.offset + arg.getStart(source) + 1;
          const end = segment.offset + arg.end;
          // 不完整字符串只替换已输入的前缀，避免吞掉后面的其他代码。
          if (offset >= start && offset <= end)
            found = {
              ...(react ? resolve(node) : {}),
              key: text.slice(start, offset),
              start,
              end: offset,
            };
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (found) return found;
  }
  return undefined;
}
