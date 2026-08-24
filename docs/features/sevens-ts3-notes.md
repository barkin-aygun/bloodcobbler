# Third Season Sevens — confirmed rules (working notes)

Source: **Spike issue 22** (printed magazine supplied by the league).
Dictated 2026-08-23; speech-to-text artifacts were resolved by follow-up
questions where noted. The Player Advancement, Draft (offers), Re-drafting,
Desperate Measures and Prayers-to-Nuffle sections below were added the same
day from the copy-pasted printed text; OCR artifacts resolved (e.g.
"ptavers" → players, "Lasing Inuries" → Lasting Injuries).

Status: WORKING NOTES toward refreshing `app/lib/rules/sevens.ts` and
`docs/features/sevens.md`.

Implemented 2026-08-23 (draft side): the Draft table's confirmed numbers are
in code — flat 100,000 GP re-rolls (`Ruleset.rerollCost`), Dedicated Fans
1–5 with +1 per 20,000 GP at draft (`Ruleset.dedicatedFanCost` /
`maxDedicatedFans`, in the draft + registration flows and their validators),
and no skills at draft (there are none to buy). Still pending: the Player
Advancement value table and Leader/Pro ban (game-recording adjacent — left
for a separate pass), and nothing poach/re-draft related will ever be
implemented (eternal league does not use it).

**Scope: bloodcobbler is an ETERNAL LEAGUE tracker** — leagues run forever and
teams persist, so there are no season boundaries to re-draft across. The
Re-draft and poach rules below (The Draft offers, Emergency Call-ups, Raise
Funds, Rest & Relaxation) are recorded **for awareness only**: the eternal
league does not use them, and the app will not implement them.

## Draft

| Rule | Value | vs. current provisional |
|---|---|---|
| Budget | 600,000 GP | unchanged |
| Squad size | 7–11 permanently hired | unchanged |
| Non-Linemen | max 4; positional caps still apply on top | unchanged |
| Re-rolls | flat **100,000 GP** for every team, regardless of roster | CHANGED (was printed cost × 2) |
| Re-rolls | draft-only, never purchasable later | unchanged |
| Re-roll max | 6 | unchanged — CONFIRMED |
| Assistant coach | 20k each | unchanged |
| Cheerleader | 20k each | unchanged |
| Apothecary | 80k | unchanged |
| Wandering Apothecary | hireable as an inducement later | NEW — app inducements are 11s-only today |
| Dedicated Fans | start 1; +1 per 20,000 GP; draft-only; min 1, max 5 | NEW numbers (11s stays 1..6 — CONFIRMED) |
| Dedicated Fans after draft | gain/lose only through games | NEW — no mid-league buying |

## Player Advancement — CONFIRMED

Resolves the open "Progression?" question. Full text:

- **No SPP.** "players do not earn Star Player Points for their achievements".
  Instead, after every game, **one player per team automatically gains a new
  randomly generated Primary or Secondary skill**.
- **Eligible:** any player who was not removed as a **Casualty** during the
  game.
- **Primary route (coach's choice):** the coach selects the player **and a
  category**; then **three Skills are chosen from that category** — two by the
  coach, one by the opponent, **alternating, coach picks first** — and a **D3**
  decides which of the three the player learns. (Printed example: Claws /
  Very Long Legs / Iron Hard Skin; D3 = 2 → Iron Hard Skin.)
- **Secondary route (random):** randomly select any eligible player; they gain
  a **randomly selected Secondary skill** (Blood Bowl Rulebook p.97).
- Skills are **always randomly generated** — coaches "can do what they can to
  try to improve the quality of their, largely inept, players", but that is it.
- **Leader & Pro are banned**: "no player may ever gain the Leader or Pro
  Skills during Player Advancement — they can never be chosen as a potential
  Skill during this step."
- **Value increase** — Current Value on the Team Draft Roster rises by:

  | | First new skill | Each new skill after the first |
  |---|---|---|
  | Randomly selected Primary | +10,000 GP | +20,000 GP |
  | Randomly selected Secondary | +20,000 GP | +30,000 GP |

  Flat per tier and first-vs-later; **no Elite bonus appears in the table**
  (11s is primary 20k / secondary 40k / Elite +10k — CHANGED for 7s).
- **No firing:** "Coaches may not choose to fire any players or Sideline
  Staff."
- **No temporary retirement:** Sevens has no Lasting Injuries, so players can
  never be Temporarily Retired.

## The Draft (offers) — OUT OF SCOPE, recorded for awareness

> **Timing: all of this happens at the MID-SEASON BREAK, not during the
> season.** The offers, retention payments and the re-drafting below are a
> break-time procedure between seasons/fixture blocks — none of it is part of
> the post-game sequence of any single match. CONFIRMED by the league: the
> old per-game poach roll is abolished — **players can no longer be lost in
> the middle of a season to a call-up**.

The flavour: Sevens players dream of a spot on a proper team; a pay rise,
publicity and a coach who can "help them go the distance" are the only things
that keep them.

- When a player receives an offer, they will likely leave. **To retain them,
  spend gold from the team's Treasury equal to the player's Current Value.**
  Unable to pay → the player is removed from the Team Draft Roster.
- **If the money is paid, the player remains**, but their Current Value
  **increases by 15,000 GP** — "good luck keeping them around forever!"

vs. the current provisional [DZ] rule ("player simply leaves, no
compensation"): **CHANGED** in both the cost (retention is now possible, at
Current Value + a 15k bump) and the timing (see the callout — the per-game
post-game poach roll the app currently models no longer exists). All
awareness-only: the eternal tracker models **no poaching at all**, so when
the provisional per-game draft machinery is retired it gets no replacement.

## Re-drafting — OUT OF SCOPE, recorded for awareness

> **Timing: mid-season break.** The re-draft (Rest & Relaxation, Emergency
> Call-ups, Raise Funds) is part of the same break-time procedure as the
> offers above — not a per-game step.

As BB2020 pp.104–106, with exceptions:

- **Rest & Relaxation:** players set to miss their next game **recover
  automatically**; players roll to remove the Hatred (X) Trait as normal;
  **Temporarily Retiring is not applicable** to Sevens.
- **Emergency Call-ups:** after Rest & Relaxation, roll a **D6 for any player
  that has gained one or more additional Skills** — on a **2+ they are not
  recruited**; on a **1 they are drafted to the main roster** ("without so
  much as a cursory thank you") and removed from the Team Draft Roster.
  vs. [DZ] in-season draft (roll ≤ number of skills gained): CHANGED — TS3 is
  a flat 1-in-6, and it happens at re-draft time.
- **Raise Funds:** Re-draft Budget = **600,000 GP** + whatever remains in the
  team's Treasury + **10,000 GP per fixture won** in the previous season.
  **Cap:** a Re-draft Budget can never exceed **750,000 GP** — anything above
  is demanded by the team's owner.

## Desperate Measures — NEW

A new type of Inducement **unique to Blood Bowl Sevens** — "the dirty tricks
amateur teams are capable of" and "the lengths they will go to to gain an
advantage". For every Desperate Measure purchased, roll a **D8** on the table
(**re-rolling duplicate results**) and note each result. Each measure can be
used **once per game** as described.

| D8 | Measure | Effect |
|---|---|---|
| 1 | **You Dope!** | After both teams have set up, before the Kick-off: choose one of your players, improve their **ST or AG (your choice) by 1** for the rest of the game. But at the end of any Drive they took part in, roll a D6: **3+** they are fine; **1–2** they fall ill and are immediately **Knocked-out** — and may not be rolled to recover during that end-of-Drive phase. |
| 2 | **Razzle-Dazzle** | When you Activate a player: they may declare **two Actions** during their activation. They may not declare the same Action twice, and may not declare two Actions that both contain a Move Action. |
| 3 | **Hangover** | Before either team is set up at the start of the game: choose one **opposition** player, who cannot take part in the **first Drive**. |
| 4 | **Grudge Match** | When you Activate a player: they may declare a **Foul Action even if your team has already declared a Foul this Turn**, and **cannot be Sent-off** when committing it. |
| 5 | **Set Piece** | When one of your players performs a Pass Action: ignore the thrower's **PA** — the Pass is **automatically Accurate on a 2+**; ignore the receiver's **AG** — they **automatically catch on a 2+**. |
| 6 | **Sports Espionage** | When your team suffers a **Turnover**: gain **two Team Re-rolls** after it has been resolved (not usable on the dice that caused the Turnover). |
| 7 | **Discarded Banana Skin** | When an opposition player enters the Tackle Zone of one of your players: they are immediately **Placed Prone** and their Activation **immediately ends** — not a Turnover unless they were holding the ball. |
| 8 | **Magic Scroll** | Before either team is set up: your team gains a single **Sports-Wizard Inducement for free**. |

App relevance: in-game table effects, but the PURCHASE is app-relevant —
Sevens inducements are bought at the **start of a game**, and the pre-game
ceremony (11s inducements, Desperate Measures, the hireable Wandering
Apothecary) is a planned feature to be designed and implemented later.

## Prayers to Nuffle (Sevens table) — NEW

The Sevens table is altered — "Nuffle prefers to focus on grandiose
spectacles after all!" — a **D8** in place of the 11s D16.

| D8 | Result | Effect |
|---|---|---|
| 1 | **Treacherous Trapdoor** | Each time a player from either team enters a square containing a Trapdoor for any reason, roll a D6: on a **1** the Trapdoor falls open and the player falls through — make an Injury Roll exactly as if they had been Pushed into the Crowd. If they were holding the ball, it Bounces from the Trapdoor square. |
| 2 | **Stiletto** | Randomly select one of your players playing this game: they gain the **Stab** Trait for the duration of the game. |
| 3 | **Iron Man** | Select one of your players playing this game: they improve their **AV by 1 (max 11+)** for the duration of the game. |
| 4 | **Knuckle Dusters** | Select one of your players playing this game: they gain the **Mighty Blow** Skill for the duration of the game. |
| 5 | **Blessing of Nuffle** | Randomly select one of your players playing this game: they gain the **Pro** Skill for the duration of the game. |
| 6 | **Moles Under the Pitch** | Opposition players apply a **−1 modifier when attempting to Rush**. |
| 7 | **Under Scrutiny** | Any opposition player performing a **Foul Action is automatically Sent-off if they break armour**, regardless of whether a natural double is rolled. |
| 8 | **Intensive Training** | Randomly select one of your players playing this game: they gain **a single Primary Skill of your choice** for the duration of the game. |

App relevance: table-level, like the other Sevens kick-off/prayer changes —
out of scope for what the app records (per docs/features/sevens.md). Note the
tension with Player Advancement: **Pro** and Primary skills can be granted
*for one game* here even though advancement can never grant them permanently.

## The Veteran

- Exactly **one Lineman** per team; positionals cannot be veterans.
- MA −1; gains a "Veteran" skill; once per game, a free re-roll when the
  player fails a pick-up, catch, or pass, or is knocked down by their own
  block action.
- No Team Value effect. **Table-level — the app does not track it.**

## Open / still to ask

- Kickoffs, Star Players, and any remaining 7s sections — the league will
  send the rest of the book later (Desperate Measures and the Sevens
  Prayers-to-Nuffle table are already captured above).
- The pre-game inducements ceremony: to be designed and implemented later.

Resolved (2026-08-23): re-roll max is 6; 11s Dedicated Fans range stays
1..6; provenance is Spike issue 22.
