import * as vscode from 'vscode';
import { parseMessages, localeFromPath, normalizeLocale, isI18nSetupFile, type Message } from './locales';
import { references, completionReference } from './references';
import { defaultSettings, validLocalePath } from './config';
import { configFilename, discoverProjects, excluded, projectFor, contains, type Project } from './projects';
import { lookupKey, completionKey, resourceNamespace } from './keys';
import type { Reference } from './references';

/** 译文加上文件 URI 和行列范围，所有编辑器功能共用这一条定义记录。 */
interface Entry extends Message {
  uri: vscode.Uri;
  range: vscode.Range;
}
/** 每个配置根目录各有一份索引，子项目同名 key 不会互相覆盖。 */
interface Index {
  signature: string;
  // 语言 → key → 定义列表；重复 key 保留多个位置，跳转时可以全部返回。
  locales: Map<string, Map<string, Entry[]>>;
  reactLocales: Map<string, Map<string, Entry[]>>;
  // 任一资源解析失败时设为 false，暂停该工作区的缺失诊断，避免因索引不全而误报。
  valid: boolean;
}
const languages = new Set(['vue', 'typescript', 'javascript', 'typescriptreact', 'javascriptreact']);

/**
 * 插件入口。建议按以下顺序阅读本文件：
 * reload 建资源索引 → entriesFor 查译文 → updateInline 绘制 → 事件监听驱动更新。
 * 最后注册 Hover、Definition、Completion 三类 Provider，供编辑器按需调用。
 */
export async function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel('zyl-i18n');
  const diagnostics = vscode.languages.createDiagnosticCollection('zylI18n');
  const configurationDiagnostics = vscode.languages.createDiagnosticCollection('zylI18n-config');
  // 原位显示的关键：在视觉上隐藏原字符串，再通过 after 装饰绘制译文，不修改文档。
  // font-size 通过样式字符串注入，并非原生的“文本替换”接口，需要关注编辑器兼容性。
  const inline = vscode.window.createTextEditorDecorationType({
    textDecoration: 'none; font-size: 0;',
    // 在范围两端输入时不自动扩张旧装饰；内容变更后会重新计算范围。
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
  });
  // 用配置所在项目根 URI 做键；没有独立配置时，兼容旧工作区设置。
  const indexes = new Map<string, Index>();
  let projects: Project[] = [];
  const dirtyProjects = new Set<string>();
  let fullReload = true;
  // 保存实际应用的装饰，供宿主测试检查；WeakMap 不阻止关闭的编辑器被回收。
  const inlinePreviews = new WeakMap<vscode.TextEditor, readonly vscode.DecorationOptions[]>();
  // 每次资源变化递增版本号：异步扫描完成时若版本已过期，就丢弃旧结果。
  let generation = 0;
  let disposed = false;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  // 普通代码编辑按文档分别防抖，避免多个编辑器互相取消更新。
  const documentTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // 独立配置使用自己的默认值，不继承父目录的源语言或资源路径。
  const settingsFor = (uri: vscode.Uri) => projectFor(projects, uri)?.settings ?? defaultSettings;
  // 显式配置优先；auto 识别 JSX/TSX 和项目 package.json 中的 React 依赖。
  const reactFor = (uri: vscode.Uri) => {
    const project = projectFor(projects, uri);
    if (project?.settings.framework === 'vue') return false;
    if (uri.path.endsWith('.vue')) return false;
    return !!project?.react || /\.[jt]sx$/i.test(uri.path);
  };
  const indexFor = (uri: vscode.Uri) => {
    const project = projectFor(projects, uri);
    return project ? indexes.get(project.root.toString()) : undefined;
  };
  // 引用记录不含引号；查找时左右扩一位，让点击引号边缘也能定位到调用。
  const referencesFor = (document: vscode.TextDocument) =>
    references(document.getText(), document.languageId === 'vue', document.languageId, reactFor(document.uri));
  const locate = (document: vscode.TextDocument, offset: number) =>
    referencesFor(document).find(r => offset >= r.start - 1 && offset <= r.end + 1);
  // 显示语言中找不到当前 key 时，回退到源语言；两边都没有则返回空数组。
  const messagesFor = (uri: vscode.Uri) => (reactFor(uri) ? indexFor(uri)?.reactLocales : indexFor(uri)?.locales);
  const entriesFor = (uri: vscode.Uri, ref: Reference): Entry[] => {
    const index = indexFor(uri);
    const settings = settingsFor(uri);
    const key = lookupKey(ref, reactFor(uri), settings.defaultNamespace);
    if (key === undefined) return [];
    const locales = messagesFor(uri);
    return (
      locales?.get(normalizeLocale(settings.displayLocale))?.get(key) ??
      locales?.get(normalizeLocale(settings.sourceLocale))?.get(key) ??
      []
    );
  };
  /** 为当前编辑器计算并应用原位译文；每次提交完整列表，也就清除了失效的旧装饰。 */
  function updateInline(editor: vscode.TextEditor): vscode.DecorationOptions[] {
    const document = editor.document;
    if (!languages.has(document.languageId)) return [];
    const fontSize = vscode.workspace.getConfiguration('editor', document.uri).get<number>('fontSize', 14);
    const options: vscode.DecorationOptions[] = [];
    if (settingsFor(document.uri).inlineTranslations) {
      for (const ref of referencesFor(document)) {
        // 重复定义暂取第一条显示；没有译文时保留原始 key。
        const entry = entriesFor(document.uri, ref)[0];
        if (!entry) continue;
        // 装饰覆盖字符串及其引号，因此视觉上从 t('key') 变成 t(译文)。
        const range = new vscode.Range(document.positionAt(ref.start - 1), document.positionAt(ref.end + 1));
        // 任意光标或选区触碰字符串时，跳过该装饰，露出原 key，方便编辑、选择与复制。
        if (editor.selections.some(selection => !!range.intersection(selection))) continue;
        options.push({
          range,
          renderOptions: {
            after: {
              // 将多行译文压为单行标签；原始译文仍保留在索引和面板中。
              contentText: entry.value.replace(/[\r\n\t]+/g, ' '),
              color: new vscode.ThemeColor('descriptionForeground'),
              backgroundColor: new vscode.ThemeColor('textCodeBlock.background'),
              border: '1px solid',
              borderColor: new vscode.ThemeColor('editorWidget.border'),
              // 原字符串字号为零，绘制标签时要恢复编辑器当前字号。
              textDecoration: `none; font-size: ${fontSize}px; border-radius: 3px;`,
              margin: '0 1px',
            },
          },
        });
      }
    }
    editor.setDecorations(inline, options);
    inlinePreviews.set(editor, options);
    return options;
  }
  /** 同一文档可以出现在多个分栏中，每个可见编辑器都要单独绘制。 */
  function updateVisibleInline(): void {
    for (const editor of vscode.window.visibleTextEditors) updateInline(editor);
  }
  /** 仅检查静态 key 在源语言中是否存在，不检查每种目标语言的翻译完整率。 */
  function updateDiagnostics(document: vscode.TextDocument): void {
    if (!languages.has(document.languageId)) return;
    const settings = settingsFor(document.uri);
    const index = indexFor(document.uri);
    const sourceLocale = normalizeLocale(settings.sourceLocale);
    const source = messagesFor(document.uri)?.get(sourceLocale);
    if (!settings.diagnostics || !index?.valid || !source) {
      // 关闭功能、资源不完整或未加载源语言时，同时移除已有警告。
      diagnostics.delete(document.uri);
      return;
    }
    diagnostics.set(
      document.uri,
      referencesFor(document)
        .filter(ref => {
          const key = lookupKey(ref, reactFor(document.uri), settings.defaultNamespace);
          return ref.key && key !== undefined && !source.has(key);
        })
        .map(ref => {
          const diagnostic = new vscode.Diagnostic(
            new vscode.Range(document.positionAt(ref.start), document.positionAt(ref.end)),
            `翻译 key "${ref.key}" 在源语言 ${sourceLocale} 中不存在。`,
            vscode.DiagnosticSeverity.Warning
          );
          diagnostic.source = 'zyl-i18n';
          diagnostic.code = 'missing-key';
          return diagnostic;
        })
    );
  }
  /**
   * 先发现项目边界，再按项目加载。未变化的项目复用索引；
   * 父项目扫描到子项目资源时跳过，保证嵌套目录也不会串用译文。
   */
  async function reload(force = true): Promise<void> {
    const current = ++generation;
    const discovered = await discoverProjects();
    const next = new Map<string, Index>();
    const failures: [vscode.Uri, vscode.Diagnostic[]][] = [];
    for (const project of discovered) {
      const id = project.root.toString();
      const boundaries = discovered
        .filter(child => contains(project.root, child.root))
        .map(child => child.root.toString())
        .sort();
      const signature = JSON.stringify([project.signature, boundaries]);
      const cached = indexes.get(id);
      if (!force && !fullReload && !dirtyProjects.has(id) && cached?.signature === signature) {
        next.set(id, cached);
        continue;
      }
      const index: Index = {
        locales: new Map(),
        reactLocales: new Map(),
        valid: !project.error,
        signature,
      };
      next.set(id, index);
      if (project.error) {
        output.appendLine(`配置无效 ${project.configUri?.fsPath}: ${project.error}`);
        if (project.configUri)
          failures.push([
            project.configUri,
            [new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), project.error, vscode.DiagnosticSeverity.Error)],
          ]);
        continue;
      }
      const seen = new Set<string>();
      for (const path of project.settings.localePaths) {
        if (!validLocalePath(path)) {
          output.appendLine(`忽略无效目录（必须为项目相对路径）：${path}`);
          index.valid = false;
          continue;
        }
        const base = vscode.Uri.joinPath(project.root, path);
        const files = await vscode.workspace.findFiles(new vscode.RelativePattern(base, '**/*.{json,ts,js}'), excluded);
        for (const uri of files.sort((a, b) => a.toString().localeCompare(b.toString()))) {
          if (/\.d\.ts$/i.test(uri.path) || uri.path.endsWith('/' + configFilename)) continue;
          if (projectFor(discovered, uri)?.root.toString() !== id || seen.has(uri.toString())) continue;
          seen.add(uri.toString());
          try {
            // 读取缓冲区以支持未保存的译文；跳过 createI18n 初始化脚本。
            const document = await vscode.workspace.openTextDocument(uri);
            if (isI18nSetupFile(document.getText(), uri.path)) continue;
            const locale = localeFromPath(uri.path.slice(base.path.length + 1));
            const namespace = resourceNamespace(
              uri.path.slice(base.path.length + 1),
              project.settings.defaultNamespace
            );
            const messages = index.locales.get(locale) ?? new Map<string, Entry[]>();
            const reactMessages = index.reactLocales.get(locale) ?? new Map<string, Entry[]>();
            index.locales.set(locale, messages);
            index.reactLocales.set(locale, reactMessages);
            for (const message of parseMessages(document.getText(), uri.path)) {
              const entries = messages.get(message.key) ?? [];
              entries.push({
                ...message,
                uri,
                range: new vscode.Range(
                  document.positionAt(message.offset),
                  document.positionAt(message.offset + message.length)
                ),
              });
              messages.set(message.key, entries);
              const namespacedKey = namespace + ':' + message.key;
              const reactEntries = reactMessages.get(namespacedKey) ?? [];
              reactEntries.push(entries[entries.length - 1]);
              reactMessages.set(namespacedKey, reactEntries);
              if (entries.length > 1) output.appendLine(`重复 key：${id} / ${locale}:${message.key}`);
            }
          } catch (error) {
            index.valid = false;
            output.appendLine(`无法加载 ${uri.fsPath}: ${String(error)}`);
          }
        }
      }
    }
    // 配置错误的缓存也需要重新显示到 Problems 面板。
    for (const project of discovered) {
      if (
        project.error &&
        project.configUri &&
        !failures.some(([uri]) => uri.toString() === project.configUri!.toString())
      ) {
        failures.push([
          project.configUri,
          [new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), project.error, vscode.DiagnosticSeverity.Error)],
        ]);
      }
    }
    if (disposed || current !== generation) return;
    projects = discovered;
    indexes.clear();
    for (const [id, index] of next) indexes.set(id, index);
    dirtyProjects.clear();
    fullReload = false;
    configurationDiagnostics.clear();
    for (const [uri, items] of failures) configurationDiagnostics.set(uri, items);
    diagnostics.clear();
    for (const document of vscode.workspace.textDocuments) updateDiagnostics(document);
    updateVisibleInline();
  }
  /** 资源变化仅使所属项目失效；配置变化通过签名和项目边界决定重建范围。 */
  function scheduleReload(uri?: vscode.Uri, all = false): void {
    ++generation;
    if (all) fullReload = true;
    if (uri) {
      const project = projectFor(projects, uri);
      if (project) dirtyProjects.add(project.root.toString());
    }
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = undefined;
      void reload(false).catch(error => output.appendLine(String(error)));
    }, 180);
  }

  // Provider 只服务这些代码语言；文件监听还会通过 isLocaleFile 限定到配置的资源目录。
  const selector: vscode.DocumentSelector = [...languages].map(language => ({
    language,
  }));
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.{json,ts,js}');
  /** 判断文件是否属于当前工作区的语言资源目录，供监听器和跳转命令共用。 */
  function isLocaleFile(uri: vscode.Uri): boolean {
    const project = projectFor(projects, uri);
    if (!project || isProjectConfig(uri) || !/\.(?:json|ts|js)$/i.test(uri.path)) return false;
    return project.settings.localePaths
      .filter(validLocalePath)
      .some(path => contains(vscode.Uri.joinPath(project.root, path), uri));
  }
  function isProjectConfig(uri: vscode.Uri): boolean {
    return uri.path.endsWith('/' + configFilename) && !!vscode.workspace.getWorkspaceFolder(uri);
  }
  function resourceChanged(uri: vscode.Uri): void {
    if (isProjectConfig(uri)) scheduleReload();
    else if (uri.path.endsWith('/package.json')) scheduleReload();
    else if (isLocaleFile(uri)) scheduleReload(uri);
  }
  // 注册的监听、命令、Provider 和装饰都交给 subscriptions，停用插件时统一释放。
  context.subscriptions.push(
    output,
    diagnostics,
    configurationDiagnostics,
    watcher,
    inline,
    vscode.window.onDidChangeVisibleTextEditors(updateVisibleInline),
    vscode.window.onDidChangeTextEditorSelection(event => {
      // 先按新光标位置恢复或隐藏 key；仅鼠标点击翻译调用时主动打开面板。
      updateInline(event.textEditor);
      if (
        event.kind === vscode.TextEditorSelectionChangeKind.Mouse &&
        event.textEditor === vscode.window.activeTextEditor &&
        locate(event.textEditor.document, event.textEditor.document.offsetAt(event.selections[0].active))
      ) {
        void vscode.commands.executeCommand('editor.action.showHover');
      }
    }),
    // 多语言面板中的 ↗ 链接调用此命令；只允许打开配置资源目录中的文件。
    vscode.commands.registerCommand(
      'zyl-i18n.openTranslation',
      async (uri: string, line: number, character: number) => {
        if (typeof uri !== 'string' || !Number.isInteger(line) || !Number.isInteger(character)) return;
        const target = vscode.Uri.parse(uri);
        if (!isLocaleFile(target)) return;
        const document = await vscode.workspace.openTextDocument(target);
        const position = new vscode.Position(Math.max(0, line), Math.max(0, character));
        await vscode.window.showTextDocument(document, {
          selection: new vscode.Range(position, position),
        });
      }
    ),
    vscode.commands.registerCommand('zyl-i18n.reload', () => reload()),
    watcher.onDidCreate(uri => {
      resourceChanged(uri);
    }),
    watcher.onDidChange(uri => {
      resourceChanged(uri);
    }),
    watcher.onDidDelete(uri => {
      resourceChanged(uri);
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => scheduleReload(undefined, true)),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('zylI18n')) scheduleReload(undefined, true);
      if (event.affectsConfiguration('editor.fontSize')) updateVisibleInline();
    }),
    vscode.workspace.onDidOpenTextDocument(updateDiagnostics),
    vscode.workspace.onDidCloseTextDocument(document => {
      // 释放文档计时器和诊断；资源文档关闭后重新读取，避免保留已放弃的编辑内容。
      diagnostics.delete(document.uri);
      const key = document.uri.toString();
      clearTimeout(documentTimers.get(key));
      documentTimers.delete(key);
      resourceChanged(document.uri);
    }),
    vscode.workspace.onDidChangeTextDocument(event => {
      // 资源变化走整体索引重建；代码变化防抖 150ms 后刷新诊断与可见译文。
      if (!event.contentChanges.length) return;
      resourceChanged(event.document.uri);
      if (languages.has(event.document.languageId)) {
        const key = event.document.uri.toString();
        clearTimeout(documentTimers.get(key));
        documentTimers.set(
          key,
          setTimeout(() => {
            documentTimers.delete(key);
            if (!event.document.isClosed) {
              updateDiagnostics(event.document);
              updateVisibleInline();
            }
          }, 150)
        );
      }
    }),
    // 面板使用原生 Hover：既可悬停显示，也可由鼠标点击事件主动唤起。
    vscode.languages.registerHoverProvider(selector, {
      provideHover(document, position) {
        const ref = locate(document, document.offsetAt(position));
        if (!ref) return;
        const index = indexFor(document.uri);
        if (!index) return;
        const markdown = new vscode.MarkdownString();
        // 只信任插件自己的跳转命令；译文通过 appendText 添加，避免被解释为 Markdown。
        markdown.isTrusted = { enabledCommands: ['zyl-i18n.openTranslation'] };
        const key = lookupKey(ref, reactFor(document.uri), settingsFor(document.uri).defaultNamespace);
        if (key === undefined) return;
        for (const [locale, messages] of messagesFor(document.uri) ?? []) {
          for (const entry of messages.get(key) ?? []) {
            // command: 链接使用 URI 编码的 JSON 数组传递文件与行列，避免特殊字符破坏链接。
            const args = encodeURIComponent(
              JSON.stringify([entry.uri.toString(), entry.range.start.line, entry.range.start.character])
            );
            markdown.appendText(`${locale.toUpperCase()}  ${entry.value}`);
            markdown.appendMarkdown(`  [↗](command:zyl-i18n.openTranslation?${args} "跳转到翻译")\n\n`);
          }
        }
        return new vscode.Hover(
          markdown,
          new vscode.Range(document.positionAt(ref.start), document.positionAt(ref.end))
        );
      },
    }),
    // F12 / Ctrl+单击：沿用显示语言优先、源语言回退的查找规则，并返回所有重复定义。
    vscode.languages.registerDefinitionProvider(selector, {
      provideDefinition(document, position) {
        const ref = locate(document, document.offsetAt(position));
        return ref ? entriesFor(document.uri, ref).map(entry => new vscode.Location(entry.uri, entry.range)) : [];
      },
    }),
    // 引号、反引号或点号触发补全，Ctrl+Space 也可主动调用。
    vscode.languages.registerCompletionItemProvider(
      selector,
      {
        provideCompletionItems(document, position) {
          const ref = completionReference(
            document.getText(),
            document.offsetAt(position),
            document.languageId === 'vue',
            document.languageId,
            reactFor(document.uri)
          );
          if (!ref) return [];
          const index = indexFor(document.uri);
          // 汇总所有语言的 key 并去重；最终候选匹配由编辑器处理。
          const keys = new Set<string>();
          for (const messages of messagesFor(document.uri)?.values() ?? [])
            for (const indexKey of messages.keys()) {
              const key = completionKey(
                indexKey,
                ref,
                reactFor(document.uri),
                settingsFor(document.uri).defaultNamespace
              );
              if (key !== undefined) keys.add(key);
            }
          return [...keys].sort().map(key => {
            const item = new vscode.CompletionItem(key, vscode.CompletionItemKind.Value);
            // 替换整个 key，避免在字符串中间接受补全后重复保留原来的后缀。
            item.range = new vscode.Range(document.positionAt(ref.start), document.positionAt(ref.end));
            item.insertText = key;
            const entry = entriesFor(document.uri, { ...ref, key })[0];
            item.detail = entry?.value;
            item.documentation = new vscode.MarkdownString().appendText(entry?.value ?? key);
            return item;
          });
        },
      },
      "'",
      '"',
      '`',
      '.'
    ),
    {
      dispose() {
        // 计时器不是 VS Code 的 Disposable，需要手动清理；同时使尚未结束的扫描失效。
        disposed = true;
        ++generation;
        if (reloadTimer) clearTimeout(reloadTimer);
        for (const timer of documentTimers.values()) clearTimeout(timer);
      },
    }
  );
  // 首次激活立即加载一次，不需要用户移动鼠标或执行刷新命令。
  await reload();
  // 暴露预览刷新和读取接口，宿主测试据此验证真实应用的装饰，不修改源码内容。
  return {
    refreshInlinePreview: updateInline,
    getInlinePreview: (editor: vscode.TextEditor) => inlinePreviews.get(editor) ?? [],
  };
}
