# Vendored FUMBBL squads (dev data)

Eight real teams from a single [FUMBBL](https://fumbbl.com) league, used by
`npm run db:seed:demo` so local dev data has believable roster shapes — lopsided
position counts, a lineman with two skills next to a star with none, niggles and
stat busts — instead of the uniform squads a generator produces.

Exported from FUMBBL's **public** API and committed here, not fetched at runtime,
so a refresh arrives as a reviewed diff (the same rule `app/data/bloodygit`
follows).

| File | Race | Team | FUMBBL coach |
|---|---|---|---|
| `teams/1158683.json` | Tomb Kings | Mum says Hi | creebefu's league |
| `teams/1158599.json` | Amazon | Riggheart Rattlers | " |
| `teams/1158642.json` | Nurgle | Nurgle's Nastie boys | " |
| `teams/1158586.json` | Chaos Dwarf | Gonebad Hate-bearers | " |
| `teams/1158859.json` | Dark Elf | Black Ark Bimbos | " |
| `teams/1161119.json` | Shambling Undead | Death and Tackles | " |
| `teams/1167311.json` | Wood Elf | Floral Dancers | " |
| `teams/1158603.json` | Skaven | Runalun | " |

Each file is a trimmed `https://fumbbl.com/api/team/get/<id>` response: identity,
staff, treasury, and per-player number / name / position / earned skills / SPP /
injury code. Match history is **not** imported — the demo league starts with no
games played; the squads arrive already developed, which is exactly the
"register a team at any progression" case.

## Re-exporting

```bash
curl -s https://fumbbl.com/api/team/get/1158683 | jq .
```

Keep the trimmed shape in `app/lib/fumbbl.ts` (`FumbblTeam`) in sync, and re-run
`npm test` — `fumbbl.test.ts` asserts every player still maps onto a BB2025
position and that FUMBBL's own spent-SPP totals still agree with our cost tables.

These are other people's teams, reproduced as sample data with light
attribution. They are development fixtures only — nothing here ships to
production, and no coach account is created for the original owners.
