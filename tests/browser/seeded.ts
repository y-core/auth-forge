import { RELYING_CLIENT_ID, RELYING_ORIGIN } from "./hosts";

/** Each is a Playwright `browserName`. */
export const SEEDED_ENGINES = ["chromium", "firefox", "webkit"] as const;

/** Base32, and a test value only. */
export const SEEDED_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"; // warden-allow workers-platform-no-hardcoded-secret — a test account's authenticator secret

/** Spells out forge's TOTP defaults. */
export const SEEDED_TOTP_URI = `otpauth://totp/seeded?secret=${SEEDED_TOTP_SECRET}&algorithm=SHA1&digits=6&period=30`;

/** One account per engine, because every engine shares the one server. */
export function seededAddress(engine: string): string {
  return `ada+${engine}@example.com`;
}

export const SEEDED_CLIENT = {
  slug: "relying-fixture",
  id: RELYING_CLIENT_ID,
  name: "Fixture Notes",
  redirectUri: `${RELYING_ORIGIN}/auth/callback`,
  postLogoutUri: `${RELYING_ORIGIN}/`,
} as const;

/** Seeded per engine, so no two cases read one address's mail at once. */
export const SEEDED_JOURNEYS = {
  member: { role: "member", admin: false },
  leaver: { role: "member", admin: false },
  outsider: { role: undefined, admin: false },
  grantee: { role: undefined, admin: false },
  admin: { role: undefined, admin: true },
  passkey: { role: "member", admin: false },
  overseer: { role: undefined, admin: true },
  overseen: { role: "member", admin: false },
  account: { role: undefined, admin: false },
  returning: { role: undefined, admin: false },
  keyholder: { role: undefined, admin: false },
} as const;

export type SeededJourney = keyof typeof SEEDED_JOURNEYS;

export function journeyAddress(engine: string, journey: SeededJourney): string {
  return `${journey}+${engine}@example.com`;
}
