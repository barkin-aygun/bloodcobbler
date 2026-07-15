/**
 * Default (suggested) names for players, teams, leagues, and tournaments.
 *
 * Used as "sticky placeholders": a form pre-picks a random default and shows it;
 * if the user leaves the field blank (never typed, or cleared it) the shown
 * default is accepted as the value. Pure module — no I/O.
 */

export type NameKind = "player" | "team" | "league" | "tournament";

/** Flavourful individual player names across the Old World's many peoples. */
export const PLAYER_NAMES: readonly string[] = [
  "Grishnak the Gouger", "Bonecrack Grimtooth", "Skargut Fang", "Ulfric Ironhide",
  "Morgrim Skullsplitter", "Nizzik Quickclaw", "Old Bloodnose", "Gurgle the Foul",
  "Sir Reginald Facebreaker", "Brakka Two-Heads", "Snotmuncher", "Vargpast Grim",
  "Helga Bonebreaker", "Thrudd Ale-Belly", "Fenwick Thornbriar", "Silvaneth Swift",
  "Mudge the Masher", "Krut Skabnose", "Wilhelm Krieg", "Da Bash Bruvva",
  "Squigly", "Ratchit Tailbiter", "Kaptin Grimjaw", "Ogrund Stonejaw",
  "Lucius the Craven", "Grak Redmaw", "Pox the Plagued", "Rotgut Festerhand",
  "Ashvaldr Doomhowl", "Gilly Greenblade", "Pip Underfoot", "Bramble Meadowlark",
  "Skulk", "Gnash Ironbelly", "Vorga the Vile", "Durkin Blackaxe",
  "Cornelius Prim", "Sven Two-Fist", "Grubby Longtoe", "Malkith Nightblade",
  "Hrothgar the Bold", "Splatter", "Nurglitch", "Zoggy Zapfang",
  "Berthold Meat-Hook", "Isolde Ravenhair", "Grond", "Wretch",
  "Aelfric Palewind", "Torvald Skullhelm", "Muckspreader", "Bloodwyn Gash",
  "Percival Thudd", "Gorbash", "Nettle Thistledown", "Vashka Coldhand",
  "Rikkart Grave", "Boggle-Eye", "Uzgub Snaggletooth", "Serana Duskmourn",
  "Halvar the Hnewn", "Dregg", "Fizzwick Sparktail", "Grimwald Ashborn",
];

/** Team names — punny, brutal, and grim, the way the Cabalvision crowd likes them. */
export const TEAM_NAMES: readonly string[] = [
  "Da Skull Krunchers", "Gouged Eye Gougers", "Reikland Reavers", "Middenheim Maulers",
  "Bad Bay Hackers", "Chaos All-Stars", "Rotten Rampagers", "Underworld Creepers",
  "Skavenblight Scramblers", "Tinytown Tenderizers", "Elfheim Eagles", "Naggaroth Nightmares",
  "Wolfenburg Crushers", "Thunder Lizards", "The Doom Lords", "Blitzkrieg Bandits",
  "The Meat Grinders", "Nurgle's Rotters", "Grudge Match United", "Bonebreaker Bruisers",
  "Greenfield Grasshuggers", "Darkside Cowboys", "Champions of Death", "Bright Crusaders",
  "Orcland Raiders", "Da Boyz", "Marauders of Mayhem", "The Pain Train",
  "Karak Norn Kingslayers", "Dwarf Giants", "Vampire Kisses", "Athelorn Avengers",
  "The Rotters' Rot", "Snotling Scrappers", "Lustria Lizards", "Grimguard Gladiators",
  "The Skull Cracks", "Festering Fists", "Talabheim Titans", "Ironclad Immortals",
  "Sylvanian Slashers", "Mousillon Maulers", "The Blood Tide", "Gnarlwood Guardians",
  "Redfang Rippers", "The Foul Play", "Nuln Ninth Legion", "Averland Aces",
];

/** League names — the standing competitions of the gridiron world. */
export const LEAGUE_NAMES: readonly string[] = [
  "Old World Classic", "The Spike! League", "Blood & Guts League", "Sunday Night Slobberknockers",
  "Grimguard Gridiron League", "The Meatgrinder Circuit", "Cabalvision Premier League",
  "Lower Bumsville Rec League", "Dungeon Depths League", "Border Princes Brawl",
  "Nuln Iron League", "The Gnoblar Gauntlet", "Worlds Edge Superleague",
  "The Bloody Sunday League", "Reikland Regional", "Chaos Wastes Championship",
  "The Splat Pack", "Middenland Mayhem", "The Broken Femur League", "Skavenblight Sewer League",
  "The Grinder's Guild", "Amberfield Amateurs", "Death Zone League", "The Bruise Brothers League",
  "Old Blighty Bowl League", "The Concussion Conference", "Grudgekeg League", "The Turf War",
];

/** Tournament names — one-off cups and invitationals worth losing teeth for. */
export const TOURNAMENT_NAMES: readonly string[] = [
  "Blood Bowl", "The Chaos Cup", "Spike! Magazine Trophy", "Dungeonbowl", "The Skull Cup",
  "Bilious Bowl", "The Gouged Eye Invitational", "Kislev Klassic", "Death Zone Open",
  "The Bloodweiser Cup", "Sylvanian Slam", "Griffbowl", "The Bonebreaker Brawl",
  "Nuln Knockout", "The Rotgut Rumble", "Ironhelm Invitational", "The Grinder Grand Prix",
  "Wolfenburg Winter Cup", "The Splatterday Special", "Mortuary Cup", "The Grudge Cup",
  "Lustrian Open", "The Maimers' Melee", "Karak Ankor Kup", "The Foul Play Finals",
  "Reikland Rumble", "The Last Leg Trophy", "Cabalvision Cup", "The Turf Toe Tourney",
];

const LISTS: Record<NameKind, readonly string[]> = {
  player: PLAYER_NAMES,
  team: TEAM_NAMES,
  league: LEAGUE_NAMES,
  tournament: TOURNAMENT_NAMES,
};

export interface RandomNameOptions {
  /** Names to avoid (e.g. other players already on the same team). */
  exclude?: Iterable<string>;
  /** Injectable RNG in [0, 1) for deterministic tests; defaults to Math.random. */
  rng?: () => number;
}

/** Pick one random default name of the given kind. */
export function randomName(
  kind: NameKind,
  opts: RandomNameOptions = {},
): string {
  const { exclude, rng = Math.random } = opts;
  const excluded = new Set(exclude ?? []);
  const full = LISTS[kind];
  const pool = full.filter((n) => !excluded.has(n));
  // If everything is excluded, fall back to the full list rather than fail.
  const list = pool.length > 0 ? pool : full;
  const i = Math.floor(rng() * list.length) % list.length;
  return list[i]!;
}

/**
 * Pick `count` distinct random default names of the given kind (e.g. one per
 * player on a fresh roster). Repeats only if `count` exceeds the list size.
 */
export function randomNames(
  kind: NameKind,
  count: number,
  opts: RandomNameOptions = {},
): string[] {
  const rng = opts.rng ?? Math.random;
  const chosen: string[] = [];
  const seed = new Set(opts.exclude ?? []);
  for (let i = 0; i < count; i++) {
    const name = randomName(kind, { exclude: [...seed, ...chosen], rng });
    chosen.push(name);
  }
  return chosen;
}

/**
 * Resolve a submitted field value against the default that was shown: returns
 * the trimmed input if the user typed something, otherwise the shown default.
 * This is the "sticky placeholder" rule — a shown default is accepted when the
 * field is left blank or cleared.
 */
export function resolveName(input: string | null | undefined, shownDefault: string): string {
  const trimmed = (input ?? "").trim();
  return trimmed.length > 0 ? trimmed : shownDefault;
}
