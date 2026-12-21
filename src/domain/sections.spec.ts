import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitSections } from './sections.js';

const fixture = (name: string): string =>
  readFileSync(join(import.meta.dirname, '../../test/fixtures', name), 'utf8');

describe('splitSections', () => {
  it('makes one section per ## heading in both files and drops the text before the first ##', () => {
    const harbor = splitSections(fixture('house-rules-harbor-lofts.md'));
    const pine = splitSections(fixture('house-rules-pine-court.md'));

    expect(harbor).toHaveLength(9);
    expect(pine).toHaveLength(11);
    expect(harbor[0]).toMatchObject({
      key: 'check-in-and-check-out',
      heading: 'Check-in and check-out',
    });
    expect(pine[0].key).toBe('arrival');
    expect(harbor[0].hash).toMatch(/^[0-9a-f]{64}$/);
    for (const section of [...harbor, ...pine]) {
      expect(section.body).not.toMatch(
        /Welcome to Harbor Lofts|Pine Court is a family building/,
      );
    }
  });
});
