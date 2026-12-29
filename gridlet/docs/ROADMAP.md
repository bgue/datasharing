# Gridlet: roadmap

**Draft 2.** Order and gates, without dates. Each milestone ends in something people can use, and can be the last one if priorities change.

## 1. Sequence

```mermaid
flowchart LR
  R[Design review<br/>rounds 1 to 4] --> M1[M1 Thin slice]
  M0[M0 Risk spikes] --> R
  M1 --> M2[M2 Everyday sheet]
  M1 --> M3[M3 Embedding]
  M1 --> M4[M4 Scripts]
  M2 --> M5[M5 Forms and services]
  M3 --> M5
  M4 --> M5
  M5 --> V1((Version 1))
  M2 --> M6[M6 Excel pack]
  M6 --> M7[M7 Sheets and ODS packs]
  V1 --> L[Later: charts, collaboration]
```

M2, M3 and M4 can run side by side once M1 has fixed the contracts between them. M5 joins them, because a form needs the sheet, the host's services and scripts. M6 needs M2's store and styles, but not version 1.

## 2. Design review

| Round | Looks at | Reviewers | Finished when |
|---|---|---|---|
| **1. Experience** | SPEC 1 to 3. [Live mock-up](mockup.html) with eight tasks | Product, UX, accessibility, 5 non-technical adults and 5 children (with guardian consent) | D2 and D3 confirmed by watching people use them |
| **2. Architecture** | SPEC 4 to 10, with M0 results | Engineering, security, one team that would embed it | Q2, Q5 and Q8 answered; D4 to D13 confirmed |
| **3. Language and compatibility** | LANGUAGE, SPEC 9. People read and write scripts on paper | UX, compiler engineer, heavy Excel user | D1 and Q6 settled; grammar has no known gaps; 100 example programs agreed |
| **4. Buildability** | Contracts and M1 packets | Lead engineer, two cheap agents | Each agent does a sample packet with no questions that the spec should have answered |

Each round produces a changed spec and a short record of what was decided and why. A round repeats if it overturns a decision that other sections depend on.

**The eight tasks for round 1**, built into the mock-up: add up pocket money; name a column and fill it with a formula; fix a mistake after a problem message; sort a list; change what a script does; submit a form while offline; add a question to a dialog; make a function and use it in a cell.

## 3. Milestones

### M0. Risk spikes (alongside rounds 1 and 2)

Throwaway code that answers questions.

| Spike | Question | If the answer is bad |
|---|---|---|
| Compile cost: **Chromium done** | Can we compile on every edit? Yes there (SPEC 5.1). Repeat on Firefox, Safari and a phone | Batch edits, or reconsider D6 |
| Host policy: **Chromium done** | Where is Wasm blocked? (SPEC 5.2). Repeat on Firefox and Safari | Iframe becomes the default mode |
| CSS to canvas: **Chromium done** | Does host CSS reach the grid? Yes there (SPEC 7.3). Repeat on Firefox and Safari | Variables only, without `::part` |
| Worker round trip | Key press to pixels within 16 ms through a worker? | Put a small core on the main thread |
| Canvas and screen readers | Does the parallel DOM grid work with NVDA, VoiceOver and TalkBack? | DOM cells, with lower scrolling targets |
| Device storage | Does the outbox survive restarts, private windows and iframes in each browser? | The host holds the outbox |
| Pausing scripts | State machine or JS Promise Integration? | Run scripts in their own worker |

**Gate:** every spike has a written answer.

### M1. Thin slice

Type numbers, write `= a1 + a2`, see the answer, inside a host page. Plain, but through every real layer: shell, worker, operations, store, parser, IR, Wasm, view.

**Gate:** contracts C1 to C5 in section 4 frozen at version 1. The key-to-pixels test runs automatically and passes on the laptop.

### M2. Everyday sheet

Selection, editing, undo, copy and paste, fill, sort, styles, headings, column rules, total row, starter functions and everyday Excel functions, named styles and the style panel, **Do…**, CSV, saving, touch, accessibility.

**Gate:** 8 of 10 first-time users finish the first four round 1 tasks unaided. 8 of 10 regular Excel users do ten everyday habits (mix text and formulas, fill down, `$`, `SUM`, `IF` and so on) without asking for help. All laptop budgets pass. Accessibility audit has no serious findings.

### M3. Embedding

Public API, web component, iframe, headless mode, host functions and actions, CSS parts and variables in all modes, style locking, feature switches, documentation with runnable examples.

**Gate:** a developer who hasn't seen it embeds it in an existing app from the documentation alone, and matches it to the app's look using only CSS. Same API tests pass in all three modes. Security review passed. Q7 (licence) answered.

### M4. Scripts

Full language including functions, lists and dialogs; buttons and events; script editor, dialog builder, recorder, step mode, permissions, Stop.

**Gate:** 6 of 10 non-technical users change a recorded script to do something new. All 100 example programs pass. Attempts to escape permissions fail.

### M5. Forms and services

Form view, checks, `call` and `submit`, outbox, live mode, conflict choice, offline standalone app, and a small sample service for tests and documentation.

**Gate:** a test cuts the connection, closes the page and crashes the worker at random through 10,000 submissions; every one arrives and none is recorded twice. 8 of 10 people fill in a form offline and can say whether it was sent. Sign-in details appear in no book, outbox or log.

**Version 1 = M2 + M3 + M4 + M5.** Forms are not the main use for the first customers, so the order stands: the everyday sheet comes first.

### M6. Excel pack

`.xlsx` in and out, formula dialect, dynamic arrays, conversion report.

**Gate:** pass rate published on a fixed set of files we have the right to use. Target: 95% of formula cells match Excel's saved values, and every mismatch is listed. No loss missing from the report.

### M7. Google Sheets and LibreOffice packs

Reuses M6's reports and test method. **Gate:** as M6, for each vendor.

### Later, in no order

Charts, live collaboration, pivot-style summaries, translated keywords, extension directory.

## 4. Building with parallel cheap agents

Cheap agents do well on small tasks with exact inputs and automatic checks, and badly on ambiguity and cross-cutting change. So the expensive thinking goes into contracts and tests, written first by a stronger agent or a person.

**Five contracts, frozen before parallel work starts**

| | Contract | Form |
|---|---|---|
| C1 | Operations and views | TypeScript and Rust types, generated from one schema |
| C2 | Formula IR | Schema, with each step's meaning and problem cases |
| C3 | Memory layout and generated-module interface | Document with byte-level examples |
| C4 | Library function signatures | Data table: name, types, blanks, problems, examples |
| C5 | Test fixtures | JSON cases: input, expected value, expected message |

A sixth, **C6: service messages** (SPEC 8.3), is frozen before M5, with the sample service as its reference.

**A work packet contains:** the goal in two sentences; the files it owns; the contract sections it needs, pasted in; tests that currently fail; what is out of scope. If an agent can't finish without changing a contract or another packet's file, it stops and reports.

**Rules**

1. One packet, one owner, no shared files. Packets that would touch the same file are merged or put in order.
2. Tests are written before the packet by someone else, and the agent may not change them.
3. A packet that fails its tests twice goes to a stronger agent, with both attempts attached.
4. One integrator merges, runs the full tests and budgets, and is the only one who changes contracts.
5. Work that needs taste or whole-system judgement stays with stronger agents: contracts, code generation, recalculation order, visual design, security.

### M1 packets

| | Packet | Owns | Needs | Done when | Agent |
|---|---|---|---|---|---|
| 1.0 | Contracts C1 to C5, repo skeleton, CI | `contracts/` | Rounds 2 to 4 | Two implementers read them the same way | Strong |
| 1.1 | Column store | `core/store/` | C1, C3 | Fixtures pass; 1M cells within the memory limit set in C3 | Cheap |
| 1.2 | Operations and undo | `core/ops/` | C1, 1.1 | Random operations then undo restore the exact book | Cheap |
| 1.3 | Tokenizer and expression parser | `core/patter/` | C2, C5 | Fixtures pass; random input never crashes it | Cheap |
| 1.4 | IR to Wasm | `core/codegen/` | C2, C3 | Output validates; fixtures match expected values | Strong |
| 1.5 | Dependency graph and recalculation | `core/graph/` | C1, C2 | Matches a simple recalculate-everything model on random sheets | Strong |
| 1.6 | Arithmetic and `sum` library | `core/lib/` | C3, C4 | C4 examples pass | Cheap |
| 1.7 | Worker host and journal | `shell/bridge/` | C1 | Killing the worker at random loses no committed change | Cheap |
| 1.8 | Canvas grid, view only | `shell/grid/` | C1 | Reference screenshots match; scroll budget passes on fake views | Cheap |
| 1.9 | Cell editor and the line | `shell/edit/` | C1 | Scripted typing tests pass, including input methods for Japanese | Cheap |
| 1.10 | Integration and budget tests | `tests/e2e/` | All | M1 gate | Strong |

After 1.0, packets 1.1, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8 and 1.9 can start together against fakes; 1.2 follows 1.1 and 1.10 comes last. Packets for M2 onwards are written at the M1 gate, when we know what the contracts got wrong.

M2's function library, M6's file reading and M7's functions split into many small table-driven packets, and are where parallel cheap agents will help most.

## 5. Main risks

| Risk | Early sign | Response |
|---|---|---|
| Simplicity erodes as features arrive | Round 1 tasks take longer in later tests | Repeat the tasks at each gate; new controls need a removal or an extension |
| Two ways to do things makes it feel complicated | New users ask which one to use | Show only the familiar way until names are used |
| Patter reads well but is hard to write | Users can explain scripts but not change them | Strengthen recorder and suggestions before adding syntax |
| Offline entries are lost or doubled | Any failure in the M5 random test | Stop the release; this one is not negotiable |
| Hosts block WebAssembly | Embedding trials stall on policy | Lead with the iframe |
| Excel compatibility expands without end | Pass rate stalls while effort grows | Rank failures by how many files they affect; publish the rate and stop at the target |
| Cheap agents drift apart | Integration failures rise | Pause packets, fix the contract, restart |
