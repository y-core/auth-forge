---
name: doc-standard
description: >
  Use when writing, rewriting or reviewing technical development docs, specs, requirements, READMEs, runbooks, agent definitions, skills or
  AGENTS.md files read by both humans and agents.
---

# Doc standard (DOC v3)

Write documents that humans and agents read the same way, and write as little as the facts allow. The canon is the house rule:
`AGENT_GUIDE.md` owns form and where each fact lives, and `PLAIN_LANGUAGE.md` owns the prose. This skill routes to them and gives each rule the
`DOC-` id a finding cites. Where it differs from them, they win. Below them,
[the Google developer documentation style guide](https://developers.google.com/style) decides, then
[Merriam-Webster](https://www.merriam-webster.com) for spelling.

## Modes

- **Write**: produce a new document that complies.
- **Review**: check a document and output the correction log. Fix the text only if the user asks.
- **Rewrite**: fix the document, then write the correction log.

Use Write for new content and Rewrite for supplied text unless the user names a mode. The log goes to `tmp/`, never into the repository. Under
`warden-review`, which writes no log, each finding goes in the `CODE_REVIEW.md` §1b report with its `DOC-` id instead.

## Place the fact before you write it

1. **Search for the fact first**: the register (`warden rules`), the tests, the README, the types and the thrown messages.
2. **If a home holds it, link the home or write nothing.** A second copy is a future contradiction (`AGENT_GUIDE.md` §8).
3. **If no home holds it, put it where `AGENT_GUIDE.md` §8's table sends it.** Only a design decision becomes document prose, as the ruling and
   one reason.
4. **Delete what another home already holds.** A paragraph that a test asserts, a restated rule, a rejected-alternative list and a narrated
   mechanism all go. Log each deleted behavior paragraph with the test that asserts it.
5. **Flag what has no home yet.** Behavior no test asserts goes to `cc-test` as a named test. A `shall` with no register entry is reported as a
   missing entry and detector, never kept as prose.

## The DOC rules

An id is stable, and a retired one is never reused.

- **DOC-001** Lead with the conclusion, purpose or action.
- **DOC-002** Let the form carry the purpose: the `description` (`AGENT_GUIDE.md` §4), or a README's opening (§6c). Add no purpose or reader line.
- **DOC-003** Write a heading that says what is beneath it (`AGENT_GUIDE.md` §3).
- **DOC-004** Keep one topic per section and per paragraph, within `AGENT_GUIDE.md` §6b.
- **DOC-005** Use a table for data with more than one attribute, and a numbered list for ordered steps.
- **DOC-006** Write headings in sentence case, unique in their file (`AGENT_GUIDE.md` §3).
- **DOC-007** Give a file one H1. An agent definition has none (`AGENT_GUIDE.md` §11a).
- **DOC-008** Lead each paragraph and list item with its concept.
- **DOC-009** Cover a concept in one place, and link it from everywhere else.
- **DOC-010** Use the normative words with `AGENT_GUIDE.md` §8a's meanings, and never define them in a document.
- **DOC-011** Write no `must`, `need to`, `has to` or `is required` (`AGENT_GUIDE.md` §8a).
- **DOC-012** A rule's id is its register id, permanent and never reused. Write no other id, such as `AGT-`.
- **DOC-013** Write one requirement per sentence.
- **DOC-014** State what is needed, not how to build it, unless the design is the constraint.
- **DOC-015** Make each requirement verifiable, and name the detector or test that verifies it.
- **DOC-016** Govern by enforcement: a new rule ships as a register entry with a detector, and a behavior as a test (`AGENT_GUIDE.md` §8).
- **DOC-020** Write a behavioral requirement as an EARS pattern: `When <trigger>, the <system> shall <response>`, or While, If…then, Where.
- **DOC-030** Keep sentences within `AGENT_GUIDE.md` §6b. Aim for 20 words in a procedure and 25 in a description.
- **DOC-031** Write one instruction per sentence, in the imperative.
- **DOC-032** Put the condition before the command.
- **DOC-033** Use active voice, a named actor and simple tenses.
- **DOC-034** Keep articles and "that"; write no telegraphic text.
- **DOC-035** Stack no more than 3 nouns in a row.
- **DOC-036** Write a warning as hazard, then command, then consequence.
- **DOC-037** Address the reader as "you" in how-to text and READMEs. A ruling keeps `shall` with a named actor.
- **DOC-040** Use one term per concept across the document set.
- **DOC-041** Define a project term once, and link to it after.
- **DOC-042** Keep the precise domain term.
- **DOC-043** Delete filler and claims of importance.
- **DOC-044** Do not hedge a fact. Hedge only real uncertainty, and say what is uncertain.
- **DOC-045** Write commands, paths, flags, identifiers and values in code format.
- **DOC-046** Write no idiom, culture-bound reference or wordplay.
- **DOC-047** Give every image alt text that says what it shows.
- **DOC-050** Delete a line whose removal changes nothing a reader or agent does.
- **DOC-051** Give a fact one home (`AGENT_GUIDE.md` §8). A sentence that links a rule's owner orients; one that restates the ruling duplicates.
- **DOC-052** Put in an agent context file or definition only what the agent cannot discover (`AGENT_GUIDE.md` §10, §11).
- **DOC-053** State only verified present fact (`AGENT_GUIDE.md` §9). An unverified claim goes to the log's open items, never into the text.
- **DOC-054** Update a fact's one home in the same change as the code it describes.
- **DOC-055** Delete a document when its subject is deleted.
- **DOC-060** Make link text name the destination.
- **DOC-061** Fence every code block with a language, `text` for plain output.
- **DOC-062** Show the most common case first.

## Shapes

`AGENT_GUIDE.md` sets every shape: §4 and §7 open a numbered document, §6c shapes a README, §10 the agent context file, §11a an agent and
§11b a skill. `AGENTS.md` points at `CLAUDE.md` and holds no instruction of its own. A changelog entry is one `[Unreleased]` bullet (§8).

## Correction log

```text
| # | Location | Rule | Original | Correction |
| --- | --- | --- | --- | --- |
| 1 | §2 line 4 | DOC-051 | "<the restated ruling>" | deleted; held by rule `<id>` |

Behavior paragraphs deleted:
- <doc> §<n> — asserted by <test file> › <test name>

Open items:
- <unverified claim, or behavior awaiting a test>
```

Sort normative findings (DOC-01x, DOC-02x) first, then placement (DOC-05x), then structure, sentences and words.

## Do not

- Do not change the technical meaning when you rewrite. If a rewrite could change meaning, flag it instead.
- Do not add sections, background or summaries that the reader did not need.
- Do not apply sentence limits to code blocks, tables of values or quoted error messages.
