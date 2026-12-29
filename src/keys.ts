import type { Reference } from './references';

/** React 索引统一使用 namespace:key；Vue 保持原来的点分 key。 */
export function lookupKey(ref: Reference, react: boolean, defaultNamespace: string): string | undefined {
  if (!react) return ref.key;
  if (ref.unresolved) return;
  // i18next 的 keyPrefix 不应和 ns:key 同时使用，无法正确预览时保持原样。
  if (ref.key.includes(':')) return ref.keyPrefix ? undefined : ref.key;
  return `${ref.namespace ?? defaultNamespace}:${ref.keyPrefix ? ref.keyPrefix + '.' : ''}${ref.key}`;
}

/** 补全结果仍插入用户调用所需的局部 key，去掉已绑定的 namespace/keyPrefix。 */
export function completionKey(
  indexKey: string,
  ref: Reference,
  react: boolean,
  defaultNamespace: string
): string | undefined {
  if (!react) return indexKey;
  if (ref.unresolved) return;
  if (ref.key.includes(':')) return ref.keyPrefix ? undefined : indexKey;
  const prefix = `${ref.namespace ?? defaultNamespace}:${ref.keyPrefix ? ref.keyPrefix + '.' : ''}`;
  return indexKey.startsWith(prefix) ? indexKey.slice(prefix.length) : undefined;
}

/** 每种语言一个文件时使用默认 namespace；en/common.json 中 common 是 namespace。 */
export function resourceNamespace(relativePath: string, defaultNamespace: string): string {
  const parts = relativePath.replace(/\\/g, '/').split('/');
  return parts.length > 1
    ? parts
        .slice(1)
        .join('/')
        .replace(/\.(json|ts|js)$/i, '')
    : defaultNamespace;
}
