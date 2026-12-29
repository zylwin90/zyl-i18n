import { useTranslation } from 'react-i18next';

export function App() {
  const { t } = useTranslation('common', { keyPrefix: 'buttons' });
  return (
    <button title={t('cancel')}>
      {t('save')}
      {t('missing')}
    </button>
  );
}

export function Account() {
  const { t: translate } = useTranslation('account');
  return <h1>{translate('title')}</h1>;
}
