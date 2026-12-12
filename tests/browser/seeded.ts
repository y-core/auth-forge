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
