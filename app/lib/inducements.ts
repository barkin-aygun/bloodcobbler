/**
 * Inducements catalog + petty-cash rule (pure).
 *
 * Inducements are temporary, per-game purchases made before kickoff. The
 * lower-Team-Value team ("underdog") receives PETTY CASH equal to the Team Value
 * difference, which it may spend on inducements; either team may also spend from
 * treasury. Catalog costs come from app/data/bloodygit/rules/09_inducements.json.
 *
 * Star Players are hired as inducements too, but they live in their own feature
 * (starPlayers flag / star_players.json), so they're excluded from this catalog.
 */
import inducementsJson from "~/data/bloodygit/rules/09_inducements.json";

export interface InducementDef {
  name: string;
  cost: number;
  description: string;
}

/** Parse a cost that may be a number or a string like "100,000 GP". */
function parseCost(raw: unknown): number | null {
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") {
    const digits = raw.replace(/[^0-9]/g, "");
    if (digits.length > 0) return Number(digits);
  }
  return null;
}

function buildCatalog(): InducementDef[] {
  const common =
    (inducementsJson as { contents?: { common_inducements?: Record<string, { cost?: unknown; description?: string }> } })
      .contents?.common_inducements ?? {};
  const out: InducementDef[] = [];
  for (const [name, def] of Object.entries(common)) {
    if (name === "Star Player") continue; // separate feature
    const cost = parseCost(def.cost);
    if (cost === null) continue; // "Various" etc. — not directly priceable
    out.push({ name, cost, description: def.description ?? "" });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const INDUCEMENT_CATALOG: InducementDef[] = buildCatalog();

export function inducementByName(name: string): InducementDef | undefined {
  return INDUCEMENT_CATALOG.find((i) => i.name === name);
}

export interface PettyCash {
  /** Which side is the underdog, or null when Team Values are equal. */
  underdog: "home" | "away" | null;
  /** Gold the underdog receives (the Team Value difference). */
  amount: number;
}

/** Petty cash = the Team Value gap, awarded to the lower-value team. */
export function pettyCash(homeTv: number, awayTv: number): PettyCash {
  if (homeTv === awayTv) return { underdog: null, amount: 0 };
  return homeTv < awayTv
    ? { underdog: "home", amount: awayTv - homeTv }
    : { underdog: "away", amount: homeTv - awayTv };
}

/**
 * The treasury change (positive = debit, negative = refund) when a team's total
 * inducement spend changes by `changeCost`. Petty cash (`allowance`) is spent
 * first and is free; only spend beyond the allowance touches treasury. So the
 * treasury portion is max(0, total − allowance), and this returns the delta of
 * that portion.
 */
export function inducementTreasuryDelta(
  oldTotal: number,
  changeCost: number,
  allowance: number,
): number {
  const newTotal = oldTotal + changeCost;
  const oldPortion = Math.max(0, oldTotal - allowance);
  const newPortion = Math.max(0, newTotal - allowance);
  return newPortion - oldPortion;
}
