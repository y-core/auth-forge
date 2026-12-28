---
title: Deployment
description: "How auth-forge reaches production and is kept safe there: the Workers Builds and dashboard setup, the first deployment and each one after it, the scheduled backup, and maintenance mode."
defers:
  - node_modules/@y-core/forge/src/tooling/cf/README.md
  - node_modules/@y-core/forge/src/tooling/gate/README.md
  - node_modules/@y-core/forge/docs/CLOUDFLARE_TOOLING.md
  - node_modules/@y-core/forge/docs/DATABASE_BACKUPS.md
  - node_modules/@y-core/forge/src/tooling/db/README.md
  - node_modules/@y-core/forge/src/app/README.md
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
| Build command | `bun install --frozen-lockfile && bun run build:assets` |
| Deploy command | `bunx forge cf apply --commit` |
| API token | `auth-forge-builds` (§1a) |
| Build secret | `CLOUDFLARE_API_TOKEN`, the value of the same token |
| Build variable | `CLOUDFLARE_ZONE_ID` |

**`bunx forge cf apply --help` lists what the deploy command runs, in order.** Its sync step sets the `BUN_VERSION` build variable from
`packageManager`.

**The build does not run `forge verify`, which departs from `CLOUDFLARE_TOOLING.md` §2 and forge's `cf` README.** They run it in the build, to
catch a push that the hook in §3d never saw. The build stays short, because `verify:push` tests the commit before the push.
**Accepted risk:** a push that skips the hook deploys with no test run. The deploy command still checks the secrets, the account resources, the
zone rules and the bundle.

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

**Run every command here on the host, never in an agent workspace** (`CLOUDFLARE_TOOLING.md` §1d), except those that §3b and §3d mark for
the workspace. Do not move `production` to the commit to deploy before step 9.

1. Complete the dashboard setup in §2.
2. Create the API token, as §1a sets out.
3. Prepare the checkout and the shell, as §3a sets out.
4. Create the account resources and the zone rules, as §3b sets out.
5. Set each provided secret, as §3c sets out.
6. Install the push hook, clear the commit and push `main`, as §3d sets out.
7. In the checkout from §3a, create the `production` branch one commit behind `main`, so that the push in step 9 moves it and starts a build.
   The hook would refuse that older commit, but this checkout has no hook, and nothing deploys while no build is connected:

   ```sh
   git fetch origin
   git push origin origin/main~1:refs/heads/production
   ```

   Install the hook in this checkout too, with the command in §3d, so that a later push from it cannot deploy an untested commit.

   Then connect the repository. In Workers & Pages, open the `auth-forge` Worker that step 4 drafted, select Settings > Builds > Connect,
   and enter the settings in §1. If the repository is not listed, an owner of the `y-core` organization
   installs the Cloudflare Workers & Pages GitHub App on it.
8. Preview the deployment. If the plan closes with `--commit would stop at step`, or the command exits `1`, fix that step and run it again
   before you go on:

   ```sh
   bun run build:assets
   bunx forge cf apply
   ```

9. In the workspace's checkout, deploy the latest commit with `git push origin main:production`. Watch the build under the Worker's
   Deployments tab, View build history, until it succeeds.
10. Check the deployment, as §4 sets out, and claim the first administrator there.
11. Schedule the backup, as §6a sets out, before anyone else signs up.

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

**Create the database and the backup bucket in the dashboard before the sync, because neither can be moved later.** A sync that creates one leaves
its location to Cloudflare. R2 also keeps the first location of a bucket name, even after you delete the bucket.

| Page | Name | Location |
| --- | --- | --- |
| D1 | `AUTH_FORGE_DB` | Western Europe |
| R2 | `auth-forge-backups` | Western Europe |

Each choice is a hint ([D1 data location](https://developers.cloudflare.com/d1/configuration/data-location/),
[R2 data location](https://developers.cloudflare.com/r2/reference/data-location/)), so check where each one is:

```sh
API="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID"
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$API/d1/database/AUTH_FORGE_DB?fields=name,running_in_region"
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$API/r2/buckets/auth-forge-backups"
```

`running_in_region` and `location` shall both name `WEUR`. If the database is elsewhere, delete it while it is empty and create it again. If the
bucket is elsewhere, create one under a new name and set that name as each `bucket_name` in `wrangler.jsonc`.

**The database is in Western Europe because D1 has no African location**, and `placement.region` in `wrangler.jsonc` follows it. Placement moves
page requests only: `AuthBackChannel` calls and the scheduled purge do not run in the placed region
([Placement](https://developers.cloudflare.com/workers/configuration/placement/)).

If the preview below reads `create on --commit` for either one, stop, because the sync did not find it.

```sh
bunx forge cf sync                  # preview: AUTH_FORGE_DB reads `drift`, and auth-forge-backups `in sync`
bunx forge cf sync --commit         # creates the key slots, and writes the database id
bunx forge cf sync zone             # preview: every rule made by hand reads `kept`
bunx forge cf sync zone --commit
```

Copy `wrangler.jsonc` from this checkout into the one that the agent workspace shares with the host. In the workspace, run
`bun run verify:commit`, then commit the file on `main`. Do not push it before §3d.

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

### 3d. Push hook and `verify:push`

**Push from the checkout that the agent workspace shares with the host, and install the hook there first.** `verify:push` records its pass in the
`.git` of the checkout it ran in, so the checkout in §3a holds no record. Forge's gate README, "Clearing a commit for a push", says what the hook
refuses.

1. In the workspace, run `bun install --frozen-lockfile`, so that `node_modules` holds the hook of the installed forge.
2. On the host, in the same checkout, install the hook. Forge's gate README, "Installing the hook on the host", says what to read first, what to do
   if git is too old, and when to install it again:

   ```sh
   sh node_modules/@y-core/forge/src/tooling/gate/hooks/install.sh
   ```

3. In the workspace, with the commit from §3b checked out and nothing uncommitted, run `bun run verify:push`, or ask an agent to run it for this
   deployment. A pass prints `<commit> may be pushed`.
4. On the host, in the same checkout, run `git push origin main`, which deploys nothing.

## 4. Checks after a first deployment

**Do these in order.** The certificate can take some minutes after the build succeeds.

| Check | Expected |
| --- | --- |
| Open `https://auth-forge.com/auth/signin` | The page loads with a valid certificate, and the Turnstile widget passes |
| Open `http://auth-forge.com/auth/signin` | It redirects to `https` |
| Run `curl -sI https://auth-forge.com/auth/signin` | The `cf-placement` header names a Western European airport code, such as `remote-FRA` |
| Open the Worker's `workers.dev` address | Nothing answers |
| Request `https://auth-forge.com/api/health/deep` with the `x-health-secret` header | `200`, and every check healthy |
| Sign up at `/auth/signup` with an address that can receive mail (§2b) | The code arrives, and the message's headers show SPF, DKIM and DMARC passing |
| Enroll the authenticator app and a passkey, then sign in with each | Both sign in |
| Claim the first administrator with that account ([`AUTH_HOST.md`](./AUTH_HOST.md#4-first-administrator-through-the-approval-code) §4). Make the code with `openssl rand -hex 32`, since one under 32 characters is refused | `/admin` opens, and the code is deleted |
| Read the Worker's logs after the next full hour | The scheduled run succeeded |

## 5. Deploying a commit to production

**To deploy, move the `production` branch forward to a commit on `main`, the latest or one you name.** No version or tag is
needed, and nobody commits to `production` itself.

First clear the commit: in the workspace, with it checked out and nothing uncommitted, run `bun run verify:push`, or ask an agent to run it for
the deploy. Forge's `cf` README, "Going live", says when an earlier commit needs its own pass. Then push on the host, from the workspace's checkout
(§3d), each branch on its own and `main` first:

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

**If the GitHub plan allows a branch ruleset on this repository, restrict who can push to `main` and `production`**, and block force
pushes and deletion. The hook alone does not stop every push (`CLOUDFLARE_TOOLING.md` §2).

## 6. Backups of the production database

### 6a. Daily scheduled backup

**A schedule outside the Worker shall run this command once a day**, as a CI schedule or a cron job on the host. The Worker's own cron trigger never
does it (`DATABASE_BACKUPS.md` §3):

```sh
bunx forge db backup --target remote --keep 30 --yes
```

1. Give the schedule an API token of its own, with Account → D1 → Edit and Account → Workers R2 Storage → Edit on this account alone. Export it as
   `CLOUDFLARE_API_TOKEN`, with `CLOUDFLARE_ACCOUNT_ID`.
2. Run one backup at a time, because a prune can delete a dump that a slower run is still writing (`DATABASE_BACKUPS.md` §3b).
3. Have the schedule report a non-zero exit. After a failure, run the command again.
4. After the first run, check that `bunx forge db backup list --target remote` shows a complete dump.

**`--keep 30` keeps the 30 newest complete dumps in `auth-forge-backups`**, about 30 days while only this schedule runs. A dump holds every
account's address and session hash, so the bucket stays private, and a longer retention is a decision to record here.

### 6b. Restoring the production database

**Close the app first, as §7 sets out, so that nothing is written while the database moves.** Run every command on the host.

**Then pause the deletion cron of every relying app, before any command below.** An account created after the restore point is gone from this host,
so an app that pulls deletions could remove that person's rows (`DATABASE_BACKUPS.md` §4).

| Case | Command |
| --- | --- |
| The point is within D1 Time Travel's window | `bunx forge db bookmark restore --target remote --bookmark <bookmark>`. The bookmark is in the dump's name, and in the `undo:` line that the migration printed |
| The point is older, or the dump needs checking first | Create an empty database under a new name, and check its region, as §3b sets out. Then run `bunx forge db restore --from <key> --target remote --into standby:<id>`, and `bunx forge db promote --target remote --restored <id>` |

**The first rewrites the live database in place, and prints its undo.** The second leaves it untouched: promotion points the binding in
`wrangler.jsonc` at the restored one, so commit the file and deploy it (§5). Without `--into`, the restore creates a database with no location hint.
`DATABASE_BACKUPS.md` §4 owns the order and the checks.

## 7. Upgrading behind maintenance mode

**Close the app before an upgrade whose migration the running version cannot work with.** Relying apps close with it
([`AUTH_HOST.md`](./AUTH_HOST.md#10-maintenance-closes-the-back-channel-too) §10), so tell their owners first. On the host:

1. Close the app. `--until` only tells visitors when to retry, and the app stays closed past it:

   ```sh
   bunx forge cf maintenance on --remote --until 2027-01-31T18:00:00Z
   curl -I https://auth-forge.com/auth/signin
   ```

2. Go on only when the `curl` line answers `503`. Then wait a minute, because work that started before the switch still runs to its end.
3. Take a backup with `bunx forge db backup --target remote`.
4. Deploy as §5 sets out. The push only starts the build, so watch it under the Worker's Deployments tab until it succeeds. **If the build fails,
   leave the app closed**, because the migration may already have run.
5. Check that `bunx forge cf secret status --remote` prints `ready`.
6. Reopen with `bunx forge cf maintenance off --remote`. Then sign in once, and request the deep health check (§4), which was closed until now.

**The switch works only on a deployed version that has this wiring**, and `on` cannot tell. The `curl` line is the check. Forge's `app` README,
"Upgrading behind the maintenance page", holds the full runbook.
