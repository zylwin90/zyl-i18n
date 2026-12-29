import { test } from 'node:test';
import assert from 'node:assert/strict';
import { references, completionReference } from '../src/references';
import { parseMessages, localeFromPath, normalizeLocale, isI18nSetupFile } from '../src/locales';

test('static calls exclude dynamic keys, comments and ordinary strings', () => {
  const source =
    "t('a'); $t(\"b\"); this.$t(`c`); i18n.global.t('d'); t(`a.${x}`); t(name); // t('fake')\n const s = `t('fake')`;";
  const refs = references(source);
  assert.deepEqual(
    refs.map(r => r.key),
    ['a', 'b', 'c', 'd']
  );
  for (const ref of refs) assert.equal(source.slice(ref.start, ref.end), ref.key);
});

test('Vue script, interpolation and directives retain exact offsets including CRLF', () => {
  const source =
    '<script setup lang="ts">\r\nconst x = t("script.key")\r\n</script>\r\n<template><p :title="t(\'attr.key\')">{{ t(\'text.key\') }}</p><!-- t(\'ignore\') --><p>t(\'ignore\')</p></template><style>/* t("ignore") */</style>';
  const refs = references(source, true);
  assert.deepEqual(
    refs.map(r => r.key),
    ['script.key', 'attr.key', 'text.key']
  );
  for (const ref of refs) assert.equal(source.slice(ref.start, ref.end), ref.key);
});

test('completion replaces the full key, supports empty and incomplete literals', () => {
  const text = "t('common.save')";
  const ref = completionReference(text, 8)!;
  assert.equal(text.slice(ref.start, ref.end), 'common.save');
  assert.ok(completionReference("t('')", 3));
  assert.ok(completionReference("t('com", 6));
  assert.equal(completionReference("// t('com", 9), undefined);
});

test('JSON nesting, flat keys, empty values, escaped values and definition offsets', () => {
  const text = '{"home":{"title":"你好"},"flat.key":"", "quote":"a\\\"b"}';
  const messages = parseMessages(text);
  assert.deepEqual(
    messages.map(m => [m.key, m.value]),
    [
      ['home.title', '你好'],
      ['flat.key', ''],
      ['quote', 'a"b'],
    ]
  );
  assert.equal(text.slice(messages[0].offset, messages[0].offset + messages[0].length), '"title"');
});

test('invalid JSON is rejected instead of producing false missing keys', () => {
  for (const source of ['{"a":', '{"a":"b",}', '{/*comment*/}', '[]', '']) assert.throws(() => parseMessages(source));
});

test('locale directory and file layouts', () => {
  assert.equal(localeFromPath('en.json'), 'en');
  assert.equal(localeFromPath('zh-CN/common.json'), 'zh-CN');
  assert.equal(localeFromPath('en\\home.json'), 'en');
  assert.equal(localeFromPath('en.ts'), 'en');
  assert.equal(localeFromPath('ja.js'), 'ja');
  assert.equal(localeFromPath('zh-CN/index.ts'), 'zh-CN');
});

test('TS default export supports const, satisfies, nested values and accurate source ranges', () => {
  const text =
    "const common = { save: '保存', cancel: `取消` } as const;\nconst messages = { common, home: { title: '标题' } } satisfies Record<string, unknown>;\nexport default messages;";
  const messages = parseMessages(text, 'zh-CN.ts');
  assert.deepEqual(
    messages.map(m => [m.key, m.value]),
    [
      ['common.save', '保存'],
      ['common.cancel', '取消'],
      ['home.title', '标题'],
    ]
  );
  assert.equal(text.slice(messages[0].offset, messages[0].offset + messages[0].length), 'save');
});

test('JS module.exports, ESM variable export and local object spreads', () => {
  const common =
    "const base = { save: 'Old', cancel: 'Cancel' }; const messages = { common: { ...base, save: 'Save' }, 'flat.key': '' };";
  for (const suffix of ['module.exports = messages;', 'export default messages;', 'export { messages as default };']) {
    assert.deepEqual(
      parseMessages(common + suffix, 'en.js').map(m => [m.key, m.value]),
      [
        ['common.save', 'Save'],
        ['common.cancel', 'Cancel'],
        ['flat.key', ''],
      ]
    );
  }
});

test('script parsing does not execute code and rejects unresolved expressions instead of indexing partial data', () => {
  const scripts = [
    'export default { x: process.exit() }',
    "import common from './common'; export default { ...common }",
    'const a = b; const b = a; export default a',
    'export default { x: `Hi ${name}` }',
    "export default { get x() { return 'x' } }",
    'export default { x:',
    "let messages = {x:'x'}; export default messages;",
  ];
  for (const script of scripts) assert.throws(() => parseMessages(script, 'en.ts'));
  assert.equal(
    parseMessages("throw new Error('must not execute'); export default { x: 'ok' }", 'en.js')[0].value,
    'ok'
  );
});

test('underscore and hyphen locale names share a canonical identity', () => {
  assert.equal(localeFromPath('zh_CN.ts'), 'zh-CN');
  assert.equal(localeFromPath('en_US/index.js'), 'en-US');
  assert.equal(normalizeLocale('zh-cn'), 'zh-CN');
  assert.equal(normalizeLocale('zh_CN'), normalizeLocale('zh-CN'));
  assert.equal(normalizeLocale('custom'), 'custom');
});

test('vue-i18n initialization files are distinguished from message exports', () => {
  assert.ok(
    isI18nSetupFile("import { createI18n as setup } from 'vue-i18n'; export default setup({messages:{}})", 'index.ts')
  );
  assert.ok(isI18nSetupFile("import * as VueI18n from 'vue-i18n'; export default VueI18n.createI18n({})", 'index.js'));
  assert.equal(isI18nSetupFile("export default { createI18n: 'Hello' }", 'en.ts'), false);
  assert.equal(isI18nSetupFile("import { createI18n } from 'vue-i18n'; export default { x: 'ok' }", 'en.ts'), false);
});
