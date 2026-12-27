---
title: Deployment
description: "How auth-forge reaches production: the Workers Builds setup, the API token, the dashboard setup held outside this repository, the order of the first deployment, and how a commit is deployed after it."
defers:
  - node_modules/@y-core/forge/src/tooling/cf/README.md
  - node_modules/@y-core/forge/docs/CLOUDFLARE_TOOLING.md
  - docs/AUTH_HOST.md
  - docs/INTEGRATION.md
---

# Deployment

## 1. What a push to `production` runs

**A push to the `production` branch deploys the live Worker, through Cloudflare Workers Builds alone** (`CLOUDFLARE_TOOLING.md` §2). A push to
`main` builds and deploys nothing. How to deploy a commit is §5. Nothing in this repository holds the dashboard's settings,
so this table records them:

| Setting | Value |
| --- | --- |
| Git repository | `y-core/auth-forge` on GitHub |
| Worker name | `auth-forge`, the `name` in `wrangler.jsonc` |
| Production branch | `production` |
| Enable Preview Builds | Off, so no other branch builds, `main` included |
| Root directory | The repository root, the default |
| Build command | `bun install --frozen-lockfile && bun run build:assets && bunx forge verify` |
| Deploy command | `bunx forge cf apply --commit` |
| API token | `auth-forge-builds` (§1a) |
| Build secret | `CLOUDFLARE_API_TOKEN`, the value of the same token |
| Build variable | `CLOUDFLARE_ZONE_ID` |

**`bunx forge cf apply --help` lists what the deploy command runs, in order.** Its sync step sets the `BUN_VERSION` build variable from
`packageManager`.

### 1a. API token for the host and the builds

**Create one user API token named `auth-forge-builds`, under My Profile > API Tokens > Create Token > Create Custom Token.** An account-owned token
fails, because the Workers Builds API refuses it
([Builds API reference](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/)). Give it these permissions:

| Scope | Permission | Level |
| --- | --- | --- |
| Account | Workers Scripts | Edit |
| Account | D1 | Edit |
| Account | Workers R2 Storage | Edit |
| Account | Workers Builds Configuration, which forge's messages call Workers CI | Edit |
| Account | Account Rulesets | Edit |
| Account | Account Settings | Read |
| Zone | Workers Routes | Edit |
| Zone | Zone WAF | Edit |
| Zone | Single Redirect, which forge's messages call Dynamic Redirect | Edit |
| Zone | Zone | Read |
| User | User Details | Read |
| User | Memberships | Read |

1. Under Account Resources, include only the account that holds the `auth-forge.com` zone and every relying app's Worker. A service binding does
   not cross accounts, and a build finds its account through the token (`CLOUDFLARE_TOOLING.md` §1d).
2. Under Zone Resources, include only `auth-forge.com`.
3. Leave Client IP Address Filtering empty, because a build runs from Cloudflare's addresses.
4. If you set an end date, replace the token before it. Every deploy fails once it expires.
5. Save the value in a password manager. Cloudflare does not show it again.

## 2. Setup in the Cloudflare dashboard

**No command in this repository does any of these steps.** Do them in the Cloudflare dashboard, in the account that will hold the Worker.

### 2a. Zone and R2

1. Check that `auth-forge.com` is an active zone in the account.
2. Under DNS > Records, check that no `A`, `AAAA` or `CNAME` record on `auth-forge.com` itself is still in use. The deploy makes the Worker the
   domain's origin, and can replace such a record without asking.
3. Under SSL/TLS > Edge Certificates, turn on Always Use HTTPS. The app serves only its `https` origin.
4. Under Security > Settings, turn off Email Address Obfuscation. Cloudflare turns it on by default, and it rewrites the addresses that the
   account and admin pages show
   ([Email Address Obfuscation](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/)).
5. Under Storage & databases > R2 > Overview, add the R2 subscription if the account has none. It is free up to the included usage, but asks for
   checkout, and the backup bucket cannot be created without it ([R2 get started](https://developers.cloudflare.com/r2/get-started/)).

### 2b. Mail domain and recipients

**Sign-in fails until the domain can send.**

1. Under Compute > Email Service > Email Sending, select Onboard Domain and choose `auth-forge.com`, the domain of `EMAIL_FROM` in
   `wrangler.jsonc`. Cloudflare then writes the SPF, DKIM and DMARC records, and keeps a DMARC record that already exists
   ([Domain configuration](https://developers.cloudflare.com/email-service/configuration/domains/)).
2. Open the domain's Settings there and turn off "Enable email preview" before anyone signs up. Cloudflare turns it on for a new domain, and it
   stores each message with its sign-in code ([`AUTH_HOST.md`](./AUTH_HOST.md#5-logging-excludes-addresses-codes-and-secrets) §5).
3. Choose who can receive a code:

| Workers plan | Who receives mail | What to do |
| --- | --- | --- |
| Free | Only the account's verified destination addresses | Add each person's address under Email Service > Email Routing > Destination Addresses, the first administrator's included. Each person opens Cloudflare's mail and selects "Verify email address" ([Destination addresses](https://developers.cloudflare.com/email-service/configuration/destination-addresses/)). |
| Paid | Anyone | Check the account's daily sending limit. Past it, no code reaches an address that is not a verified destination ([Email Service limits](https://developers.cloudflare.com/email-service/platform/limits/)). |

**On Workers Free, anyone whose address is not verified gets no code**, a relying app's visitor and a changed account address included.

**Workers Free also allows 10 ms of CPU time for each request.** If the Worker's Metrics tab shows "Exceeded CPU limit", move the account to Workers
Paid and deploy again ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)).

### 2c. Turnstile widget and keys

1. On the Turnstile page, select Add widget. Name it `auth-forge`, choose the region Rest of World, add the hostname `auth-forge.com`, and choose
   the Managed mode. Leave pre-clearance off.
2. Keep the sitekey and the secret key for §3c.

## 3. Steps of the first deployment

**Run every command here on the host, never in an agent workspace** (`CLOUDFLARE_TOOLING.md` §1d). Do not move `production` to the commit to
deploy before step 8.

1. Complete the dashboard setup in §2.
2. Create the API token, as §1a sets out.
3. Prepare the checkout and the shell, as §3a sets out.
4. Create the account resources and the zone rules, as §3b sets out.
5. Set each provided secret, as §3c sets out.
6. Create the `production` branch one commit behind `main`, so that the push in step 8 moves it and starts a build:

   ```sh
   git push origin main
   git push origin main~1:refs/heads/production
   ```

   Then connect the repository. In Workers & Pages, open the `auth-forge` Worker that step 4 drafted, select Settings > Builds > Connect,
   and enter the settings in §1. If the repository is not listed, an owner of the `y-core` organization
   installs the Cloudflare Workers & Pages GitHub App on it.
7. Preview the deployment. If the plan closes with `--commit would stop at step`, or the command exits `1`, fix that step and run it again
   before you go on:

   ```sh
   bun run build:assets
   bunx forge cf apply
   ```

8. Deploy the latest commit with `git push origin main:production`. Watch the build under the Worker's Deployments tab, View build history,
   until it succeeds.
9. Check the deployment, as §4 sets out, and claim the first administrator there.

**Deploy auth-forge before any relying app.** An app's deploy fails while the Worker its `AUTH` binding names does not exist. Registering an app is
[`INTEGRATION.md`](./INTEGRATION.md#2-registering-an-app-as-a-client) §2.

### 3a. Checkout and shell on the host

1. In a checkout on the host, at the commit to deploy, run `bun install --frozen-lockfile`. Installed packages hold binaries for one platform, so
   use a checkout whose `node_modules` no Linux workspace shares.
2. Copy the account id and the zone id from the API section of the `auth-forge.com` overview page.
3. Set the credentials in the shell. The first line reads the token without echoing it or leaving it in the history:

   ```sh
   read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
   export CLOUDFLARE_ACCOUNT_ID=<account id>
   export CLOUDFLARE_ZONE_ID=<zone id>
   ```

### 3b. Account resources and zone rules

**Decide where the D1 database lives first, because its jurisdiction or location can be set only at creation**
([D1 data location](https://developers.cloudflare.com/d1/configuration/data-location/)):

| Choice | What to do before the sync |
| --- | --- |
| Close to where you run the sync | Nothing. This is Cloudflare's default. |
| A jurisdiction | Set `jurisdiction` on the top-level `d1_databases` entry in `wrangler.jsonc`. |
| A location hint | Create the database in the dashboard, on the D1 page, with that location and the name `AUTH_FORGE_DB`. The sync finds it by that name. |

```sh
bunx forge cf sync                  # preview: AUTH_FORGE_DB and auth-forge-backups read `create on --commit`
bunx forge cf sync --commit         # creates D1, R2 and the key slots, and writes the database id
bunx forge cf sync zone             # preview: every rule made by hand reads `kept`
bunx forge cf sync zone --commit
```

1. Copy the new `database_id` into the top-level `D1_DATABASE_ID` var, which no command writes.
2. Run `bun run verify`, then commit `wrangler.jsonc` on `main`.

**These rows are expected before the first deployment.** `drift` for `preview_database_id` names the local placeholder, and no preview is deployed.
`missing` marks each secret that §3c sets, and `unavailable` marks what the Worker or its builds do not have yet.

### 3c. Secrets that production needs

**Set each secret that `src/app/secrets.ts` declares as provided and not optional.** Each command prompts for the value without echoing it:

```sh
bunx forge cf secret set TURNSTILE_SITE_KEY --remote      # the widget's sitekey
bunx forge cf secret set TURNSTILE_SECRET_KEY --remote    # the widget's secret key
openssl rand -hex 32                                      # the health secret: save it, §4 uses it
bunx forge cf secret set HEALTH_SECRET --remote
bunx forge cf secret status --remote                      # prints `ready` once nothing is missing
```

The sync in §3b generated the key slots, so no one enters those.

**Never set `DEV_MAILBOX_TOKEN` in production.** Only the development build reads it.

## 4. Checks after a first deployment

**Do these in order.** The certificate can take some minutes after the build succeeds.

| Check | Expected |
| --- | --- |
| Open `https://auth-forge.com/auth/signin` | The page loads with a valid certificate, and the Turnstile widget passes |
| Open `http://auth-forge.com/auth/signin` | It redirects to `https` |
| Open the Worker's `workers.dev` address | Nothing answers |
| Request `https://auth-forge.com/api/health/deep` with the `x-health-secret` header | `200`, and every check healthy |
| Sign up at `/auth/signup` with an address that can receive mail (§2b) | The code arrives, and the message's headers show SPF, DKIM and DMARC passing |
| Enroll the authenticator app and a passkey, then sign in with each | Both sign in |
| Claim the first administrator with that account ([`AUTH_HOST.md`](./AUTH_HOST.md#4-first-administrator-through-the-approval-code) §4). Make the code with `openssl rand -hex 32`, since one under 32 characters is refused | `/admin` opens, and the code is deleted |
| Read the Worker's logs after the next full hour | The scheduled run succeeded |

## 5. Deploying a commit to production

**To deploy, move the `production` branch forward to a commit on `main`, the latest or one you name.** Run it on the host. No version or tag is
needed, and nobody commits to `production` itself:

```sh
git push origin main                              # publishes the work, and deploys nothing
git push origin main:production                   # deploys the latest commit
git push origin <commit>:refs/heads/production    # or deploys the commit you name
```

**A deployment carries every commit on `main` up to the one named.** To list what the next one would deploy, run `git fetch origin` and then
`git log --oneline origin/production..main`.

**Never force `production` back to an earlier commit.** Git refuses the push without `--force`, and the database keeps every migration already
applied (`bunx forge cf apply --help` lists the migrate step). To undo a change, revert it on `main` and deploy the revert.

**When you revert a commit that added a migration, keep its file under `config/db/migrations/`.** If an applied migration's file is missing, every
deploy stops at the migrate step. Reverse its schema change with a new migration (`DATABASE_MANAGEMENT.md` §1).

**Restrict who can push to `production`** with a GitHub branch ruleset that also blocks force pushes and deletion, because a push there deploys the
live Worker.
