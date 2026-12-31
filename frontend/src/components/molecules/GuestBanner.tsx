import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';

/**
 * GuestBanner — one ruled strip under the app shell that says what guest mode
 * is and offers the way out of it. Informational tone (v3 §5: "nothing is
 * wrong, this is information"); hidden with the shell bar in focus mode.
 */
export function GuestBanner() {
  const { t } = useTranslation(['guest', 'auth']);
  const navigate = useNavigate();
  const { isConnecting, connectWallet } = useAuth();

  const handleConnect = async () => {
    const session = await connectWallet();
    // The lesson on screen belongs to the guest course, not to this account.
    if (session) navigate('/dashboard');
  };

  return (
    <div className="app-shell-bar border-b border-info-border bg-info-bg">
      <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-x-4 px-4 py-2 sm:px-6">
        <p className="min-w-0 text-sm text-info-fg">{t('guest:banner')}</p>
        <button
          type="button"
          onClick={handleConnect}
          disabled={isConnecting}
          className="inline-flex h-11 shrink-0 items-center text-sm font-medium text-info-fg underline underline-offset-4 disabled:opacity-45 focus-ring-v2"
        >
          {isConnecting ? t('auth:connecting') : t('auth:connectWallet')}
        </button>
      </div>
    </div>
  );
}
