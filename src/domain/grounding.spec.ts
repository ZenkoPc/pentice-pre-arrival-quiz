import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingKeyData, quoteInSection } from './grounding.js';
import { splitSections } from './sections.js';

const harbor = splitSections(
  readFileSync(
    join(
      import.meta.dirname,
      '../../test/fixtures/house-rules-harbor-lofts.md',
    ),
    'utf8',
  ),
);
const checkIn = harbor[0];

describe('grounding checks', () => {
  it('finds a quote copied across a wrapped Harbor Lofts bullet, with typographic variants', () => {
    // The source has "**4:00 PM**", a line break and an indented second line;
    // the quote has a non-breaking space and a non-breaking hyphen.
    const quote =
      'Check-in opens at 4:00\u00A0PM. Early check\u2011in is possible only if the front desk confirms it in writing the same day; the unit may still be being cleaned.';

    expect(quoteInSection(quote, checkIn.body)).toBe(true);
    expect(quoteInSection('Check-in opens at 3:00 PM.', checkIn.body)).toBe(
      false,
    );
  });

  it('treats "4 PM" in an option as the "4:00 PM" of the quote', () => {
    const quote = 'Check-in opens at **4:00 PM**.';

    expect(missingKeyData(['4 PM'], quote)).toEqual([]);
    expect(missingKeyData(['4pm'], quote)).toEqual([]);
    expect(missingKeyData(['3 PM'], quote)).toEqual(['3:00 pm']);
  });
});
