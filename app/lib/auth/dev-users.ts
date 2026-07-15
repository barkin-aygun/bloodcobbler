/**
 * Fixed personas for the DEV_AUTH login picker.
 *
 * Four stable accounts with fixed ids/emails/handles so the demo seed
 * (scripts/seed-demo.ts) can attach teams/competitions to them deterministically
 * and you can demo the whole league loop by switching between them. Pure
 * constants — safe to import from the app (~/) and the seed script (relative).
 * DEV-ONLY; the real Discord path is unaffected.
 */
export const DEV_USERS = {
  admin: {
    id: "dev-user-admin",
    email: "dev-admin@bloodcobbler.local",
    handle: "Ada (Admin)",
    role: "admin",
  },
  commissioner: {
    id: "dev-user-commish",
    email: "dev-commish@bloodcobbler.local",
    handle: "Cyrus (Commissioner)",
    role: "player",
  },
  coachA: {
    id: "dev-user-coach-a",
    email: "dev-coach-a@bloodcobbler.local",
    handle: "Grishnak (Coach A)",
    role: "player",
  },
  coachB: {
    id: "dev-user-coach-b",
    email: "dev-coach-b@bloodcobbler.local",
    handle: "Helga (Coach B)",
    role: "player",
  },
} as const;

export type DevPersonaKey = keyof typeof DEV_USERS;

/** Metadata for the /login persona picker (order + one-line "what they do"). */
export const DEV_PERSONAS: {
  key: DevPersonaKey;
  handle: string;
  role: string;
  blurb: string;
}[] = [
  {
    key: "admin",
    handle: DEV_USERS.admin.handle,
    role: "admin",
    blurb: "Global admin — can do anything, anywhere.",
  },
  {
    key: "commissioner",
    handle: DEV_USERS.commissioner.handle,
    role: "commissioner",
    blurb: "Runs the demo league — edit or override any game in it.",
  },
  {
    key: "coachA",
    handle: DEV_USERS.coachA.handle,
    role: "coach",
    blurb: "Owns a team in the demo league — files reports for own games.",
  },
  {
    key: "coachB",
    handle: DEV_USERS.coachB.handle,
    role: "coach",
    blurb: "Owns the opposing team — confirms filed results.",
  },
];

export function isDevPersonaKey(value: string): value is DevPersonaKey {
  return value in DEV_USERS;
}
