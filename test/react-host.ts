import * as vscode from 'vscode';
import assert from 'node:assert/strict';

interface Api {
  getInlinePreview(editor: vscode.TextEditor): readonly vscode.DecorationOptions[];
}

/** 在父目录打开混合 Vue/React 子项目，验证真实 JSX/TSX 编辑器功能及 namespace 隔离。 */
export async function testReact(api: Api): Promise<void> {
  const root = vscode.workspace.workspaceFolders![0].uri;
  const open = async (path: string) => {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, path));
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    for (let i = 0; i < 80 && !api.getInlinePreview(editor).length; i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    return {
      document,
      editor,
      labels: api.getInlinePreview(editor).map(item => item.renderOptions?.after?.contentText),
    };
  };
  const tsx = await open('react-app/src/App.tsx');
  assert.equal(tsx.document.languageId, 'typescriptreact');
  assert.ok(tsx.labels.includes('React保存') && tsx.labels.includes('React取消') && tsx.labels.includes('React账户'));
  const position = tsx.document.positionAt(tsx.document.getText().indexOf("t('save')") + 4);
  const targets = await vscode.commands.executeCommand<vscode.Location[]>(
    'vscode.executeDefinitionProvider',
    tsx.document.uri,
    position
  );
  assert.ok(targets.length === 1 && targets[0].uri.path.endsWith('/react-app/public/locales/zh_CN/common.ts'));
  const completion = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider',
    tsx.document.uri,
    position
  );
  assert.ok(completion.items.some(item => item.label === 'save'));
  assert.ok(completion.items.some(item => item.label === 'cancel'));
  assert.ok(
    !completion.items.some(item => item.label === 'title' || item.label === 'onlyA' || item.label === 'buttons.save')
  );
  const missing = vscode.languages.getDiagnostics(tsx.document.uri).filter(item => item.source === 'zyl-i18n');
  assert.equal(missing.length, 1);
  assert.equal(tsx.document.getText(missing[0].range), 'missing');
  const jsx = await open('react-app/src/Panel.jsx');
  assert.equal(jsx.document.languageId, 'javascriptreact');
  assert.ok(jsx.labels.includes('React默认译文') && jsx.labels.includes('React取消'));
  const js = await open('react-app/src/utils.js');
  assert.ok(js.labels.includes('React默认译文'), 'React package.json detection also works for ordinary JS files');
  const vue = await open('project-a/src/App.vue');
  assert.ok(vue.labels.includes('项目A保存') && !vue.labels.includes('React保存'));
  assert.equal(tsx.document.isDirty, false);
}
