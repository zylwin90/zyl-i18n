import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectSettings, validLocalePath } from '../src/config';

test('project settings use independent defaults and allow intentional empty resources', () => {
  const a = parseProjectSettings('{"localePaths":["src/lang"],"displayLocale":"en-US","diagnostics":false}');
  const b = parseProjectSettings('{}');
  assert.deepEqual(a.localePaths, ['src/lang']);
  assert.equal(a.displayLocale, 'en-US');
  assert.equal(a.diagnostics, false);
  assert.equal(b.displayLocale, 'zh-CN');
  assert.equal(b.diagnostics, true);
  a.localePaths.push('another');
  assert.deepEqual(b.localePaths, ['src/locales']);
  assert.deepEqual(parseProjectSettings('{"localePaths":[]}').localePaths, []);
});

test('invalid configuration fails clearly rather than using other projects', () => {
  for (const input of [
    'null',
    '[]',
    '{',
    '{"localePaths":"src/lang"}',
    '{"displayLocale":false}',
    '{"diagnostics":"false"}',
    '{"unknown":1}',
    '{"sourceLocale":""}',
    '{"localePaths":["../lang"]}',
  ]) {
    assert.throws(() => parseProjectSettings(input), input);
  }
  assert.equal(parseProjectSettings('\uFEFF{}').sourceLocale, 'zh-CN');
});

test('resource directories stay in the project and do not accept globs', () => {
  for (const input of ['../lang', '/lang', '\\server\\lang', 'C:\\lang', 'file:lang', 'src/**', 'src/../lang', ''])
    assert.equal(validLocalePath(input), false, input);
  for (const input of ['src/lang', 'src\\lang', '.', './locales']) assert.equal(validLocalePath(input), true, input);
});
