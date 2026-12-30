---
name: handoff
description: >
  Use when finished work moves to `review`. Runs the pre-handoff checklist and a `cc-prereview` pass, confirms the task check, moves each task to
  review with its scope, dispatches the `cc-reviewer` agent in the background with the brief alone, takes nits and findings back through a delta
  review, and once every task of the set is reviewed on one tree runs the full gate through `cc-tester` and asks the user to approve the commit.
  Takes task ids, an epic or a wave, and defaults to the tasks this session just finished.
argument-hint: "[task-ids|epic|wave]"
---

# Handoff

Hand each finished task to review as a stated scope, and take what passes to the user's commit approval, in `/src/auth-forge` on `main`
(`AGENT_WORKFLOW.md` §5a, §5b).

You own the work; the reviewer is **`cc-reviewer`**, which starts with nothing but the ledger. **The ledger is the payload and the brief is only
a doorbell.** Prose in the brief is a second copy that can disagree with the record, and it anchors a reader whose value is that it has no opinion
yet.

1. **Settle the set.** Take the ids you were given. If you were given none, take the tasks this session just finished. An epic or a wave names
   a set; it never widens one. One handoff of one wave is in the checkout at a time (`AGENT_WORKFLOW.md` §4b).
2. **Run the pre-handoff checklist.** Each finding it prevents is a review round saved:
   1. The `static` tier is green, so the changelog and doc-symbol steps pass where the repository runs them.
   2. Each behavior a TSDoc or README sentence in the change claims has a test that asserts it.
   3. A removed or renamed name is searched for everywhere: code, tests, docs, the changelog and the agent and skill sources.
   4. A deliberate exception to a rule is recorded where the repository records exceptions.
   5. Each `warden check --diff HEAD` hit is triaged against its triage line.
   6. Each behavior the change adds or alters has its red proof (`CODE_RULES.md` §4c), and the task's resolution carries it: the test name, what was
      absent and the failure line. For several, give the test files, the number of tests seen to fail and one failure line.
   7. On a re-handoff, each fixed finding's class has been searched for across the scope, and every instance fixed.
3. **On a set's first handoff, dispatch `cc-prereview`** with the brief `pre-review: <scope>` alone, wait for its notification, and fix what it
   returns that holds up. Its findings are advice and never a verdict (`AGENT_WORKFLOW.md` §5a); a re-handoff skips it.
4. **Run the task check.** `bun run verify:review` is green on the tree as it stands. If it is red, fix the cause and run it again: a red check is
   not a handoff.
5. **State the scope** (`AGENT_WORKFLOW.md` §5a). It is `uncommitted` for work not yet committed, the usual case, or `HEAD~<n>..HEAD`, on a clean
   checkout (`git status --short` prints nothing), for commits already on `main` that no review has read, such as a release commit (`HEAD~1..HEAD`).
   After the first round the brief's scope line is `uncommitted since <hash>`, `<hash>` the `tree:` the reviewer's last verdict block named, copied
   unchanged. **Hold that hash in this session and never write it to the ledger** (`AGENT_WORKFLOW.md` §5a).
6. **Move each task to `review`** with a resolution that holds `scope: <scope>; check: verify:review green;`, the scope `uncommitted` or
   `HEAD~<n>..HEAD`, and then says what was done, red proof included. For a task already in `review`, write it with `edit_task`, and keep the
   reviewer's verdict line, `<verdict> <scope>;`, first.
7. **Dispatch** one background `Agent`, `subagent_type: cc-reviewer`, whose prompt is the brief and nothing else: no summary, no hint where to
   look, no expected verdict. The brief has one `scope:` line per task.

   ```text
   handoff: <n> task(s) in review
   ids: <task-id>, <task-id>, ...
   scope: <task-id> <uncommitted | uncommitted since <hash> | HEAD~<n>..HEAD>
   ```

8. **Tell the user the review is running, then stop.** The notification is the verdict.

## While the review runs

- **Do not review in this thread**, and do not review by an agent that wrote the work (`AGENT_WORKFLOW.md` §5a).
- **Do not change the tree.** The reviewer reads the checkout as it stands.
- **Do not re-word or overturn the verdict.** It is the reviewer's. Moving a task on after it is yours.

## On a filed finding

1. Treat as reopened only the tasks the reviewer reopened. The others of the set stay in `review`, recorded `examined`.
2. **From the third round, stop patching when the `note:` line names a repeated class.** Count the rounds, and the earlier bug it names, from the
   current plan's first handoff. Return the task to `cc-plan` to reconsider the approach, and tell the user the class and the bugs that share it
   (`AGENT_WORKFLOW.md` §5a).
3. Otherwise, fix the finding inside its task's scope, never as a task of its own, and fix any nit the verdict also filed (`AGENT_WORKFLOW.md` §5b).
4. Hand off the whole set and its bugs together, with the scope `uncommitted since <hash>`, from step 1.

## On a nit verdict

A verdict whose `nits:` line lists bugs and whose `filed:` line lists none.

1. Every task stays in `review`, recorded `reviewed-with-nits`. A nit still lands only fixed (`AGENT_WORKFLOW.md` §5a).
2. Fix each nit inside its task's scope.
3. Hand off the set and its nit bugs together, with the scope `uncommitted since <hash>`, from step 1.

## On a clean verdict on a release commit

1. Move the task to `done`. The release command already gated and committed it, and the user's request was its approval
   (`AGENT_WORKFLOW.md` §4b).
2. Tell the user the version and the tag, and stop.

## On any other clean verdict

A clean verdict leaves every task of the set recorded `reviewed`, and its block names the tree it read.

1. Dispatch `cc-tester` to run the full gate, `bun run verify:commit`, on the checkout (`AGENT_WORKFLOW.md` §5b). Its report names the tree it
   gated, which must be the `tree:` the verdict block named.
2. If the gate is red, move the task back to `doing`. Fix the cause and hand the task off again from step 1; `cc-tester` runs again only on
   that handoff's clean verdict (`AGENT_WORKFLOW.md` §4).
3. If the scope is `HEAD~<n>..HEAD`, there is nothing to commit. Run `bun run verify:commit`, and move the task to `done` only when it is green
   and its verdict line ends `— tree <hash>` with the `tree:` the reviewer's verdict block named.
4. Otherwise, ask the user to approve the commit, naming the task, the files it changes and the subject, which is the task's summary. One
   handoff is one commit (`AGENT_WORKFLOW.md` §4b).

## On the user's approval

1. Run `bun run verify:commit`, which repeats no step that passed on these bytes. Commit only when it is green, its verdict line ends
   `— tree <hash>` with the `tree:` the reviewer's last verdict block named, and every task of the set is recorded `reviewed`. If it is red, move
   the task back to `doing`; if it names another tree, hand the set off again (`AGENT_WORKFLOW.md` §5b).
2. Commit with exactly the approved subject.
3. Move the task to `done`, unless it is a reopened release task, which waits for the release re-run (`AGENT_WORKFLOW.md` §4b).
4. Do not push. The user pushes from the host.

## On a declined approval

1. Move the task back to `doing` (`AGENT_WORKFLOW.md` §4b).
