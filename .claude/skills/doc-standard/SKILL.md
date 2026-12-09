---
name: doc-standard
description: >
  Use when writing, rewriting or reviewing technical development docs, specs, requirements, READMEs, runbooks, agent definitions, skills or
  AGENTS.md files read by both humans and agents.
---

# Doc standard (DOC v2)

Write documents that humans and agents read the same way: one meaning per sentence, verifiable rules, minimal text.

## Reference hierarchy

When two sources disagree, the one higher in this list wins:

1. The project's house rules.
2. The [Google developer documentation style guide](https://developers.google.com/style).
3. [Merriam-Webster](https://www.merriam-webster.com) for spelling, and the
   [Microsoft Writing Style Guide](https://learn.microsoft.com/style-guide/welcome/) for technical style.

The DOC rules below are house deltas on that base: they add to it or tighten it, and they do not repeat it. Depart from a source only where the
departure improves the document, and then depart the same way everywhere.

The deltas adapt four methods:

- Diátaxis: one document type per file.
- NASA Systems Engineering Handbook, Appendix C: shall/will/should, requirement checklists.
- EARS (Easy Approach to Requirements Syntax): sentence templates for behavior.
- ASD-STE100 Simplified Technical English: sentence and word rules.

## Modes

- **Write**: Produce a new document that complies with all rules.
- **Review**: Check an existing document. Output a correction log (see Review output). Fix the text only if the user asks.
- **Rewrite**: Fix the document, then append the correction log.

If the user does not name a mode, use Write for new content and Rewrite for supplied text.

## Classify the document (DOC-TYPE)

Before writing, choose exactly one type. If the content needs two types, split it into two files and link them.

| Type | Reader need | Contains | Excludes |
| --- | --- | --- | --- |
| Tutorial | Learn by doing | A guided path to one working result | Options, theory, edge cases |
| How-to | Do a task | Prerequisites, numbered steps, expected result | Concept explanations |
| Reference | Look up facts | Tables, parameters, rules with IDs, defaults | Instructions, opinions |
| Explanation | Understand why | Context, decisions, trade-offs, alternatives | Steps |

Specs, requirements, agent context files, agent definitions and skills are Reference. A README is How-to.

## Apply the rules

### Structure

- **DOC-001** Put the conclusion, purpose or action first. Add detail after it.
- **DOC-002** Start every file with a 1-2 sentence purpose statement and the intended reader.
- **DOC-003** Write each heading as a label a reader can scan. Where the house rules set a heading length, follow it.
- **DOC-004** Keep one topic per section and one topic per paragraph. Use no more than 6 sentences in a paragraph.
- **DOC-005** Use a table for data that has more than one attribute. Use a numbered list for ordered steps.
- **DOC-006** Write every heading in sentence case: capitalize the first word, proper nouns and acronyms only, and keep code in its typed case. Make
  each heading unique in its file, and complete: read alone, it says what is beneath it.
- **DOC-007** Give each file one H1, its title. Every other heading is `##` or deeper.
- **DOC-008** Lead each paragraph and each list item with its concept. A reader who reads only the first words of each knows what each is about.
- **DOC-009** Cover a concept completely in one place. If a section covers only part of it, say so at the start and link to the rest.

### Normative language

- **DOC-010** Use `shall`, `shall not`, `will`, `should` and `may` with one meaning each. Where the house rules define them, cite that definition
  and do not define them again. Where the house rules define none, define them once at the top of the spec:
  - `shall` = mandatory requirement
  - `shall not` = prohibition
  - `will` = statement of fact or intent, not a requirement
  - `should` = goal or recommendation: a default that a stated reason may override
  - `may` = permitted option
- **DOC-011** Do not use `must`, `need to`, `has to` or `is required` in requirements. Use `shall`.
- **DOC-012** Give each requirement a stable ID (for example `AUTH-004`). Never reuse a retired ID.
- **DOC-013** Write one requirement per sentence. Split sentences that join requirements with "and" or "or".
- **DOC-014** State WHAT is needed, not HOW to build it, unless the design is itself the constraint.
- **DOC-015** Make each requirement verifiable. Name the measure, threshold or observable result. Replace "fast", "user-friendly", "robust" and "as
  appropriate" with numbers or conditions.

### Behavior (EARS templates)

- **DOC-020** Write behavioral requirements with one of these patterns:

| Pattern | Template |
| --- | --- |
| Ubiquitous | The `<system>` shall `<response>`. |
| Event-driven | When `<trigger>`, the `<system>` shall `<response>`. |
| State-driven | While `<state>`, the `<system>` shall `<response>`. |
| Unwanted behavior | If `<unwanted condition>`, then the `<system>` shall `<response>`. |
| Optional feature | Where `<feature is included>`, the `<system>` shall `<response>`. |

- **DOC-021** Combine keywords in this order only: Where, While, When/If, then the system shall.
- **DOC-022** Name the system the same way in every requirement.

### Sentences (from STE)

- **DOC-030** Aim for no more than 20 words in a procedural sentence and 25 in a descriptive sentence. This is a review target, not a limit: keep a
  longer sentence when splitting it would lose a condition or an exception.
- **DOC-031** Write one instruction per sentence. Use the imperative: "Run the tests."
- **DOC-032** Put the condition before the command: "If the build fails, delete `dist/`."
- **DOC-033** Use active voice and simple tenses (present, simple past, simple future).
- **DOC-034** Keep articles (a, an, the) and "that". Do not write telegraphic text.
- **DOC-035** Do not stack more than 3 nouns in a row. Rewrite "database connection pool timeout setting" as "the timeout setting for the database
  connection pool".
- **DOC-036** Start each warning with the hazard or condition, then the command, then the consequence: "If you run this on production, data is
  deleted. Run it on staging only."
- **DOC-037** In how-to text and READMEs, address the reader as "you". In a ruling, keep `shall` with a named actor: do not turn a requirement
  into "you should".

### Words

- **DOC-040** Use one term per concept across the whole document set. Do not use synonyms for variety.
- **DOC-041** Define each project term once, in a glossary or at first use. Link to the definition later.
- **DOC-042** Keep domain terms (idempotent, webhook, mutex). Do not simplify precise technical words.
- **DOC-043** Delete filler and claims of importance: "crucial", "robust", "seamless", "powerful", "simply", "just", "note that", "it is important
  to".
- **DOC-044** Do not hedge facts. Use "would", "might" or "could" only for real uncertainty, and say what is uncertain.
- **DOC-045** Write commands, paths, flags, identifiers and values in code format, exactly as they are typed.
- **DOC-046** Write for a global audience. Do not use idioms, culture-bound references or wordplay that a reader with English as a second
  language must decode.
- **DOC-047** Give every image alt text that says what the image shows.

### Minimalism and references

- **DOC-050** Apply the deletion test to every line. If removing it changes nothing a reader or agent does, delete it.
- **DOC-051** Link to sources, files and other docs. Do not copy their content. One fact has one home.
  - An orienting sentence that names a rule and links to its owner is not duplication: it tells the reader where to go. Restating the ruling is
    duplication, because the copy stays behind when the owner changes.
- **DOC-052** In agent context files and definitions (`CLAUDE.md`, `AGENTS.md`, agent definitions and skills), include only what the agent
  cannot discover from the code: build and test commands, non-obvious conventions, boundaries and known gotchas. Do not include repo overviews or
  directory tours.
- **DOC-053** Mark every unverified statement `TBD` or `TBR` (to be resolved) with an owner. Never fill gaps with plausible guesses.
- **DOC-054** Update a document in the same change as the code it describes.
- **DOC-055** Delete a document when its subject is deleted. Do not mark it obsolete and keep it.

### Links, code and examples

- **DOC-060** Make link text name the destination. Never use "here", "this page", "click here" or a bare URL as link text.
- **DOC-061** Fence every code block, and give the fence a language (`text` for plain output).
- **DOC-062** Show the most common case first, then the variants.

## Use the type template

### How-to

```text
# <Verb> <object>
<One sentence: what this achieves and for whom.>

## Prerequisites
- <item>

## Steps
1. <Imperative instruction.>
   Expected result: <observable result>

## Troubleshooting
| Symptom | Cause | Action |
```

### Reference or spec

```text
# <Component> specification
Purpose: <one sentence>. Reader: <role>.

## Requirements
| ID | Requirement | Verification |
| --- | --- | --- |
| <PFX-001> | When <trigger>, the <system> shall <response>. | Test / Inspection / Analysis / Demo |

## Open items
| ID | Question | Owner |
```

### Explanation or decision record

```text
# <Decision or concept>
Decision: <one sentence>.
Context: <the problem and constraints>.
Options considered: <option: trade-off>.
Consequences: <what changes, what it costs>.
```

### README

```text
# `<package>/<subpath>`
<The problem this solves, written to the reader as "you".>
<The import line.>

## Getting started
<The common case, in one block that runs as written. A CLI: the command most readers run first.>

## <Task the reader wants to do>
<How to do it.>

## Gotchas
- If <condition>, <consequence>. <Action>.

## See also
- <The governing sections that rule on this code, and the READMEs beside it.>
```

Name each body section for a task, never for a symbol. Write no table that restates a signature or `--help`. A README on a container with no
import of its own has no import line and no `## Getting started`: its body links each child's README.

### Agent context file (CLAUDE.md)

```text
# CLAUDE.md
## Commands
- Build: `<cmd>`
- Test: `<cmd>`
## Rules
- <AGT-001> The agent shall <rule>.
## Boundaries
- The agent shall not <action> without approval.
## Gotchas
- If <condition>, <action>.
```

### AGENTS.md

`AGENTS.md` points at the agent context file and holds no instructions of its own, so the two never disagree.

```text
# AGENTS.md
This file sends coding agents in this repository to `CLAUDE.md`, which holds their instructions.

Read `CLAUDE.md` first. <The sections of it that bind here too.>
```

### Agent definition

```text
---
name: <agent-name>
description: >
  <One sentence naming the role.> Not for <the nearest work it does not take>.
  Examples of when to invoke: <examples>
---

<The role opening: one paragraph, under no heading, on what the agent is for.>

## <Concern the agent works through>
<Instructions. Cite the governing section; do not restate it.>

## Boundaries
- <What the agent does not do, and what needs approval.>

## Return format
<The shape of the reply. An agent that judges uses "## Verdict format".>
```

The agent definition has no H1, and nothing follows the return format.

### Skill

```text
---
name: <skill-name>
description: >
  Use when <the situation that triggers the skill>. <What it does.>
---

# <Skill name>
<One sentence: what the skill achieves.>

1. <Imperative step.>
2. <Imperative step.>

## <Branch, when the procedure branches>
1. <Imperative step.>
```

Write each branch of the procedure as a `##` heading, never as a bold line.

## Check before delivery

Run this checklist on every requirement and section (adapted from NASA SE Handbook Appendix C):

- [ ] The file has one Diátaxis type and one H1.
- [ ] Each requirement uses `shall`, has an ID and has one verification method.
- [ ] Each requirement is a single thought, unambiguous, verifiable and free of implementation.
- [ ] No requirement conflicts with another one or duplicates it.
- [ ] Every heading is in sentence case, unique and complete.
- [ ] Every sentence is within the word targets, or a longer one keeps a condition or exception that a split would lose.
- [ ] Every term has one meaning across the document set.
- [ ] Every link names its destination, and every code fence names its language.
- [ ] No line fails the deletion test.
- [ ] Commands and paths are tested or marked `TBD`.

If a check fails, fix it before you deliver the document. If it cannot be fixed, list it under Open items.

## Review output

In Review or Rewrite mode, output a correction log:

```text
| # | Location | Rule | Original | Correction |
| --- | --- | --- | --- | --- |
| 1 | §2 line 4 | DOC-015 | "The API shall be fast." | "The API shall respond within 200 ms at p95." |

Summary: <n> corrections. By rule: DOC-030 ×<n>, DOC-040 ×<n> ...
```

Sort corrections by severity: normative errors (DOC-01x, DOC-02x) first, then structure, then sentences and words.

## In a warden repository

These amendments apply where warden governs the repository (it has `docs/`, the canon and a rule register). The canon is the house rules of the
reference hierarchy.

- **Form.** `AGENT_GUIDE.md` is the single home for form, and where it differs from this skill, it wins. Each type template defers to its
  section: a numbered document's opening to §7a, a README to §6c, an agent definition to §11a and a skill to §11b. The type template sets the
  order of the content inside that form.
- **Normative words.** `AGENT_GUIDE.md` §8a is the house definition that DOC-010 and DOC-011 defer to. Cite it; do not define the words in a
  document.
- **Headings.** `AGENT_GUIDE.md` §3 governs heading case, length and uniqueness, which DOC-003 and DOC-006 defer to. A heading that other files
  cite by anchor keeps its words unless every citer changes in the same edit (`AGENT_GUIDE.md` §2c).
- **Purpose and reader.** DOC-002 is met by the form, not by an extra line: the opening blockquote (`AGENT_GUIDE.md` §7a), or a README's problem
  paragraph (`AGENT_GUIDE.md` §6c).
- **Rule IDs.** DOC-012's IDs are the register's rule ids, and they are the only ids. Write no `AGT-` id in `CLAUDE.md`: a rule that needs an id
  goes in the register. An id is permanent and is never reused.
- **Where a rule lives.** A rule's statement lives in the register (`warden/src/rules/canon/<tree>/<DOC>.ts` or `config/rules.config.ts`). The prose
  carries the `<!-- rule:<id> -->` marker, which opens its block, and the rationale after it. Do not restate the statement in the prose.
- **Spelling.** The spelling is US, as Merriam-Webster gives it. `PLAIN_LANGUAGE.md` §11a holds the rule.
- **Section numbers.** Keep section numbers stable. A renumbering updates every `§` citer in the same change (`AGENT_GUIDE.md` §2c).
- **Correction logs.** Write the Review or Rewrite correction log to `tmp/`, never into the repository. Under a review (`warden-review`, which
  cannot write), write no log: each prose finding goes in the `CODE_REVIEW.md` §1b report with its `DOC-` id.
- **Unverified claims.** DOC-053 does not apply to a committed document, which states only the current state (`AGENT_GUIDE.md` §9). An
  unverified claim goes to the log's Open items, never into the document as `TBD` or `TBR`.
- **README length.** A namespace README has no line limit: its length tracks the tasks it teaches (`AGENT_GUIDE.md` §6a, §6c). The size bands
  govern the numbered documents only.

## Do not

- Do not change the technical meaning when you rewrite. If a rewrite could change meaning, flag it instead.
- Do not add sections, background or summaries that the reader did not need.
- Do not apply STE word limits to code blocks, tables of values or quoted error messages.
