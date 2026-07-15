/**
 * Competition FORMAT labels — labels only, for grouping/filtering competitions
 * and stats. These carry NO rules-engine meaning (no format-specific rules); a
 * competition's `format` column just stores one of these strings (or free text).
 */
export const FORMAT_LABELS = [
  "Majors",
  "Minors",
  "Dungeon Bowl",
  "Sevens",
  "Tournament",
  "League",
  "Exhibition",
  "Other",
] as const;

export type FormatLabel = (typeof FORMAT_LABELS)[number];
