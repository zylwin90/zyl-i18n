import * as vscode from 'vscode';
import { defaultSettings, parseProjectSettings, type ProjectSettings } from './config';

export const configFilename = 'zyl-i18n.json';
export const excluded = '**/{node_modules,.git,.svn,.codex,dist,out}/**';

export interface Project {
  react: boolean;
  root: vscode.Uri;
  settings: ProjectSettings;
  configUri?: vscode.Uri;
  error?: string;
  signature: string;
}

/** 使用目录边界比较，避免 app 与 app-other 被误认为同一个项目。 */
export function contains(root: vscode.Uri, uri: vscode.Uri): boolean {
  if (root.scheme !== uri.scheme || root.authority !== uri.authority) return false;
  const normalize = (path: string) =>
    root.scheme === 'file' && process.platform === 'win32' ? path.toLowerCase() : path;
  const base = normalize(root.path).replace(/\/$/, '');
  const path = normalize(uri.path);
  return path === base || path.startsWith(base + '/');
}

/** 最长目录优先，相当于从当前文件向上找到最近的项目配置。无配置时兼容工作区设置。 */
export function projectFor(projects: readonly Project[], uri: vscode.Uri): Project | undefined {
  return projects
    .filter(project => contains(project.root, uri))
    .sort((a, b) => b.root.path.length - a.root.path.length)[0];
}

/** 每次重新发现配置边界；各项目的资源索引可根据 signature 和脏标记独立复用。 */
export async function discoverProjects(): Promise<Project[]> {
  const projects = new Map<string, Project>();
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const config = vscode.workspace.getConfiguration('zylI18n', folder.uri);
    const settings: ProjectSettings = {
      framework: config.get('framework', defaultSettings.framework),
      defaultNamespace: config.get('defaultNamespace', defaultSettings.defaultNamespace),
      localePaths: config.get('localePaths', defaultSettings.localePaths),
      sourceLocale: config.get('sourceLocale', defaultSettings.sourceLocale),
      displayLocale: config.get('displayLocale', defaultSettings.displayLocale),
      inlineTranslations: config.get('inlineTranslations', true),
      diagnostics: config.get('diagnostics', true),
    };
    projects.set(folder.uri.toString(), {
      root: folder.uri,
      settings,
      react: false,
      signature: JSON.stringify(settings),
    });
  }
  const files = await vscode.workspace.findFiles('**/' + configFilename, excluded);
  for (const uri of files) {
    const root = vscode.Uri.joinPath(uri, '..');
    let settings = {
      ...defaultSettings,
      localePaths: [...defaultSettings.localePaths],
    };
    let error: string | undefined;
    let text = '';
    try {
      // 使用编辑器缓冲区，配置的未保存修改也会生效。
      text = (await vscode.workspace.openTextDocument(uri)).getText();
      settings = parseProjectSettings(text);
    } catch (cause) {
      error = String(cause);
    }
    // 配置损坏仍保留项目边界，防止错误时串用父项目或同级项目的 key。
    projects.set(root.toString(), {
      root,
      configUri: uri,
      settings,
      error,
      react: false,
      signature: JSON.stringify([uri.toString(), text, error]),
    });
  }
  for (const project of projects.values()) {
    project.react = project.settings.framework === 'react';
    if (project.settings.framework === 'auto') {
      try {
        const manifest = JSON.parse(
          (await vscode.workspace.openTextDocument(vscode.Uri.joinPath(project.root, 'package.json'))).getText()
        );
        const dependencies = {
          ...manifest.dependencies,
          ...manifest.devDependencies,
          ...manifest.peerDependencies,
        };
        project.react = !!(dependencies.react || dependencies['react-i18next']);
      } catch {
        /* 无 package.json 的小项目仍可通过 JSX/TSX 自动识别或显式配置 framework。 */
      }
    }
    project.signature += ':' + project.react;
  }
  return [...projects.values()];
}
