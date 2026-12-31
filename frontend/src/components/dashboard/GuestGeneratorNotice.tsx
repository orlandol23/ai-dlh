import { useTranslation } from 'react-i18next';
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/atoms/Card';

/**
 * GuestGeneratorNotice — stands where the module generator is for a guest.
 * Generation is a paid AI call, so it stays behind the wallet login; the
 * connect action itself lives in the GuestBanner above.
 */
export function GuestGeneratorNotice() {
  const { t } = useTranslation(['guest', 'dashboard']);

  return (
    <Card>
      <CardHeader>
        <p className="eyebrow">{t('dashboard:generator.eyebrow')}</p>
        <CardTitle className="font-display tracking-tight">
          {t('dashboard:generator.title')}
        </CardTitle>
        <CardDescription>{t('guest:generatorDescription')}</CardDescription>
      </CardHeader>
    </Card>
  );
}
