---
name: handoff
description: >
  Use when finished work moves to `review`. Confirms the task check, moves each task to review with its scope, dispatches the `cc-reviewer`
  agent in the background with the brief alone, and on a clean verdict runs the full gate through `cc-tester` and asks the user to approve the
  commit. Takes task ids, an epic or a wave, and defaults to the tasks this session just finished.
argument-hint: "[task-ids|epic|wave]"
---

# Handoff

Hand each finished task to review as a stated scope, and take what passes to the user's commit approval, in `/src/auth-forge` on `main`
(`AGENT_WORKFLOW.md` §5a, §5b).

You own the work; the reviewer is **`cc-reviewer`**, which starts with nothing but the ledger. **The ledger is the payload and the brief is only
a doorbell.** Prose in the brief is a second copy that can disagree with the record, and it anchors a reader whose value is that it has no opinion
yet.

1. **Settle the set.** Take the ids you were given. If you were given none, take the tasks this session just finished. An epic or a wave names
   a set; it never widens one. One handoff is in the checkout at a time (`AGENT_WORKFLOW.md` §4b).
2. **Run the task check.** `bun run verify:unit` is green on the tree as it stands. If it is red, fix the cause and run it again: a red check is
   not a handoff.
3. **State the scope** (`AGENT_WORKFLOW.md` §5a). It is `uncommitted` for work not yet committed, the usual case, or `HEAD~<n>..HEAD`, on a clean
   checkout (`git status --short` prints nothing), for commits already on `main` that no review has read, such as a release commit
   (`HEAD~1..HEAD`).
4. **Move each task to `review`** with a resolution that starts `scope: <scope>; check: verify:unit green;` and then says what was done. For a
   task already in `review`, write the new prefix with `edit_task`.
5. **Dispatch** one background `Agent`, `subagent_type: cc-reviewer`, whose prompt is the brief and nothing else: no summary, no hint where to
   look, no expected verdict. The brief has one `scope:` line per task.

   ```text
   handoff: <n> task(s) in review
   ids: <task-id>, <task-id>, ...
   scope: <task-id> <uncommitted | HEAD~<n>..HEAD>
   ```

6. **Tell the user the review is running, then stop.** The notification is the verdict.

## While the review runs

- **Do not review in this thread**, and do not review by an agent that wrote the work (`AGENT_WORKFLOW.md` §5a).
- **Do not change the tree.** The reviewer reads the checkout as it stands.
- **Do not re-word or overturn the verdict.** It is the reviewer's. Moving a task on after it is yours.

## On a filed finding

1. Treat the task as reopened, with every task of a set that shares its `uncommitted` scope.
2. Fix the finding inside the task's scope, never as a task of its own (`AGENT_WORKFLOW.md` §5b).
3. Hand off the task, its set and its bugs together as a new review, from step 1.

## On a clean verdict on a release commit

1. Move the task to `done`. The release command already gated and committed it, and the user's request was its approval
   (`AGENT_WORKFLOW.md` §4b).
2. Tell the user the version and the tag, and stop.

## On any other clean verdict

1. Dispatch `cc-tester` to run the full gate, `bun run verify`, on the checkout (`AGENT_WORKFLOW.md` §5b).
2. If the gate is red, move the task back to `doing`. Fix the cause and hand the task off again from step 1; `cc-tester` runs again only on
   that handoff's clean verdict (`AGENT_WORKFLOW.md` §4).
3. If the scope is `HEAD~<n>..HEAD`, there is nothing to commit. Run `bun run verify:unit --reuse`, and move the task to `done` only when it
   prints `reused the passing runtime run of tree <hash>` for the `tree <hash>` the reviewer recorded.
4. Otherwise, ask the user to approve the commit, naming the task, the files it changes and the subject, which is the task's summary. One
   handoff is one commit (`AGENT_WORKFLOW.md` §4b).

## On the user's approval

1. Run `bun run verify:unit --reuse`. Commit only when it prints `reused the passing runtime run of tree <hash>` for the `tree <hash>` the
   reviewer recorded. If it prints anything else, send the gate to `cc-tester` again (`AGENT_WORKFLOW.md` §5b).
2. Commit with exactly the approved subject.
3. Move the task to `done`, unless it is a reopened release task, which waits for the release re-run (`AGENT_WORKFLOW.md` §4b).
4. Do not push. The user pushes from the host.

## On a declined approval

1. Move the task back to `doing` (`AGENT_WORKFLOW.md` §4b).
