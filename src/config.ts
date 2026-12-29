/** 独立项目配置，不继承父项目的字段，避免多个子项目相互影响。 */
export interface ProjectSettings {
  framework: 'auto' | 'vue' | 'react';
  defaultNamespace: string;
  localePaths: string[];
  sourceLocale: string;
  displayLocale: string;
  inlineTranslations: boolean;
  diagnostics: boolean;
}

export const defaultSettings: ProjectSettings = {
  framework: 'auto',
  defaultNamespace: 'translation',
  localePaths: ['src/locales'],
  sourceLocale: 'zh-CN',
  displayLocale: 'zh-CN',
  inlineTranslations: true,
  diagnostics: true,
};

/** 配置中的资源路径必须留在项目根目录内；不支持 glob，按具体目录查找。 */
export function validLocalePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !value.startsWith('/') &&
    !value.startsWith('\\') &&
    !/^[A-Za-z][\w+.-]*:/.test(value) &&
    !value.split(/[\\/]/).includes('..') &&
    !/[*?{}\[\]]/.test(value)
  );
}

/** 严格校验配置，出错时由上层禁用该项目，而不是偷偷回退到父项目译文。 */
export function parseProjectSettings(text: string): ProjectSettings {
  const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('zyl-i18n.json 必须是 JSON 对象');
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!(key in defaultSettings) || !Object.hasOwn(defaultSettings, key)) throw new Error(`未知配置项：${key}`);
  }
  if (
    input.localePaths !== undefined &&
    (!Array.isArray(input.localePaths) || !input.localePaths.every(validLocalePath))
  ) {
    throw new Error('localePaths 必须是项目内相对目录组成的数组，不支持绝对路径、.. 或通配符');
  }
  for (const key of ['sourceLocale', 'displayLocale', 'defaultNamespace']) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || !input[key].trim()))
      throw new Error(`${key} 必须是非空字符串`);
  }
  if (input.framework !== undefined && !['auto', 'vue', 'react'].includes(input.framework as string))
    throw new Error('framework 必须为 auto、vue 或 react');
  for (const key of ['inlineTranslations', 'diagnostics']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new Error(`${key} 必须是布尔值`);
  }
  return {
    ...defaultSettings,
    localePaths: [...defaultSettings.localePaths],
    ...input,
  } as ProjectSettings;
}
