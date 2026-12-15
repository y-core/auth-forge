import { fixtures } from "../fixtures/relying/secrets.fixtures";
import { grantOnFixture, runForge } from "./forge-cli";
import { journeyAddress, SEEDED_CLIENT, SEEDED_ENGINES, SEEDED_JOURNEYS, SEEDED_TOTP_SECRET, seededAddress } from "./seeded";
import type { SeededJourney } from "./seeded";

function addAccount(email: string, admin: boolean): void {
  runForge(["auth", "user", "add", email, "--tests", "--totp", ...(admin ? ["--admin"] : [])], SEEDED_TOTP_SECRET);
}

/** Migrates and seeds the state `forge cf dev --tests` serves, which that server cleared when `webServer` started it. */
export default function globalSetup(): void {
  runForge(["db", "migrate", "--tests", "--yes"]);
  const { slug, id, name, redirectUri, postLogoutUri } = SEEDED_CLIENT;
  runForge(
    ["auth", "client", "add", slug, "--tests", "--id", id, "--name", name, "--redirect-uri", redirectUri, "--post-logout-uri", postLogoutUri],
    fixtures.AUTH_CLIENT_SECRET,
  );
  for (const engine of SEEDED_ENGINES) {
    addAccount(seededAddress(engine), false);
    for (const [journey, { role, admin }] of Object.entries(SEEDED_JOURNEYS) as [SeededJourney, (typeof SEEDED_JOURNEYS)[SeededJourney]][]) {
      const email = journeyAddress(engine, journey);
      addAccount(email, admin);
      if (role !== undefined) grantOnFixture(email, role);
    }
  }
}
