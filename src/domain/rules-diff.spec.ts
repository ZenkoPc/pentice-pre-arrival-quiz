import { describe, expect, it } from 'vitest';
import type { Category } from '../generated/prisma/enums.js';
import {
  changesAffectingStay,
  diffSections,
  updateMessage,
} from './rules-diff.js';

// The same risk table as quiz.config.ts (3 = money or the stay is at stake).
const risk: Record<Category, number> = {
  check_in_out: 3,
  parking: 3,
  noise: 3,
  deposits_damages: 3,
  smoking: 3,
  guests_visitors: 2,
  pets: 2,
  emergencies: 2,
  trash: 1,
  amenities: 1,
};

describe('diffSections', () => {
  it('finds added, removed and edited sections, and ignores unchanged ones', () => {
    const before = {
      parking: 'h1',
      noise: 'h2',
      pool: 'h3',
      constructor: 'h4',
    };
    const after = {
      parking: 'h1',
      noise: 'h2-new',
      pets: 'h5',
      constructor: 'h4',
    };

    expect(diffSections(before, after)).toEqual([
      { key: 'noise', change: 'edited' },
      { key: 'pets', change: 'added' },
      { key: 'pool', change: 'removed' },
    ]);
  });
});

describe('changesAffectingStay', () => {
  const changes = [
    { key: 'parking', change: 'edited' as const },
    { key: 'pets', change: 'edited' as const },
    { key: 'smoking-and-pets', change: 'edited' as const },
    { key: 'emergencies', change: 'edited' as const },
    { key: 'cars', change: 'removed' as const },
    { key: 'deposits', change: 'added' as const },
  ];
  const categories = {
    before: {
      parking: ['parking'],
      pets: ['pets'],
      'smoking-and-pets': ['pets'],
      cars: ['parking'],
    } satisfies Record<string, Category[]>,
    // smoking-and-pets gained a smoking question; emergencies has none in either version.
    after: {
      parking: ['parking'],
      pets: ['pets'],
      'smoking-and-pets': ['smoking', 'pets'],
      deposits: ['deposits_damages'],
    } satisfies Record<string, Category[]>,
  };

  it('keeps high-risk and unknown-risk sections at minRisk 3, highest risk first', () => {
    expect(changesAffectingStay(changes, categories, risk, 3)).toEqual([
      { key: 'parking', change: 'edited', categories: ['parking'], risk: 3 },
      {
        key: 'smoking-and-pets',
        change: 'edited',
        categories: ['smoking', 'pets'],
        risk: 3,
      },
      { key: 'cars', change: 'removed', categories: ['parking'], risk: 3 },
      {
        key: 'deposits',
        change: 'added',
        categories: ['deposits_damages'],
        risk: 3,
      },
      { key: 'emergencies', change: 'edited', categories: [], risk: null },
    ]);
  });

  it('adds medium-risk sections when minRisk is 2', () => {
    const keys = changesAffectingStay(changes, categories, risk, 2).map(
      (s) => s.key,
    );

    expect(keys).toContain('pets');
    expect(keys).toHaveLength(6);
  });
});

describe('changesAffectingStay with prototype-named keys', () => {
  it('reads a "constructor" section with no questions as unknown risk instead of throwing', () => {
    const changes = [{ key: 'constructor', change: 'edited' as const }];

    expect(
      changesAffectingStay(changes, { before: {}, after: {} }, risk, 3),
    ).toEqual([
      { key: 'constructor', change: 'edited', categories: [], risk: null },
    ]);
  });
});

describe('updateMessage', () => {
  it('names each changed category once, and the heading of a section with unknown risk', () => {
    const message = updateMessage('Harbor Lofts', [
      { heading: 'Parking', categories: ['parking'] },
      { heading: 'Smoking and pets', categories: ['smoking', 'pets'] },
      { heading: 'Cars', categories: ['parking'] },
      { heading: 'Emergencies', categories: [] },
    ]);

    expect(message).toBe(
      'The house rules at Harbor Lofts changed for your stay: parking, smoking, pets and Emergencies. See what changed in your stay updates.',
    );
  });
});
