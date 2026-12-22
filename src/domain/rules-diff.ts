import type { Category } from '../generated/prisma/enums.js';

// Which house-rules changes matter to a guest during their stay. Deterministic,
// no LLM: a section matters when it was added, removed or edited between two
// versions and its questions carry a high enough category risk.

export type SectionChange = 'added' | 'removed' | 'edited';

export interface ChangedSection {
  key: string;
  change: SectionChange;
}

/** Per version: `{ [sectionKey]: sectionHash }`, as stored on ruleset_versions. */
export type SectionHashes = Readonly<Record<string, string>>;

/** Per version: the categories of each section's questions. */
export type SectionCategories = Readonly<
  Partial<Record<string, readonly Category[]>>
>;

export interface AffectingSection extends ChangedSection {
  /** Categories of the section's questions in either version, highest risk first. */
  categories: Category[];
  /** Null when the section has no questions in either version: risk unknown. */
  risk: number | null;
}

const CATEGORY_LABELS: Record<Category, string> = {
  check_in_out: 'check-in and check-out',
  guests_visitors: 'guests and visitors',
  noise: 'noise',
  parking: 'parking',
  smoking: 'smoking',
  pets: 'pets',
  deposits_damages: 'deposits and damages',
  trash: 'trash',
  amenities: 'amenities',
  emergencies: 'emergencies',
};

/** Sections added, removed or edited (same key, different hash), sorted by key. */
export function diffSections(
  before: SectionHashes,
  after: SectionHashes,
): ChangedSection[] {
  const keys = [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ].sort();
  const changes: ChangedSection[] = [];
  for (const key of keys) {
    // Object.hasOwn, not `in`: a section keyed "constructor" must not match the prototype.
    if (!Object.hasOwn(before, key)) changes.push({ key, change: 'added' });
    else if (!Object.hasOwn(after, key))
      changes.push({ key, change: 'removed' });
    else if (before[key] !== after[key])
      changes.push({ key, change: 'edited' });
  }
  return changes;
}

/** The highest risk among a section's question categories; null when it has none. */
export function sectionRisk(
  categories: readonly Category[],
  risk: Readonly<Record<Category, number>>,
): number | null {
  return categories.length === 0
    ? null
    : Math.max(...categories.map((c) => risk[c]));
}

/**
 * The changed sections that affect a stay: risk at least `minRisk`, or unknown
 * because the section has no questions in either version (for example, lost
 * to a provider outage): when in doubt, notify. A section's categories come
 * from its questions in the old and the new version, so a removed or an added
 * section is covered too. Highest risk first; unknown ones last.
 */
export function changesAffectingStay(
  changes: readonly ChangedSection[],
  categories: { before: SectionCategories; after: SectionCategories },
  risk: Readonly<Record<Category, number>>,
  minRisk: number,
): AffectingSection[] {
  const affecting: AffectingSection[] = [];
  for (const change of changes) {
    const union = [
      ...new Set([
        ...ownCategories(categories.before, change.key),
        ...ownCategories(categories.after, change.key),
      ]),
    ].sort((a, b) => risk[b] - risk[a] || a.localeCompare(b));
    const level = sectionRisk(union, risk);
    if (level === null || level >= minRisk) {
      affecting.push({ ...change, categories: union, risk: level });
    }
  }
  return affecting.sort((a, b) => (b.risk ?? -1) - (a.risk ?? -1));
}

/**
 * The fixed update text, no LLM. Names each changed category once, in the
 * order given; a section with unknown risk is named by its heading.
 */
export function updateMessage(
  buildingName: string,
  sections: readonly { heading: string; categories: readonly Category[] }[],
): string {
  const names: string[] = [];
  for (const section of sections) {
    const labels =
      section.categories.length > 0
        ? section.categories.map((c) => CATEGORY_LABELS[c])
        : [section.heading];
    for (const label of labels) if (!names.includes(label)) names.push(label);
  }
  return `The house rules at ${buildingName} changed for your stay: ${joinList(names)}. See what changed in your stay updates.`;
}

/**
 * Own keys only: a section keyed "constructor" with no questions must read as
 * "no categories", not as Object.prototype.constructor (spreading it would throw).
 */
function ownCategories(
  map: SectionCategories,
  key: string,
): readonly Category[] {
  return (Object.hasOwn(map, key) ? map[key] : undefined) ?? [];
}

function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
