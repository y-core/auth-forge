---
name: release
description: >
  Use when the user asks to cut, make or publish a release; never offer one. Previews the release on a clean `main`, runs the release command,
  which gates, commits and tags the release on `main`, takes the release commit through handoff and review, then hands the push to the user.
  Takes an optional version, which the command otherwise computes.
argument-hint: "[version]"
---

# Release

Cut the release the user asked for, the same way every time, in `/src/auth-forge` on `main` (`AGENT_WORKFLOW.md` §4b).

The release command holds every guard — version, gate, changelog, tag — and this skill only orders them. **A refusal is reported, never worked
around**: no override flag the user did not name, no hand-typed version, no hand-made tag.

1. **Start clean.** `git status --short` prints nothing: every task is committed, or set aside by the user. Otherwise report what is there and
   stop.
2. **Preview.** Run `bun run release --dry`. Add `<version>` only if the user named one, and on every later run too. Read the version and the bump
   that chose it. On a refusal or an unexpected version, report it and stop.
3. **Release.** File a chore `Release <version>` under no epic and move it to `doing`. Run `mktemp -t release.XXXXXX`, and read the path it
   prints. In a separate call, run `bun run release > <that path> 2>&1`, with the path written out. On a red gate or a refusal, the release stops
   with the task in `doing`: read the log, and file a defect the gate found as its own bug.
4. **Review it.** Hand the task off with the `handoff` skill and the scope `HEAD~1..HEAD`. Its resolution also names the release gate that
   passed. A clean verdict closes the task with no further gate or commit (`AGENT_WORKFLOW.md` §4b).
5. **Tell the user** the version, the release commit and the tag. Publishing is theirs, from the host, `main` first because the tag must name a
   commit on it: `git push origin main`, then `git push origin refs/tags/v<version>`. Do not run it or offer an alternative. In an application,
   add that this publishes the release and does not deploy it: the app deploys only from its `production` branch (forge's
   `docs/CLOUDFLARE_TOOLING.md` §2).

## On a review finding

1. Ask the user to delete the unpushed tag: `git tag -d v<version>`.
2. Fix the finding under the reopened release task through the `handoff` skill, like any change.
3. Run `bun run release` again, with the same `<version>` if the user named one (`AGENT_WORKFLOW.md` §4b says what the re-run does).
4. If the re-run makes a release commit, hand it off as `HEAD~1..HEAD` under the same task. If it makes no commit, move the task to `done`.
5. Continue at step 5.
