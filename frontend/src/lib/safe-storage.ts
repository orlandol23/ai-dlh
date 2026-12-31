/**
 * Web Storage that never throws.
 *
 * Direct `localStorage.*` / `sessionStorage.*` calls can throw in browsers
 * that disable storage (private mode, "Block all cookies"), in restricted
 * iframes, or when the quota is full, and neither object exists outside a
 * browser. Every caller here has an in-memory copy of what it writes, so a
 * failed access only costs persistence across a reload.
 */
export interface SafeStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export function createSafeStorage(kind: 'localStorage' | 'sessionStorage'): SafeStorage {
  // Resolved on every call: merely reading `window.localStorage` can throw.
  const attempt = <T>(access: (storage: Storage) => T): T | null => {
    try {
      return typeof window === 'undefined' ? null : access(window[kind]);
    } catch {
      return null;
    }
  };

  return {
    get: (key) => attempt((storage) => storage.getItem(key)),
    set: (key, value) => void attempt((storage) => storage.setItem(key, value)),
    remove: (key) => void attempt((storage) => storage.removeItem(key)),
  };
}

/** Survives a browser restart; shared by every tab. */
export const deviceStorage = createSafeStorage('localStorage');

/** Belongs to one tab and is erased by the browser when that tab closes. */
export const tabStorage = createSafeStorage('sessionStorage');
