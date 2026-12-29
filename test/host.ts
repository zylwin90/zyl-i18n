import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { testProjects, testParentProjects } from './projects-host';
import { testReact } from './react-host';

export async function run(): Promise<void> {
  try {
    const extension = vscode.extensions.getExtension('zylwin.zyl-i18n');
    assert.ok(extension, 'Extension is installed in development host');
    const api = (await extension.activate()) as {
      refreshInlinePreview(editor: vscode.TextEditor): vscode.DecorationOptions[];
      getInlinePreview(editor: vscode.TextEditor): readonly vscode.DecorationOptions[];
    };
    if (process.env.ZYL_TEST_REACT) {
      await testReact(api);
      if (process.env.ZYL_TEST_RESULT)
        writeFileSync(process.env.ZYL_TEST_RESULT, JSON.stringify({ passed: true, suite: 'react-and-vue' }));
      return;
    }
    if (process.env.ZYL_TEST_PARENT) {
      await testParentProjects(api);
      if (process.env.ZYL_TEST_RESULT)
        writeFileSync(process.env.ZYL_TEST_RESULT, JSON.stringify({ passed: true, suite: 'actual-parent-projects' }));
      return;
    }
    if (process.env.ZYL_TEST_PROJECTS) {
      await testProjects(api);
      if (process.env.ZYL_TEST_RESULT)
        writeFileSync(process.env.ZYL_TEST_RESULT, JSON.stringify({ passed: true, suite: 'isolated-projects' }));
      return;
    }
    if (process.env.ZYL_TEST_WORKSPACE) {
      const folder = vscode.workspace.workspaceFolders![0];
      const uri = vscode.Uri.joinPath(folder.uri, 'src/views/pc/base/login/login.vue');
      const document = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(document);
      editor.selection = new vscode.Selection(0, 0, 0, 0);
      // Check the actual automatically applied decoration, without refreshing it manually.
      for (let i = 0; i < 30 && !api.getInlinePreview(editor).length; i++)
        await new Promise(resolve => setTimeout(resolve, 100));
      const decorations = api.getInlinePreview(editor);
      assert.ok(
        decorations.some(item => item.renderOptions?.after?.contentText === '手机号登录'),
        'Actual project automatically displays zh_CN translations with zh-CN settings'
      );
      assert.equal(document.isDirty, false);
      const position = document.positionAt(document.getText().indexOf('Login.loginByPhone') + 2);
      const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        uri,
        position
      );
      const definition = definitions.find(location => location.uri.path.endsWith('zh_CN.ts'));
      assert.ok(definition, 'Definition resolves the underscore locale file');
      const translation = await vscode.workspace.openTextDocument(definition.uri);
      assert.equal(translation.getText(definition.range), 'loginByPhone');
      const items = await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider',
        uri,
        position
      );
      assert.ok(items.items.some(item => item.label === 'Login.loginByPhone'));
      // Modify only this isolated host's unsaved buffer; restore it without writing to disk.
      const originalText = document.getText();
      const scriptStart = originalText.indexOf('>', originalText.indexOf('<script')) + 1;
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, document.positionAt(scriptStart), "\nt('__zyl_missing_probe__');\n");
      await vscode.workspace.applyEdit(edit);
      try {
        for (
          let i = 0;
          i < 30 && !vscode.languages.getDiagnostics(uri).some(item => item.message.includes('__zyl_missing_probe__'));
          i++
        )
          await new Promise(resolve => setTimeout(resolve, 100));
        assert.ok(
          vscode.languages
            .getDiagnostics(uri)
            .some(item => item.code === 'missing-key' && item.message.includes('__zyl_missing_probe__')),
          'Setup index.ts does not suppress missing diagnostics'
        );
      } finally {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('workbench.action.files.revert');
        assert.equal(document.getText(), originalText);
        assert.equal(document.isDirty, false);
      }
      if (process.env.ZYL_TEST_RESULT)
        writeFileSync(
          process.env.ZYL_TEST_RESULT,
          JSON.stringify({ passed: true, project: folder.name, inlineTranslations: decorations.length, checks: 6 })
        );
      return;
    }
    await vscode.commands.executeCommand('zyl-i18n.reload');
    const folder = vscode.workspace.workspaceFolders![0];
    const uri = vscode.Uri.joinPath(folder.uri, 'src/App.vue');
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    await vscode.commands.executeCommand('zyl-i18n.reload');
    let decorations = api.refreshInlinePreview(editor);
    assert.ok(
      decorations.some(item => item.renderOptions?.after?.contentText === '国际化示例'),
      'Translated text is applied as an inline decoration'
    );
    assert.equal(document.isDirty, false, 'Inline display does not edit the source');
    const text = document.getText();
    const position = document.positionAt(text.indexOf('home.title') + 2);
    editor.selection = new vscode.Selection(position, position);
    await vscode.commands.executeCommand('zyl-i18n.reload');
    decorations = api.refreshInlinePreview(editor);
    assert.ok(!decorations.some(item => item.range.contains(position)), 'Original key is revealed at the caret');
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, position);
    const hoverText = (items: vscode.Hover[]) =>
      items
        .flatMap(item => item.contents)
        .map(content => (typeof content === 'string' ? content : content.value))
        .join('\n')
        .replace(/&nbsp;/g, ' ');
    assert.ok(hoverText(hovers).includes('国际化示例'), `Hover resolves translated text: ${hoverText(hovers)}`);
    assert.ok(
      hoverText(hovers).includes('command:zyl-i18n.openTranslation'),
      'Translation panel provides navigation links'
    );
    assert.ok(
      hoverText(hovers).includes('Exemple internationalisé'),
      `TS translations are indexed: ${hoverText(hovers)}`
    );
    assert.ok(hoverText(hovers).includes('国際化の例'), 'JS translations are indexed');
    const settings = vscode.workspace.getConfiguration('zylI18n', folder.uri);
    const previousLocale = settings.inspect<string>('displayLocale')?.workspaceValue;
    try {
      for (const [locale, filename] of [
        ['fr', 'fr.ts'],
        ['ja', 'ja.js'],
      ]) {
        await settings.update('displayLocale', locale, vscode.ConfigurationTarget.Workspace);
        await vscode.commands.executeCommand('zyl-i18n.reload');
        const targets = await vscode.commands.executeCommand<vscode.Location[]>(
          'vscode.executeDefinitionProvider',
          uri,
          position
        );
        const target = targets.find(location => location.uri.path.endsWith(filename));
        assert.ok(target, `Definition resolves ${filename}`);
        const targetDocument = await vscode.workspace.openTextDocument(target.uri);
        assert.equal(targetDocument.getText(target.range), 'title');
      }
    } finally {
      await settings.update('displayLocale', previousLocale, vscode.ConfigurationTarget.Workspace);
      await vscode.commands.executeCommand('zyl-i18n.reload');
    }
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      uri,
      position
    );
    assert.ok(
      definitions.some(location => location.uri.path.endsWith('zh-CN.json')),
      'Definition targets preferred locale'
    );
    const items = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider',
      uri,
      position
    );
    assert.ok(
      items.items.some(item => item.label === 'home.title'),
      'Completion includes indexed key'
    );
    const missing = vscode.languages.getDiagnostics(uri).filter(d => d.source === 'zyl-i18n');
    assert.equal(missing.length, 1);
    assert.equal(missing[0].code, 'missing-key');
    assert.equal(document.getText(missing[0].range), 'home.missing');
    // Unsaved JSON must affect all four providers, not only disk contents.
    const localeUri = vscode.Uri.joinPath(folder.uri, 'src/locales/zh-CN.json');
    const locale = await vscode.workspace.openTextDocument(localeUri);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      localeUri,
      new vscode.Range(locale.positionAt(0), locale.positionAt(locale.getText().length)),
      JSON.stringify({ home: { title: '未保存译文', missing: '已补齐', welcome: '你好' }, common: { save: '保存' } })
    );
    await vscode.workspace.applyEdit(edit);
    await vscode.commands.executeCommand('zyl-i18n.reload');
    assert.equal(vscode.languages.getDiagnostics(uri).filter(d => d.source === 'zyl-i18n').length, 0);
    const updated = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, position);
    assert.ok(hoverText(updated).includes('未保存译文'));
    if (process.env.ZYL_TEST_RESULT)
      writeFileSync(process.env.ZYL_TEST_RESULT, JSON.stringify({ passed: true, checks: 14 }));
  } catch (error) {
    if (process.env.ZYL_TEST_RESULT)
      writeFileSync(process.env.ZYL_TEST_RESULT, JSON.stringify({ passed: false, error: String(error) }));
    throw error;
  }
}
