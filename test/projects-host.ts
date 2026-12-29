import * as vscode from 'vscode';
import assert from 'node:assert/strict';

interface Api {
  getInlinePreview(editor: vscode.TextEditor): readonly vscode.DecorationOptions[];
}

/** 在用户实际父目录中只读验证两个不同业务项目，避免仅依赖合成样例。 */
export async function testParentProjects(api: Api): Promise<void> {
  const root = vscode.workspace.workspaceFolders![0].uri;
  for (const [file, key, localeDirectory] of [
    ['test/src/h5App.vue', 'validationRules.loading', '/test/src/lang/'],
    ['Esign-admin/src/App.vue', 'Base.loading', '/Esign-admin/src/lang/'],
  ]) {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, file));
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    for (let i = 0; i < 80 && !api.getInlinePreview(editor).length; i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(api.getInlinePreview(editor).length > 0, '父目录打开时自动显示：' + file);
    const position = document.positionAt(document.getText().indexOf(key) + 2);
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      document.uri,
      position
    );
    assert.ok(
      definitions.length > 0 && definitions.every(item => item.uri.path.includes(localeDirectory)),
      '定义只来自本项目：' + file
    );
    assert.equal(document.isDirty, false);
  }
}

/** 同一个父目录下的实际宿主测试，不将子目录添加为工作区根。 */
export async function testProjects(api: Api): Promise<void> {
  const root = vscode.workspace.workspaceFolders![0].uri;
  const open = async (path: string) => {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, path));
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    return { document, editor, position: document.positionAt(document.getText().indexOf('shared') + 2) };
  };
  const labels = (editor: vscode.TextEditor) =>
    api.getInlinePreview(editor).map(item => item.renderOptions?.after?.contentText);
  const waitFor = async (predicate: () => boolean, message: string) => {
    for (let i = 0; i < 80; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(predicate(), message);
  };
  const a = await open('project-a/src/App.vue');
  await waitFor(() => labels(a.editor).includes('项目A保存'), 'A 自动加载最近项目配置');
  assert.ok(vscode.languages.getDiagnostics(a.document.uri).some(item => item.message.includes('onlyB')));
  const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
    'vscode.executeDefinitionProvider',
    a.document.uri,
    a.position
  );
  assert.ok(
    definitions.every(item => item.uri.path.endsWith('/project-a/src/lang/zh_CN.ts')) && definitions.length === 1
  );
  const completion = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider',
    a.document.uri,
    a.position
  );
  assert.ok(completion.items.some(item => item.label === 'onlyA'));
  assert.ok(!completion.items.some(item => item.label === 'onlyB'));
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    'vscode.executeHoverProvider',
    a.document.uri,
    a.position
  );
  const hoverText = hovers
    .flatMap(item => item.contents)
    .map(item => (typeof item === 'string' ? item : item.value))
    .join('');
  assert.ok(hoverText.includes('项目A保存') && !hoverText.includes('B&nbsp;Save') && !hoverText.includes('父项目译文'));

  const b = await open('project-b/src/App.vue');
  await waitFor(() => labels(b.editor).includes('B Save'), 'B 独立语言及路径配置');
  assert.equal(vscode.languages.getDiagnostics(b.document.uri).filter(item => item.source === 'zyl-i18n').length, 0);
  const parent = await open('App.vue');
  await waitFor(() => labels(parent.editor).includes('父项目译文'), '父项目不加载子项目的资源');
  assert.ok(vscode.languages.getDiagnostics(parent.document.uri).some(item => item.message.includes('onlyA')));
  const nested = await open('project-a/nested/App.vue');
  await waitFor(() => labels(nested.editor).includes('嵌套项目C'), '最近的嵌套配置优先');

  // 在编辑器缓冲区修改 A 的配置，不保存到磁盘；确认自动更新且 B 不受影响。
  const configUri = vscode.Uri.joinPath(root, 'project-a/zyl-i18n.json');
  const config = await vscode.workspace.openTextDocument(configUri);
  const replace = async (text: string) => {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(configUri, new vscode.Range(config.positionAt(0), config.positionAt(config.getText().length)), text);
    await vscode.workspace.applyEdit(edit);
  };
  const checkA = async (expected: string) => {
    a.editor = await vscode.window.showTextDocument(a.document);
    a.editor.selection = new vscode.Selection(0, 0, 0, 0);
    await waitFor(() => labels(a.editor).includes(expected), 'A 配置修改自动生效：' + expected);
  };
  try {
    await replace('{"localePaths":["src/lang"],"sourceLocale":"zh-CN","displayLocale":"en-US"}');
    await checkA('A Save');
    b.editor = await vscode.window.showTextDocument(b.document);
    await waitFor(() => labels(b.editor).includes('B Save'), 'A 修改后 B 不变');
    // 无效配置保留项目边界，不回退到父项目的 shared。
    await replace('{');
    a.editor = await vscode.window.showTextDocument(a.document);
    await waitFor(
      () => api.getInlinePreview(a.editor).length === 0 && vscode.languages.getDiagnostics(configUri).length > 0,
      '坏配置隔离且显示错误'
    );
    await replace('{"localePaths":["src/lang"],"inlineTranslations":false,"diagnostics":false}');
    await waitFor(
      () =>
        vscode.languages.getDiagnostics(configUri).length === 0 &&
        vscode.languages.getDiagnostics(a.document.uri).length === 0,
      '配置修复与项目独立开关'
    );
  } finally {
    await vscode.window.showTextDocument(config);
    await vscode.commands.executeCommand('workbench.action.files.revert');
  }
  await checkA('项目A保存');

  // 已保存的配置删除/新增也要更新归属，不需要重启窗口。
  const nestedConfig = vscode.Uri.joinPath(root, 'project-a/nested/zyl-i18n.json');
  const disabledConfig = vscode.Uri.joinPath(root, 'project-a/nested/zyl-i18n.disabled');
  await vscode.workspace.fs.rename(nestedConfig, disabledConfig);
  try {
    nested.editor = await vscode.window.showTextDocument(nested.document);
    nested.editor.selection = new vscode.Selection(0, 0, 0, 0);
    await waitFor(() => labels(nested.editor).includes('项目A保存'), '删除配置后重新选择最近父项目');
  } finally {
    await vscode.workspace.fs.rename(disabledConfig, nestedConfig);
  }
  await waitFor(() => labels(nested.editor).includes('嵌套项目C'), '新增配置自动恢复独立子项目');

  // 修改 A 的未保存资源，只更新 A 的译文，不改变 B 的同名 key。
  const localeUri = vscode.Uri.joinPath(root, 'project-a/src/lang/zh_CN.ts');
  const locale = await vscode.workspace.openTextDocument(localeUri);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    localeUri,
    new vscode.Range(locale.positionAt(0), locale.positionAt(locale.getText().length)),
    "export default { shared: 'A未保存修改', onlyA: '仅A' };"
  );
  await vscode.workspace.applyEdit(edit);
  try {
    await checkA('A未保存修改');
    b.editor = await vscode.window.showTextDocument(b.document);
    await waitFor(() => labels(b.editor).includes('B Save'), 'A 资源修改不改变 B');
  } finally {
    await vscode.window.showTextDocument(locale);
    await vscode.commands.executeCommand('workbench.action.files.revert');
  }
  await checkA('项目A保存');
}
