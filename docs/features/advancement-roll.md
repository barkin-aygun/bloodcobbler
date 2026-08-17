# Random skill roll ceremony

**Flag:** `rosterManagement` (default on) — the roll lives inside the develop-a-player flow.

## What it does

Buying a **chosen** skill or a characteristic is a purchase: pick it, confirm,
done. Buying a **random** skill is a roll, and the app now performs it as one:

1. Pick `Random primary` (or secondary) and **which category to roll on** —
   BB2025 has the coach choose one of the player's eligible categories before
   any dice are thrown. When a position has only one, it is chosen for them.
2. Press **Confirm**.
3. A smaller panel asks **"Roll the dice?"**, naming the cost and the table, and
   warning that they must take one of the two results.
4. The dice go up. Two D6 per offer: the first says which half of that
   category's twelve-skill table, the second picks the row.
5. **Two skills are offered and one must be taken.** From this point the modal
   cannot be cancelled, dismissed with Escape, or closed by clicking away.

A roll that lands on a skill the player already has is re-rolled, as at the
table, and the discarded rolls are listed under the offers so the result is
visible rather than arriving from nowhere.

## Why the roll is server-side

"You cannot back out" is only true if the roll outlives the page. The dice are
therefore thrown in the action, using `crypto.getRandomValues`, and parked in
`advancement_rolls` before the client sees anything. Consequences:

- **Refreshing does not re-deal.** The loader reads the pending roll back, and
  the modal re-opens itself on the same two skills.
- **Rolling again returns the same hand** rather than a new one.
- **Taking a skill that was not offered is rejected**, so the client cannot
  submit its way to a better result.
- **A pending roll blocks the ordinary `develop` path**, which would otherwise
  be the obvious escape: dislike both dice, buy a chosen skill instead.

The animation is decoration over an authoritative result — the faces spin
client-side, then settle on the numbers the server rolled.

## Data model

`advancement_rolls` (migration `0019_advancement_rolls`), one row per player at
most (a unique index on `player_id`):

| Column | Meaning |
|---|---|
| `type`, `category` | The random advancement and the table it was rolled on. |
| `offers` | The two `{d1, d2, row, skill}` results; the coach takes one. |
| `rerolls` | Discarded rolls, with `reason` (`owned` \| `duplicate`). |
| `spp_cost`, `adv_number` | Frozen at roll time so the price cannot move under a roll already made. |

The row is deleted in the same batch that writes the advancement, so a roll is
never both pending and spent.

## Code

| File | Role |
|---|---|
| `app/lib/advancement-roll.ts` | Pure: the 2D6 table lookup, re-rolls, offer generation. |
| `app/routes/team-detail.tsx` | `roll` / `take` actions and the ceremony modal. |
| `app/lib/db/schema/advancement-rolls.ts` | The pending-roll table. |

## Deferred / notes

- **Table order.** The printed rulebook fixes an order for each category's twelve
  skills; our vendored data records only membership, so the table is addressed
  alphabetically. The set of outcomes and their uniform probabilities are
  identical — only which die pair maps to which skill differs. Recording the
  printed order upstream in `bloodygit` would remove the approximation.
- **Two offers is a house rule.** BB2025 as printed resolves a random skill to a
  single result. This league offers two and takes one; `OFFER_COUNT` in
  `advancement-roll.ts` is the single place that changes.
- A pending roll blocks that player only. Their team-mates advance normally.
