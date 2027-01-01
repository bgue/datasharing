# Gridlet: roadmap

**Draft 4.** Order and gates, without dates. Each milestone ends in something people can use, and can be the last one if priorities change.

## 1. Sequence

```mermaid
flowchart LR
  R[Design review<br/>4 rounds] --> M1[M1 Thin slice]
  M0[M0 Risk spikes] --> R
  M1 --> M2[M2 Everyday sheet]
  M1 --> M3[M3 Embedding]
  M1 --> M4[M4 Scripts]
  M2 --> R1((Release 1))
  M3 --> R1
  M4 --> R1
  R1 --> M5[M5 Open Excel files] --> R2((Release 2))
  R2 --> M6[M6 Forms and offline] --> R3((Release 3))
  R3 --> M6b[M6b Collecting, richer questions, SurveyJS] --> M6c[M6c Optional server]
  R1 --> M7[M7 Excel saving, full pack] --> M8[M8 Sheets and ODS packs]
```

| Release | Someone can | Worth releasing alone because |
|---|---|---|
| **1** | Use a fast, simple sheet, alone or inside an app, and make it do things: buttons, functions, dialogs, `call` to web services | It is a small app-maker a child can use and a developer can embed |
| **2** | Start from an Excel file | People can bring the work they already have |
| **3** | Collect entries through forms, offline too | Adds the outbox once people already rely on the sheet |

**The order now** (agreed 29 December 2026): release 1 is finished before anything new is added. M5 and most of M6 were built early, as add-ons, and wait.

| | To finish release 1 | State |
|---|---|---|
| 1 | Scripts: records and lists; adding, deleting and sorting rows; `go to`, `progress`, `call` | Built |
| 2 | Scripts: `submit`, `check`, `mark`, `undo`; scripts that start by themselves | Built |
| 3 | Scripts: dialogs | Built. **Do… → Add a dialog** puts one together without writing |
| 4 | All tests run by themselves on every change, in Safari's engine too | Built. Safari's engine passes on Linux and on a Mac |
| 5 | A short [guide for developers](../guide/README.md), with one working example and a package to download (`node shell/pack.mjs`, or `gridlet-package` from any run of the tests) | Built |
| 6 | CSV; saving and opening files | Built |
| 7 | A test that it makes no network requests of its own (`shell/test/quiet.test.mjs`) | Built |
| 8 | About six people try it on an iPad, children among them | |

M2, M3 and M4 run side by side once M1 has fixed the contracts between them. M7 can start any time after release 1. M0 begins straight away, and rounds 2 and 3 need its results.

## 2. Design review

| Round | Looks at | Reviewers | Finished when |
|---|---|---|---|
| **1. Experience** | SPEC 1 to 3, including the day-one picture. [Live mock-up](mockup.html) with eight tasks | Product, UX, accessibility, 5 non-technical adults and 5 children (with guardian consent) | D2 and D3 confirmed by watching people use them |
| **2. Architecture** | SPEC 4 to 10, with M0 results | Engineering, security, one team that would embed it | Q2 and Q8 answered; D4 to D7 and D9 to D13 confirmed |
| **3. Language and compatibility** | LANGUAGE, SPEC 9. People read and write scripts on paper | UX, compiler engineer, heavy Excel user | D1, D8, D19 and Q6 settled; the grammar parses 200 formulas taken from real files, as well as our own list; 100 example programs agreed |
| **4. Buildability** | Contracts and M1 packets | Lead engineer, two cheap agents | Each agent does a sample packet with no questions that the spec should have answered |

Each round produces a changed spec and a short record of what was decided and why. A round repeats if it overturns a decision that other sections depend on.

**The eight tasks for round 1**, built into the mock-up: add up pocket money; name a column and fill it with a formula; fix a mistake after a problem message; sort a list; change what a script does; submit a form while offline; add a question to a dialog; make a function and use it in a cell.

## 3. Milestones

### M0. Risk spikes (alongside rounds 1 and 2)

Throwaway code that answers questions.

| Spike | Question | If the answer is bad |
|---|---|---|
| Formula speed: **Chromium done, three times** | Up to 2 times faster than a ready-made engine with numbers, less with text (SPEC 5.1). Repeat on Firefox, Safari and a phone | Use the ready-made engine for release 1 |
| Host policy: **Chromium done** | Where is Wasm blocked? (SPEC 5.2). Repeat on Firefox and Safari | Iframe becomes the default mode |
| Host CSS: **Chromium done** | Does it reach the cells, in the right order? Yes there (SPEC 7.3). Repeat on Firefox and Safari | Variables only, without `::part` |
| Worker round trip: **Chromium done** | Typing stays instant; slow devices scroll at about 30 frames a second (SPEC 4). Repeat with page-element cells on a real tablet | Put a small core on the main thread |
| Grid of page elements: **Chromium done** | Chosen over canvas (D5). People still need to test NVDA, VoiceOver, TalkBack and Japanese input, and we need real tablet timing | Canvas with a parallel grid |
| Device storage: **Chromium done** | None of 1,003 entries lost or doubled through crashes (SPEC 8.3). Repeat on Safari, Firefox and phones | The host holds the outbox |
| Scripts: speed and pausing: **Chromium done** | Our own state machines (D21). Stepping and undoing a failed script also work | Run scripts in their own worker |

**Gate:** every spike has a written answer.

### M1. Thin slice

Plain to look at, but through every real layer: shell, worker, operations, store, parser, IR, Wasm, view. It must include one of each hard thing, because the contracts are fixed on this evidence:

- a sum over mixed cells, and a formula that produces text
- a problem that spreads and shows its sentence
- a column rule with one cell typed over it
- a list that spills
- a script that pauses to ask a question, then continues
- a comma-decimal region
- a sort, an insert and an undo, replayed from the journal after a crash, giving an identical book

**Gate:** the thin slice runs inside a host page. Contracts C1 to C5 are revised once from what it taught us, then frozen. The product owner tries it on a tablet, the first point at which they can. The key-to-pixels test runs automatically and passes on the laptop; phone results are recorded.

### M2. Everyday sheet

Selection of several areas, editing, undo, copy and paste, fill, sort, filter, frozen rows, styles, headings, column rules, total row, starter functions and everyday Excel functions, named styles and the style panel, regional formats, **Do…**, CSV, saving, touch, accessibility.

**Gate:** 8 of 10 first-time users, at least half of them children (with guardian consent), finish the first four round 1 tasks unaided. 8 of 10 regular Excel users do ten everyday habits (mix text and formulas, fill down, `$`, `SUM`, `IF`, filter and so on) without asking for help. All laptop **and phone** budgets pass. Accessibility audit has no serious findings.

### M3. Embedding

Public API, web component, iframe, headless mode, host functions and actions, CSS parts and variables in all modes, style locking, feature switches, documentation with runnable examples.

**Gate:** a developer who hasn't seen it embeds it in an existing app from the documentation alone, and matches it to the app's look using only CSS. Same API tests pass in all three modes. Security review passed. Q7 (licence) answered.

**Built early:** the professional style (SPEC 7.4), pinned rows and columns, sheets without names or addresses, and the compound search.

### M4. Scripts

Full language including functions, lists and dialogs; buttons and events; `call`, `submit`, `check` and `mark`; script editor, dialog builder, recorder, step mode, permissions, Stop.

Built in this order, so a late part can move to a 1.1 without holding up the rest: language, buttons and Stop; dialogs; `call` and permissions; recorder; dialog builder; step mode.

**Gate:** 6 of 10 non-technical users, at least three of them children (with guardian consent), change a recorded script to do something new. All 100 example programs pass. Attempts to escape permissions fail.

**Release 1 = M2 + M3 + M4.** Before it goes out: a legal check on children's data, and a test that the product makes no network requests of its own.

**After the gate, in 1.1:** JavaScript scripts (SPEC 9.3) and fuller traces for tools and agents (SPEC 9.4). **Gate:** the 100 example programs give the same books in both languages; attempts to leave the sandbox fail in all three browsers; an agent given only the console output repairs 9 of 10 broken scripts.

### M5. Excel files

**Built early, as an add-on:** opening and saving `.xlsx` with a report (SPEC 9.2). The gate below still has to be passed: so far it has been tried only on files made for the tests by two programs, not on people's real files or in Excel itself.

**Gate:** on a fixed set of files we have the right to use, 90% of formula cells match Excel's saved answers, every mismatch is listed, and nothing is lost without appearing in the report. Damaged and hostile files fail safely.

**Release 2.**

### M6. Forms and offline

Form view, checks, `submit`, outbox, conflict choice, offline standalone app, and a small sample service for tests and documentation.

**Gate:** a test cuts the connection, closes the page and crashes the worker at random through 10,000 submissions; every one arrives and none is recorded twice. 8 of 10 people fill in a form offline and can say whether it was sent. Sign-in details appear in no book, outbox or log.

**Built early:** the form, checks, outbox, conflict choice, the host's calls and the test service (`shell/test/forms/`). The crash half of the gate passes in Chromium: over two runs 10,937 entries were called saved through 183 random faults; all arrived, none twice (`crash.mjs 8000 11` and `6500 3`). It also showed that the outbox got slower with every entry waiting; that is fixed. Not yet: the test with people, Safari and Firefox, `submit` in scripts, the standalone app.

**Release 3.**

### M6b. Forms, continued

In this order, each useful alone. SPEC 8.7 has the shape of each.

| | What | Size | Why here |
|---|---|---|---|
| 1 | **Collecting only** | **Built** (SPEC 8.7) | Asked for; the main use of offline forms |
| 2 | **Help, titles, `show if`, choices from a sheet** | Medium | **Built**, as the optional `questions` extension (SPEC 8.6b). Needed before any other format can be read well |
| 3 | **Steps an entry goes through** (a state machine for each kind of form, with comments and a history) | Medium | Works today with sheets and a script, also offline (LANGUAGE, "Steps an entry goes through"; `shell/demo/quote.html`, where the page draws the chart and the pretend service checks each step). Built since: `user()` in scripts, and sheets that only scripts write to (the `lock` operation). Different questions at each step are built too, as the optional `questions` extension (SPEC 8.6b) |
| 4 | **SurveyJS**: plain answers, then opening forms, then saving them | Small, then medium | **Built**, as the optional `survey` extension (SPEC 8.7). Existing endpoints work unchanged. 78 public forms open, and ask the same questions as SurveyJS does |

**Gate:** 20 public SurveyJS forms open with every difference in the report, and one endpoint accepts both kinds of entry. On a shared tablet, nothing from the last person can be found on the device after it was accepted.

### M6c. The optional server

| | What | Size |
|---|---|---|
| 1 | Receives forms, shares a form by link | Built (`server/`), with its [guide](../server/README.md) |
| 2 | Shares a copy of a sheet by link | Built |
| 2b | Photos in forms, made small on the device | Built, in the page and the server |
| 3 | Adds entries to Google Sheets, once each | Built, optional. Tested against a pretend Google; a first run with the real one is still to come |
| 3b | A mail when entries come | Built, optional |
| 3d | Lets people look through entries, where the owner allows it | Built, off by default |
| 3e | Starts with one command, a double-click or Docker with https | Built. The Docker image is checked by GitHub's run; https needs a real domain and is untested |
| 3c | Adds entries to an Excel file in Microsoft 365 | Medium |
| 4 | Two-way sync | Large; only with real demand |

**Gate:** the M6 crash test passes against it, including killing the server; a security review of links, scripts in shared sheets and limits on use; a file of 10,000 entries reaches Google Sheets once each, within its limits on requests.

### M7. Excel pack

The full function list, exact edge cases.

**Gate:** 95% of formula cells match on the fixed set, and the rate is published. A file opened, saved and reopened in Excel loses nothing that the report didn't mention.

### Samples

| Sample | Shows | State |
|---|---|---|
| Quote (`shell/demo/quote.html`) | Steps, roles, sending | Built |
| **Assistant** (`samples/assistant`) | A sidebar that turns plain words into scripts, tries them on a copy, and asks before it changes anything. The person chooses the model | Built. What it taught us: `run()` was missing, a grid without a height grew for ever, and scripts can't add a column yet |

### M8. Google Sheets and LibreOffice packs

Reuses M7's reports and test method. **Gate:** as M7, for each vendor.

### Big sheets

Measured on a computer: 1,000,000 numbers add up in 10 ms; 100,000 rows of ten mixed columns open in 1.4 s, 250,000 in 3.6 s. Working things out is quick. Opening and saving aren't, as 250,000 such rows are 150 MB of JSON.

| Rows | What | When |
|---|---|---|
| Up to about 100,000 | As it is, timed on a real tablet | Release 1 |
| Up to about 1,000,000 | A compact file, column by column, that shows the first screen before the rest is read. Arrow and Parquet are to be timed with the 250,000 rows. JSON stays for everything else | After release 1 |
| More | The rows stay in their database. The sheet is a window onto it, and asks it to sort, filter and add up | With the SQL add-on |

### Later, in no order

SQL and Python add-ons (SPEC 9.3), live mode, charts, live collaboration, pivot-style summaries, translated keywords, right-to-left sheets, extension directory.

## 4. Building with parallel cheap agents

Cheap agents do well on small tasks with exact inputs and automatic checks, and badly on ambiguity and cross-cutting change. So the expensive thinking goes into contracts and tests, written first by a stronger agent or a person.

**Five contracts.** M1 is built on a first version. They are revised once at the M1 gate and frozen before the wide parallel work of M2 to M4. After that only the integrator changes them, with a version number.

| | Contract | Form |
|---|---|---|
| C1 | Operations and views | TypeScript and Rust types, generated from one schema |
| C2 | Formula IR | Schema, with each step's meaning and problem cases |
| C3 | Memory layout and generated-module interface | Document with byte-level examples |
| C4 | Library function signatures | Data table: name, types, blanks, problems, examples |
| C5 | Test fixtures | JSON cases: input, expected value, expected message |

A sixth, **C6: service messages** (SPEC 8.3), is frozen before M6, with the sample service as its reference.

**C1 to C5 must also settle** what a trial build in review found missing: exact shapes for ranges, cell addresses, inputs, styles, conditions and ids; the store's interface; the parser's output tree and its errors; what counts as "the exact book" after undo. The trial agent had to guess at 15 rules; most are now in SPEC 6 and LANGUAGE 5. The trial is repeated with a fresh agent after 1.0.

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
| 1.0b | Failing tests for packets 1.1 to 1.9 | `tests/fixtures/` | 1.0 | Each packet's tests fail for the right reason, and a second agent agrees they match the contract | Strong |
| 1.1 | Column store | `core/store/` | C1, C3 | Fixtures pass; 1M cells within the memory limit set in C3 | Cheap |
| 1.2 | Operations and undo | `core/ops/` | C1, 1.1 | Random operations then undo restore the exact book | Cheap |
| 1.3 | Tokenizer and expression parser (statements and dialogs come with M4, apart from the few that 1.11 needs) | `core/patter/` | C2, C5 | Fixtures pass; random input never crashes it | Cheap |
| 1.4 | IR to Wasm | `core/codegen/` | C2, C3 | Output validates; fixtures match expected values | Strong |
| 1.5 | Dependency graph and recalculation | `core/graph/` | C1, C2 | Matches a simple recalculate-everything model on random sheets | Strong |
| 1.6 | Arithmetic and `sum` library | `core/lib/` | C3, C4 | C4 examples pass | Cheap |
| 1.7 | Worker host and journal | `shell/bridge/` | C1 | Killing the worker at random loses no committed change | Strong |
| 1.8 | Grid, view only | `shell/grid/` | C1 | Reference screenshots match; scroll budget passes on fake views | Cheap |
| 1.9 | Cell editor and the line | `shell/edit/` | C1 | Scripted typing tests pass, including input methods for Japanese | Strong |
| 1.11 | Paused script, end to end | `core/script/` | 1.4, scripts spike | Asks, waits, continues, and can be stopped | Strong |
| 1.10 | Integration and budget tests | `tests/e2e/` | All | M1 gate | Strong |

After 1.0 and 1.0b, packets 1.1, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8 and 1.9 can start together against fakes; 1.2 follows 1.1 and 1.10 comes last. Packets for M2 onwards are written at the M1 gate, from the revised contracts.

M2's function library, M5's file reading and M7's functions split into many small table-driven packets, and are where parallel cheap agents will help most.

## 5. Main risks

| Risk | Early sign | Response |
|---|---|---|
| Writing the tests costs more than writing the code | 1.0b runs longer than the packets it feeds | Expected for M1; if it repeats in M2, use larger packets and fewer agents |
| Simplicity erodes as features arrive | Round 1 tasks take longer in later tests | Repeat the tasks at each gate; new controls need a removal or an extension |
| Two ways to do things makes it feel complicated | New users ask which one to use | Show only the familiar way until names are used |
| Patter reads well but is hard to write | Users can explain scripts but not change them | Strengthen recorder and suggestions before adding syntax |
| Scripts hold up release 1 | The recorder or dialog builder is unfinished when M2 and M3 pass | Release without them as 1.0, add them in 1.1 |
| Offline entries are lost or doubled | Any failure in the M6 random test | Stop the release; this one is not negotiable |
| Hosts block WebAssembly | Embedding trials stall on policy | Lead with the iframe |
| Excel compatibility expands without end | Pass rate stalls while effort grows | Rank failures by how many files they affect; publish the rate and stop at the target |
| Cheap agents drift apart | Integration failures rise | Pause packets, fix the contract, restart |
