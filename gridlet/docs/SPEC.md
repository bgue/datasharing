# Gridlet: design specification

**Draft 1, for review round 1.** Nothing here is built. "Gridlet" (the product) and "Patter" (its language) are working names.
**Prefer pictures?** Open [pictures.html](pictures.html) for mock-ups and diagrams.
Read with [LANGUAGE.md](LANGUAGE.md) and [ROADMAP.md](ROADMAP.md).

## 1. What we are making

A spreadsheet that a child can use, that feels instant, and that other applications can embed. It works alone in a browser tab or inside a host app through an API. Compatibility with Excel, Google Sheets and others comes from optional extensions, so people who don't need it never see it.

**Principles, in priority order.** When two conflict, the higher one wins.

1. **A nine-year-old can use it.** Plain words, few controls, nothing breaks for good.
2. **It never feels slow.** Response time is a requirement with tests, not a later task.
3. **It never guesses or loses data silently.** It asks, or it says what it did and offers undo.
4. **It is a good guest.** Small, isolated, and controlled by its host.
5. **Old habits are supported at the edges.** Vendor behaviour lives in extensions, never in the core experience.

**Not in version 1:** live collaboration, charts, pivot tables, running VBA or Apps Script, a hosted backend, native mobile apps. The design leaves room for collaboration and charts (sections 6 and 11).

## 2. Baggage we leave behind

| Convention | What we do instead |
|---|---|
| Ribbon and menus | A grid, one line above it, and one **Do…** button that searches every action |
| Column letters only | Click a column's heading and type a name. Letters remain until you do |
| Fill a formula down 10,000 rows | A **column rule**: one formula that covers the column, including new rows |
| `$A$1` | Name the cell. `$` exists only in vendor dialects |
| `VLOOKUP(x, A:D, 4, FALSE)` | `find(name, in Customers.name, give Customers.city)` |
| `#REF!`, `#VALUE!` | A sentence: "Can't add "apple", because it isn't a number", with a link to the cell |
| Text silently turned into dates | Unclear input is kept as typed, with a one-tap offer to convert it |
| Totals mixed in with the data | A pinned **total row** under each column |
| Macros in a separate programming tool | The same language as formulas, attached to things on the sheet |
| Merged cells | Text flows over empty neighbours. Imported merges display but can't be created |

## 3. User experience

### 3.1 The screen

```
┌──────────────────────────────────────────────────────────┐
│ total    = price * quantity                         Do…  │  one line: where you are, what's in it
├────┬───────────┬──────────┬──────────┬───────────────────┤
│    │ item      │ price    │ quantity │ total             │  headings are names
│  1 │ Apples    │    0.50  │       12 │     6.00          │
│  2 │ Bread     │    2.20  │        1 │    ▐2.20▌         │
│  3 │           │          │          │                   │
├────┼───────────┼──────────┼──────────┼───────────────────┤
│    │ 2 items   │          │          │ sum   8.20        │  total row, pinned
└────┴───────────┴──────────┴──────────┴───────────────────┘
```

- Sheet tabs appear only when there are two or more sheets. The total row appears only once used.
- Selecting several cells shows their sum, average and count at the right of the line.
- One typeface, one accent colour, hairline rules, light and dark. A host can override all of these.
- Nothing moves or animates in response to typing or arrow keys.

### 3.2 Core interactions

| Do this | Result |
|---|---|
| Type | Replaces the cell. Enter moves down, Tab moves right |
| Type `=` | Starts a formula. Tapping a cell or heading inserts it; suggestions show plain-word help |
| Use a heading name in a formula, such as `= price * quantity` | Becomes a column rule, with a notice: "Used for the whole column. *Only this cell*" |
| Drag the selection's corner | Continues a pattern (1, 2, 3 or Mon, Tue) or copies |
| Tap **Do…** or press Ctrl/Cmd+K | Search actions, go to a cell or name, or find text |
| Right-click or long-press | The five most relevant actions for what was touched |
| Ctrl/Cmd+Z | Undoes any single action, including a whole import or macro run |

Every action is in **Do…**. Shortcuts are shown there and nowhere else. The usual keys work as people expect: arrows, Shift to extend, Ctrl/Cmd to jump, Ctrl/Cmd+C, X, V.

### 3.3 Growing with the person

There are no beginner and expert modes. Features appear when the content calls for them:

1. **Grid.** Type, colour, sort, add up.
2. **Names and rules.** Discovered by naming a column.
3. **Buttons and macros.** Discovered through "Record what I do" (see LANGUAGE.md).
4. **Extensions.** Switched on by the user, or by the host.

### 3.4 Words

- Reading level: age 9 to 10. No term appears in the interface that isn't in the glossary (LANGUAGE.md section 7).
- A problem message has three parts: what happened, why, and one thing to try.
- Text is translatable. The language's keywords are English in version 1 (open question Q6).

### 3.5 Touch and accessibility

- WCAG 2.2 AA. Every action works by keyboard, touch and screen reader.
- The canvas has a parallel DOM grid (`role="grid"`) covering the visible cells, plus live announcements of cell, value and problem.
- Touch targets are at least 44 px. Colour is never the only signal. Honours reduced motion and browser zoom.

## 4. Architecture

```
 Host app ── API ──┐
                   │ main thread (TypeScript)            │ worker
 ┌─────────────────▼───────────────────┐  ops ───────►  ┌▼──────────────────────────────┐
 │ Shell: grid canvas, line, Do…,      │                │ Core (Rust → Wasm)            │
 │ editor, a11y DOM                    │  ◄── views     │  store · graph · undo         │
 │ Journal: snapshot + ops since       │  ◄── events    │  parser → IR → Wasm codegen   │
 └─────────────────────────────────────┘                │ Generated modules             │
                                                        │ Extensions (Wasm)             │
                                                        └───────────────────────────────┘
```

**The core owns the truth.** The shell sends operations and receives *views*: display-ready text and styles for the visible window plus a margin. The shell never computes a cell value.

**Everything runs in a worker** so a heavy calculation can't freeze typing or scrolling. We do not use `SharedArrayBuffer`: it needs cross-origin isolation headers that embedding pages rarely have. Views travel as transferable buffers.

**Typing is echoed locally.** The shell shows typed text at once and replaces it when the core answers.

**The journal** is the last snapshot plus the operations since. If the worker crashes or must be killed, a new one is started from the journal, so no committed work is lost.

### 4.1 Data store

- A sheet is a set of columns. A column is a list of 1,024-row chunks, allocated only when used.
- A cell is a 1-byte type tag and an 8-byte payload, in separate arrays. Text is interned, with the payload holding its id.
- Styles are interned ids at cell, row and column level. Column rules are stored once per column.
- Limits: 1,048,576 rows and 16,384 columns, matching Excel.

### 4.2 Values

`number` (64-bit float), `text`, `yes/no`, `date` (days, with fraction for time), `blank`, `problem` (code, plus the cell it started in), and `list` (used by lookups and vendor dynamic arrays; it spills into neighbouring cells).

`date` is a real type. Vendor dialects convert it to and from serial numbers at their boundary.

### 4.3 Recalculation

1. An operation marks cells as changed.
2. The graph finds what depends on them. A range is stored once however many formulas use it, and a column rule is one node, not one per row.
3. Affected nodes run in dependency order. Loops become a problem that names the cells involved.
4. Changed cells inside the visible window are sent as a view.

Recalculation is split into slices so that new input is handled between them. Visible cells go first where order allows, and stale cells are dimmed after 200 ms.

## 5. Compiling to WebAssembly

**Rule: there is no interpreter.** Formulas, column rules, macros and user-made functions all compile to WebAssembly.

```
Patter ─┐
Excel  ─┼─► parser ─► typed IR ─► optimiser ─► Wasm bytes ─► instantiate ─► function table
Sheets ─┘   (one per dialect)     (shared by all)
```

- **Shapes.** References are stored relative to the cell, so a formula copied to 10,000 rows is one shape, compiled once. Shapes are cached by hash.
- **Kernels.** A shape compiles to a loop over a row range, reading and writing column memory directly. One call can fill a whole column.
- **Batches.** One edit makes one small module. Opening a file compiles all its shapes into one module. After 1,000 small modules, live shapes are recompiled into one and the old ones released.
- **Library functions** (`sum`, `find`, text functions) live in the core and are called through the shared function table. The compiler inlines arithmetic and simple column sums.
- **Fuel.** Generated loops and recursive calls count down a budget, so runaway code always returns control.
- **Suspension.** Macros that `ask`, `wait` or run out of fuel must pause without blocking the worker. The compiler turns such macros into state machines that save their position in memory. Formulas never suspend.

### 5.1 What we measured

`spikes/wasm-compile.mjs`, in headless Chromium 159 in our Linux container. "Ready" means compiled, instantiated and called once. Only the first function in each batch is called, so batch figures may exclude work the browser defers.

| | Median | 95th percentile |
|---|---|---|
| One new formula ready | 0.1 ms | 0.1 ms |
| 1,000 distinct formulas in one module ready | 1.1 ms | 1.5 ms |
| 10,000 distinct formulas in one module ready | 9.2 ms | 27.3 ms |
| `a * b + k` over 1M rows, compiled Wasm | 1.3 ms | 1.5 ms |
| The same, JavaScript closure interpreter | 32 ms | 47.8 ms |

So compiling on every edit is affordable, and the gain on column arithmetic is large (about 25 times here). These are best cases: simple numeric formulas and synthetic data. Text-heavy sheets will gain less. Firefox, Safari and phones are not measured yet (roadmap M0).

### 5.2 The main constraint: host security policy

WebAssembly is blocked where a page's Content Security Policy has a `script-src` without `'wasm-unsafe-eval'`. We tested a host page with `script-src 'self'`:

| Where our code runs | Result |
|---|---|
| In the page | Blocked |
| In a worker served with the same policy | Blocked |
| In a worker whose own response has no such policy | Works |
| In an iframe from another origin | Works |

This supports running in a worker and offering an iframe mode. If WebAssembly is unavailable, Gridlet opens **read-only with last saved values** and tells the host why. It does not fall back to a second engine that could give different answers.

## 6. Operations

Every change, from the interface, the API, a macro or an extension, is one of these. This gives one path for undo, events, permissions, the journal and later collaboration.

```ts
type Op =
  | { op: 'set';     at: Range; cells: Input[][] }
  | { op: 'clear';   at: Range; what: 'content' | 'style' | 'all' }
  | { op: 'style';   at: Range; style: Partial<Style> }
  | { op: 'rule';    sheet: Id; column: Id; source: Source | null }
  | { op: 'total';   sheet: Id; column: Id; source: Source | null }
  | { op: 'name';    target: Range | Id; name: string | null }
  | { op: 'insert' | 'delete'; sheet: Id; axis: 'row' | 'column'; at: number; count: number }
  | { op: 'move';    from: Range; to: CellRef }
  | { op: 'sort';    at: Range; by: { column: Id; down?: boolean }[] }
  | { op: 'size';    sheet: Id; axis: 'row' | 'column'; at: number; count: number; px: number | null }
  | { op: 'sheet';   do: 'add' | 'remove' | 'rename' | 'reorder'; id: Id; name?: string; to?: number }
  | { op: 'script';  id: Id; source: string | null };

type Source = { text: string; dialect: string };      // what the person wrote, kept exactly
type Transaction = { id: string; by: 'user' | 'api' | 'macro' | 'extension'; label: string; ops: Op[] };
```

- A transaction applies fully or not at all, and is one undo step.
- Operations are deterministic. Time and random numbers are inputs recorded in the transaction.
- Sheets and columns have stable ids. Rows are addressed by position in version 1 (Q3).

## 7. Embedding

### 7.1 Three ways in

| Mode | For | Isolation |
|---|---|---|
| **Component**: `createGridlet(element, options)` or `<grid-let>` | Web apps wanting tight integration | Shadow DOM and worker |
| **Iframe**: same API over `postMessage` | Strict security policies, untrusted content, any stack | Separate origin |
| **Headless**: `openBook(data)` in Node or a worker | Servers, tests, batch jobs | No interface |

### 7.2 API

```ts
const g = await createGridlet(el, {
  book,                                   // saved book, CSV text, or rows
  features: { macros: false, tabs: false, line: true, extensions: ['excel'] },
  readOnly: false,
  theme: { accent: '#2347d9', font: 'Inter', mode: 'auto' },
  functions: { convert: { args: ['number', 'text'], gives: 'number', run: async (n, to) => 0 } },
  actions:   [{ name: 'Send to payroll', run: g => {} }],      // appears in Do…
});

await g.get('b2');                        // value
await g.read('Orders.price');             // whole column
await g.set('b2', 12);                    // a value; never parsed as typed text
await g.type('b2', '= price * 2');        // exactly as if a person typed it
await g.apply({ label: 'Import', ops });  // transaction
const stop = g.on('change', tx => {});    // also: select, problem, ready, save
await g.save();                           // book
g.destroy();
```

- All calls are asynchronous and behave the same in all three modes.
- `set` stores data and `type` parses it, so host data can never turn into a formula by accident.
- Host functions may be asynchronous. Their cells show as waiting, and calls are batched.
- In iframe mode each side checks the exact origin of every message. Wildcards are refused.
- The API follows semantic versioning from 1.0. The message protocol carries its own version.

## 8. Extensions

An extension is a manifest plus a lazily loaded module. The core has none enabled by default, and the host can allow, force or forbid each one.

| It can add | Through |
|---|---|
| A formula dialect | Parser and printer to and from the IR |
| Functions | Typed signatures, implemented in Wasm or by the host |
| A file format | `read(bytes) → book + report`, `write(book) → bytes + report` |
| Actions and side panels | Entries in **Do…**; panels are sandboxed frames |
| Themes | Tokens only |

Extensions change data only through operations, and declare the permissions they need: `sheet`, `web:<host>`, `files`, `clipboard`.

### 8.1 Vendor packs

| Pack | Provides | Known limits |
|---|---|---|
| **Excel** | `.xlsx` in and out, Excel formula dialect, serial dates, dynamic arrays | VBA isn't run. It is kept in the file untouched if the book is saved as `.xlsm` |
| **Google Sheets** | Sheets dialect and functions; import by link through the host's own sign-in | Apps Script isn't available. `QUERY` comes after the first release |
| **LibreOffice** | `.ods` in and out, OpenFormula dialect | Basic macros aren't run |
| **Apple Numbers** | Through files that Numbers exports as `.xlsx` or CSV | We don't read `.numbers`, which has no published specification |

- With a pack on, the user picks which style formulas are shown in. The stored source keeps its dialect.
- Dialect differences are explicit in the IR. For example, `-2^2` is −4 in Patter and 4 in Excel, and Excel's text-to-number coercion is an IR step that Patter never emits.
- Every import and export ends with a **report** in three groups: kept, changed, and couldn't keep. Nothing is lost without appearing there.
- "Compatible" means a published pass rate on a fixed set of real files, comparing our results with the values the vendor saved in them. We publish the number and don't claim "full compatibility".

## 9. Saving and safety

- A book saves as one JSON document: sheets, columns, sources with dialect, last values, names, styles, scripts, extension data. It has a version, and unknown fields survive a round trip.
- Standalone mode saves to the browser's IndexedDB after each pause in typing, and to files on request. Embedded mode saves nothing by itself; the host receives `save` events.
- Files from others are untrusted. Their macros stay off until the user allows them, seeing in plain words what they ask for.
- Generated modules are given only their granted imports. A macro without web permission has no function it could call to reach the web.
- Cell text is never inserted as HTML. CSV export offers to neutralise text that other spreadsheets would treat as a formula.
- No telemetry unless the host provides a handler.

## 10. Budgets

**Targets, not results.** Reference machines: a mid-range laptop and a mid-range Android phone, to be named in M0. Each becomes an automated test, and a regression over 10% blocks merging.

| | Laptop | Phone |
|---|---|---|
| Core download, compressed, no extensions | 300 KB | 300 KB |
| Load to first keystroke, cached | 300 ms | 800 ms |
| Key press to pixels, 95th percentile | 16 ms | 33 ms |
| Scrolling 1M filled rows | 60 fps | 60 fps |
| Edit that recalculates 100,000 chained cells | 50 ms | 200 ms |
| Open a 1M-cell book | 1 s | 4 s |
| Stop a running macro | 100 ms | 100 ms |

## 11. Decisions and open questions

**Proposed decisions**, to be confirmed or overturned in review:

| | Decision | Main alternative | Why |
|---|---|---|---|
| D1 | One language for formulas and macros | Separate languages | Learn once; one compiler |
| D2 | Headings live in the column header, not in row 1 | First row is the heading | Names always work; data starts at row 1 |
| D3 | Names in formulas create column rules | Fill down | Fewer mistakes, far fewer nodes, fast kernels |
| D4 | Core in Rust, shell in TypeScript | All TypeScript, or Zig / AssemblyScript | Mature Wasm tooling and memory safety for untrusted files |
| D5 | Canvas grid with a parallel DOM for accessibility | DOM cells | Scrolling speed; costs extra accessibility work |
| D6 | No interpreter, even as a fallback | Small interpreter for blocked hosts | One set of answers. Hosts that block Wasm use the iframe |
| D7 | Vendor formulas stay in their own dialect | Convert everything to Patter | Lossless round trips |

**Open questions**, each with our recommendation:

| | Question | Recommendation |
|---|---|---|
| Q1 | Who comes first: children, office users, or developers embedding it? | Design for children, sell to developers. This affects milestone order |
| Q2 | Is 0.1 + 0.2 shown and compared as 0.3? | Yes: 64-bit floats, compared at 15 digits, which vendor packs need. True decimals would be cleaner but break compatibility |
| Q3 | Should rows have stable ids now, for collaboration later? | Not in version 1. Adding them later is costly, so decide this deliberately |
| Q4 | Several tables on one sheet? | Named regions, import only at first. D2 makes one table per sheet the easy path |
| Q5 | Pause macros with our own state machines, or the browser's JS Promise Integration? | Our own, unless M0 shows support on every browser we target |
| Q6 | Translate the language's keywords? | Not in version 1, but keep keywords in a table so it stays possible |
| Q7 | Licence, and is any part paid? | Yours to decide before M3, when the API becomes public |
| Q8 | Which browsers and versions? | Current and previous two major versions of Chrome, Edge, Firefox and Safari |
