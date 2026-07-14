/**
 * Promote a user to `admin` in the LOCAL D1 database.
 *
 *   npm run db:seed:local                       # promote the earliest user
 *   npm run db:seed:local -- someone@email       # by email
 *   npm run db:seed:local -- 123456789012345678  # by Discord id
 *
 * The first real user should be seeded as admin (they then assign roles to
 * everyone else). Local dev also has the DEV_AUTH login shim, which already
 * seeds a `dev-admin@bloodcobbler.local` admin on first use — this script is for
 * promoting a real (e.g. Discord-created) account after it first signs in.
 *
 * Shells out to Wrangler so it operates on the same local SQLite file
 * (.wrangler/state) the dev server uses. It never touches a remote database.
 */
import { execFileSync } from "node:child_process";

const identifier = process.argv[2]?.trim();

let where: string;
if (!identifier) {
  where = "id = (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)";
} else if (identifier.includes("@")) {
  where = `email = '${identifier.replace(/'/g, "''")}'`;
} else {
  where = `discord_id = '${identifier.replace(/'/g, "''")}'`;
}

const sql = `UPDATE users SET role = 'admin' WHERE ${where}; SELECT id, handle, email, role FROM users WHERE ${where};`;

console.log(`Promoting user (${where}) to admin in local D1…`);
try {
  execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "bloodcobbler-db",
      "--local",
      "--command",
      sql,
    ],
    { stdio: "inherit", env: { ...process.env, CI: "1" } },
  );
} catch {
  console.error(
    "\nFailed. Make sure migrations are applied (npm run db:migrate:local) and a user exists.",
  );
  process.exit(1);
}
