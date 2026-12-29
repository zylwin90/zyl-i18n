import { test } from 'node:test';
import assert from 'node:assert/strict';
import { references, completionReference } from '../src/references';
import { lookupKey, completionKey, resourceNamespace } from '../src/keys';

test('React JSX and TSX find calls inside children and attributes but ignore literal JSX text', () => {
  const text = `import { useTranslation } from 'react-i18next';
    export function App() { const { t } = useTranslation(); return <button title={t('hint')}>{t('save')} t('text')</button>; }`;
  for (const language of ['typescriptreact', 'javascriptreact']) {
    const refs = references(text, false, language, true);
    assert.deepEqual(
      refs.map(ref => ref.key),
      ['hint', 'save']
    );
    for (const ref of refs) assert.equal(text.slice(ref.start, ref.end), ref.key);
    assert.equal(lookupKey(refs[0], true, 'translation'), 'translation:hint');
  }
});

test('useTranslation aliases and namespaces remain scoped to their component', () => {
  const text = `import {useTranslation as useT} from 'react-i18next';
    function A() { const {t: translate} = useT('common'); return <p>{translate('save')}</p> }
    function B() { const {t} = useT(['account', 'common']); return <p>{t('name')}</p> }
    function C(t: Function) { return <p>{t('ordinary-function')}</p> }`;
  const refs = references(text, false, 'typescriptreact', true);
  assert.deepEqual(
    refs.map(ref => lookupKey(ref, true, 'translation')),
    ['common:save', 'account:name']
  );
});

test('keyPrefix, explicit namespace and per-call namespace options', () => {
  const text = `function App() {
    const {t} = useTranslation('common', {keyPrefix:'buttons'});
    return <>{t('save')}{t('cancel', {keyPrefix:''})}{t('name', {ns:'account', keyPrefix:''})}{t('account:title', {keyPrefix:''})}</>
  }`;
  const refs = references(text, false, 'typescriptreact', true);
  assert.deepEqual(
    refs.map(ref => lookupKey(ref, true, 'translation')),
    ['common:buttons.save', 'common:cancel', 'account:name', 'account:title']
  );
  assert.equal(completionKey('common:buttons.save', refs[0], true, 'translation'), 'save');
  assert.equal(completionKey('account:buttons.save', refs[0], true, 'translation'), undefined);
});

test('i18n.t and i18next.t, dynamic namespace and incomplete JSX completion', () => {
  const refs = references(
    `i18n.t('save'); i18next.t('common:save'); const {t} = useTranslation(currentNS); t('dynamic');`,
    false,
    'typescript',
    true
  );
  assert.deepEqual(
    refs.map(ref => lookupKey(ref, true, 'translation')),
    ['translation:save', 'common:save', undefined]
  );
  const text = `function App(){const {t}=useTranslation('common');return <p>{t('sa`;
  const ref = completionReference(text, text.length, false, 'typescriptreact', true)!;
  assert.ok(ref);
  assert.equal(ref.namespace, 'common');
  assert.equal(completionKey('common:save', ref, true, 'translation'), 'save');
});

test('React namespace filenames and Vue key behavior remain distinct', () => {
  assert.equal(resourceNamespace('en/common.json', 'translation'), 'common');
  assert.equal(resourceNamespace('en.json', 'translation'), 'translation');
  assert.equal(resourceNamespace('en_US/account.ts', 'translation'), 'account');
  assert.equal(lookupKey({ key: 'common.save', start: 0, end: 11 }, false, 'translation'), 'common.save');
});
