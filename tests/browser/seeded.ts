import { RELYING_CLIENT_ID, RELYING_ORIGIN } from "./hosts";

/** Every engine `playwright.config.ts` can run, by Playwright's `browserName`; Firefox and WebKit run only with a compat server, and an unused seed costs nothing. */
export const SEEDED_ENGINES = ["chromium", "firefox", "webkit"] as const;

/** The base32 authenticator secret every seeded account's confirmed TOTP app holds: a test fixture, piped to `forge auth user add`. */
export const SEEDED_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

/** The provisioning URI an authenticator app enrolled with the seeded secret would read, at forge's SHA-1, six-digit, 30-second defaults. */
export const SEEDED_TOTP_URI = `otpauth://totp/seeded?secret=${SEEDED_TOTP_SECRET}&algorithm=SHA1&digits=6&period=30`;

/** The non-admin account seeded for `engine`: one per engine, so no two engines share an account on the one server. */
export function seededAddress(engine: string): string {
  return `ada+${engine}@example.com`;
}

/** The relying fixture as the global setup registers it on auth-forge: invite only, returning to its callback and, after a sign-out, its landing. */
export const SEEDED_CLIENT = {
  slug: "relying-fixture",
  id: RELYING_CLIENT_ID,
  name: "Fixture Notes",
  redirectUri: `${RELYING_ORIGIN}/auth/callback`,
  postLogoutUri: `${RELYING_ORIGIN}/`,
} as const;

/** Each journey's account, seeded per engine so no two cases read one address's mail at once, with its grant on the fixture and admin flag. */
export const SEEDED_JOURNEYS = {
  member: { role: "member", admin: false },
  leaver: { role: "member", admin: false },
  outsider: { role: undefined, admin: false },
  grantee: { role: undefined, admin: false },
  admin: { role: undefined, admin: true },
  passkey: { role: "member", admin: false },
  account: { role: undefined, admin: false },
  returning: { role: undefined, admin: false },
  keyholder: { role: undefined, admin: false },
} as const;

export type SeededJourney = keyof typeof SEEDED_JOURNEYS;

/** The address `journey` signs in with on `engine`. */
export function journeyAddress(engine: string, journey: SeededJourney): string {
  return `${journey}+${engine}@example.com`;
}
