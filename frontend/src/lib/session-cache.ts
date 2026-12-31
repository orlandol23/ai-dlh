import type { QueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';

interface LanguageEvents {
  on(event: 'languageChanged', listener: () => void): void;
  off(event: 'languageChanged', listener: () => void): void;
}

/**
 * Keeps the query cache tied to the session that filled it.
 *
 * Query keys carry no user id, so without this a guest who connects a wallet
 * would see the sample course under their own account until each query went
 * stale, and so would two wallets sharing one browser.
 *
 * Guest lessons also follow the interface language, unlike generated modules,
 * which are stored in the language they were generated in.
 */
export function bindCacheToSession(
  queryClient: QueryClient,
  language: LanguageEvents,
): () => void {
  const stopWatchingSession = useAuthStore.subscribe((session, previous) => {
    const isSameSession =
      session.user?.id === previous.user?.id && session.isGuest === previous.isGuest;
    if (!isSameSession) queryClient.clear();
  });

  const refreshGuestCourse = () => {
    if (useAuthStore.getState().isGuest) void queryClient.invalidateQueries();
  };
  language.on('languageChanged', refreshGuestCourse);

  return () => {
    stopWatchingSession();
    language.off('languageChanged', refreshGuestCourse);
  };
}
