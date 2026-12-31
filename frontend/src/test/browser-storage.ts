import { vi } from 'vitest';

class MemoryStorage implements Storage {
  [name: string]: unknown;
  private readonly items = new Map<string, string>();

  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

/**
 * The suite runs in Node, without a DOM. This gives the code under test the
 * two storages of one browser tab. Pass `device` to open a second tab of the
 * same browser: localStorage is shared, sessionStorage is not.
 */
export function openTab(device: Storage = new MemoryStorage()) {
  const tab: Storage = new MemoryStorage();
  vi.stubGlobal('window', { localStorage: device, sessionStorage: tab });
  return { device, tab };
}
