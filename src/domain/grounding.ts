// Deterministic checks that a question is backed by its section: the quote
// must be in the section, and the key data of the correct options must be in
// the quote.

/**
 * Lowercase, single-spaced text without Markdown emphasis, list markers or
 * typographic variants, so a quote copied across a wrapped bullet still
 * matches.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The quote appears in the section once both are normalized. */
export function quoteInSection(quote: string, sectionBody: string): boolean {
  return normalizeText(sectionBody).includes(normalizeText(quote));
}

// Read in this order, each match blanked before the next pattern runs, so
// "4:00 PM" is one time and not also the numbers 4 and 00.
const TIME = /\b(\d{1,2})(?::([0-5]\d))?\s?([ap])\.?\s?m\b\.?/g;
const PRICE = /\$\s?(\d[\d,]*(?:\.\d+)?)/g;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/**
 * Times, prices and other numbers in a text, each in one form: times as
 * `4:00 pm` ("4 PM", "4pm" and "4:00 p.m." all match), prices as `$1500`
 * (commas and trailing zeros dropped), numbers by value ("2.0" is `2`).
 * Spelled-out numbers ("two hours") are not read.
 */
export function extractKeyData(text: string): Set<string> {
  const found = new Set<string>();
  let rest = normalizeText(text);
  rest = rest.replace(
    TIME,
    (_, hour: string, minute: string | undefined, half: string) => {
      found.add(`${Number(hour)}:${minute ?? '00'} ${half}m`);
      return ' ';
    },
  );
  rest = rest.replace(PRICE, (_, amount: string) => {
    found.add(`$${Number(amount.replace(/,/g, ''))}`);
    return ' ';
  });
  for (const number of rest.match(NUMBER) ?? []) {
    found.add(String(Number(number.replace(/,/g, ''))));
  }
  return found;
}

/** Key data used by the correct options that the quote does not contain. */
export function missingKeyData(
  correctOptions: readonly string[],
  quote: string,
): string[] {
  const inQuote = extractKeyData(quote);
  const missing = new Set<string>();
  for (const option of correctOptions) {
    for (const value of extractKeyData(option)) {
      if (!inQuote.has(value)) missing.add(value);
    }
  }
  return [...missing];
}
