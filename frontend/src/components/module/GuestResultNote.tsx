import { useTranslation } from 'react-i18next';
import { ETHERSCAN_CONTRACT_URL } from '@/lib/utils';

/**
 * GuestResultNote — what the same pass would do with a wallet connected, and
 * where a guest can see the real contract it would be recorded on.
 */
export function GuestResultNote() {
  const { t } = useTranslation(['guest', 'home']);

  return (
    <div className="mt-3 rounded-sm border border-info-border bg-info-bg p-4">
      <p className="text-sm text-info-fg">{t('guest:withWallet')}</p>
      <a
        href={ETHERSCAN_CONTRACT_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-info-fg underline underline-offset-4 focus-ring-v2"
      >
        {t('home:ctaSecondary')}
        <span className="font-mono" aria-hidden="true">↗</span>
      </a>
    </div>
  );
}
