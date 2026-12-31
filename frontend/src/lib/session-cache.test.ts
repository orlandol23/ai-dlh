import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';
import { bindCacheToSession } from './session-cache';

function fakeLanguage() {
  const listeners = new Set<() => void>();
  return {
    on: (_event: 'languageChanged', listener: () => void) => void listeners.add(listener),
    off: (_event: 'languageChanged', listener: () => void) => void listeners.delete(listener),
    change: () => listeners.forEach((listener) => listener()),
  };
}

const KEY = ['ai', 'getUserModules'];

describe('bindCacheToSession', () => {
  let queryClient: QueryClient;
  let language: ReturnType<typeof fakeLanguage>;
  let unbind: () => void;

  beforeEach(() => {
    useAuthStore.getState().logout();
    queryClient = new QueryClient();
    language = fakeLanguage();
    unbind = bindCacheToSession(queryClient, language);
  });

  afterEach(() => {
    unbind();
    queryClient.clear();
  });

  it('empties the cache when the session changes hands', () => {
    useAuthStore.getState().startGuestSession();
    queryClient.setQueryData(KEY, ['sample lesson']);

    useAuthStore.getState().logout();

    expect(queryClient.getQueryData(KEY)).toBeUndefined();
  });

  it('keeps the cache when only the profile of the same session changes', () => {
    useAuthStore.getState().startGuestSession();
    queryClient.setQueryData(KEY, ['sample lesson']);

    const { user, setUser } = useAuthStore.getState();
    setUser({ ...user!, learningStyle: 'visual' });

    expect(queryClient.getQueryData(KEY)).toEqual(['sample lesson']);
  });

  it('refreshes the sample course on a language change, for guests only', () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    language.change();
    expect(invalidate).not.toHaveBeenCalled();

    useAuthStore.getState().startGuestSession();
    language.change();
    expect(invalidate).toHaveBeenCalledOnce();
  });
});
