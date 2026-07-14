/**
 * Re-vendors the canonical Blood Bowl 2025 reference data from the sibling
 * `bloodygit` repo into app/data/bloodygit/, so a data change there lands here
 * as a reviewed diff rather than a runtime dependency.
 *
 *   npm run sync-data            # uses ../bloodygit/data
 *   BLOODYGIT_DATA=/path npm run sync-data
 *
 * After copying it re-parses everything through the Zod schemas so a drift in
 * the upstream shape fails loudly here instead of at runtime in the app.
 */
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const src = resolve(
  repoRoot,
  process.env.BLOODYGIT_DATA ?? "../bloodygit/data",
);
const dest = join(repoRoot, "app", "data", "bloodygit");

const TOP_LEVEL_FILES = [
  "rosters.json",
  "skills.json",
  "skills_registry.json",
  "star_players.json",
  // Bloodcobbler-authored BB2025 advancement tables (corrected data); kept in
  // the upstream repo too so re-syncing does not drop it.
  "advancement_tables.json",
];

function main() {
  mkdirSync(join(dest, "rules"), { recursive: true });

  for (const file of TOP_LEVEL_FILES) {
    cpSync(join(src, file), join(dest, file));
    console.log(`copied ${file}`);
  }

  const ruleFiles = readdirSync(join(src, "rules")).filter((f) =>
    f.endsWith(".json"),
  );
  for (const file of ruleFiles) {
    cpSync(join(src, "rules", file), join(dest, "rules", file));
  }
  console.log(`copied ${ruleFiles.length} rules files`);

  // Re-parse through the schemas; import after copy so it validates fresh data.
  console.log("validating…");
  import("../app/data/schema.ts")
    .then((m) => {
      console.log(
        `ok — ${m.TEAMS.length} teams, ${Object.keys(m.SKILLS).length} skills, ${m.STAR_PLAYERS.length} star players`,
      );
    })
    .catch((err) => {
      console.error("validation FAILED:", err);
      process.exit(1);
    });
}

main();
