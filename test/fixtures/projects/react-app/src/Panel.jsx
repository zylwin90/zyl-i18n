import i18next from 'i18next';

export function Panel() {
  return <p title={i18next.t('common:buttons.cancel')}>{i18next.t('shared')}</p>;
}
