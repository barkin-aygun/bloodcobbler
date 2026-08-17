/**
 * The vendored FUMBBL squads used as realistic dev data.
 *
 * Eight teams from one real FUMBBL league, exported from the public API
 * (`https://fumbbl.com/api/team/get/<id>`) and committed rather than fetched at
 * runtime — the same rule the BB2025 reference data follows, so a refresh lands
 * as a reviewed diff. See ./README.md for provenance and how to re-export.
 *
 * Only fields the importer needs are kept; see `app/lib/fumbbl.ts` for the
 * mapping onto our BB2025 reference data.
 */
import type { FumbblTeam } from "~/lib/fumbbl.ts";

import chaosDwarf from "./teams/1158586.json";
import amazon from "./teams/1158599.json";
import skaven from "./teams/1158603.json";
import nurgle from "./teams/1158642.json";
import tombKings from "./teams/1158683.json";
import darkElf from "./teams/1158859.json";
import shamblingUndead from "./teams/1161119.json";
import woodElf from "./teams/1167311.json";

/** All eight squads, in a stable order (the seed relies on it). */
export const FUMBBL_TEAMS: FumbblTeam[] = [
  tombKings,
  amazon,
  nurgle,
  chaosDwarf,
  darkElf,
  shamblingUndead,
  woodElf,
  skaven,
] as unknown as FumbblTeam[];
