import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'ja', 'ar'];

const readStrings = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(
    readFileSync(
      new URL(`../../public/locales/${locale}/${namespace}.json`, import.meta.url),
      'utf8',
    ),
  );

/** `due_one`, `due_other`… count as `due`: each language has its own plurals. */
const withoutPlurals = (strings: Record<string, string>) => [
  ...new Set(Object.keys(strings).map((key) => key.replace(/_(zero|one|two|few|many|other)$/, ''))),
];

describe.each(['guest', 'review'])('%s namespace', (namespace) => {
  it.each(LOCALES)('%s translates every string', (locale) => {
    const strings = readStrings(locale, namespace);

    expect(withoutPlurals(strings).sort()).toEqual(
      withoutPlurals(readStrings('en', namespace)).sort(),
    );
    expect(Object.values(strings).every((text) => text.trim().length > 0)).toBe(true);
  });

  it.each(LOCALES)('%s has every plural form its language needs', (locale) => {
    const keys = Object.keys(readStrings(locale, namespace));
    const plurals = keys.filter((key) => key.endsWith('_other')).map((key) => key.slice(0, -6));

    // `many` in es, fr and pt is only for numbers in the millions.
    const forms = [0, 1, 2, 3, 11].map((n) => new Intl.PluralRules(locale).select(n));
    for (const plural of plurals) {
      for (const form of forms) expect(keys).toContain(`${plural}_${form}`);
    }
  });
});
