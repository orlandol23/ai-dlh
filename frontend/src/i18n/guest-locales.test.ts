import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'ja', 'ar'];

const readGuestStrings = (locale: string): Record<string, string> =>
  JSON.parse(
    readFileSync(new URL(`../../public/locales/${locale}/guest.json`, import.meta.url), 'utf8'),
  );

describe('guest namespace', () => {
  it.each(LOCALES)('%s translates every string', (locale) => {
    const strings = readGuestStrings(locale);

    expect(Object.keys(strings)).toEqual(Object.keys(readGuestStrings('en')));
    expect(Object.values(strings).every((text) => text.trim().length > 0)).toBe(true);
  });
});
