/**
 * Fixed identities for the DEV_AUTH login shim.
 *
 * Using STABLE ids (not random UUIDs) lets the demo seed (scripts/seed-demo.ts)
 * attach sample teams/competitions to the same dev accounts you sign in as, so
 * "My Teams" / "My Tournaments" are populated locally. Pure constants — safe to
 * import from both the app (~/) and the seed script (relative). Dev-only.
 */
export const DEV_USERS = {
  admin: {
    id: "dev-user-admin",
    email: "dev-admin@bloodcobbler.local",
    handle: "Dev Admin",
    role: "admin",
  },
  player: {
    id: "dev-user-player",
    email: "dev-player@bloodcobbler.local",
    handle: "Dev Player",
    role: "player",
  },
} as const;

export type DevUserKey = keyof typeof DEV_USERS;
