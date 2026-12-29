# Gridlet: design specification

**Draft 3, for review round 1.** The product itself isn't built. Draft 3 answers the first critique: staged releases, Excel files from the first one, harder speed tests, regional formats, filtering and frozen rows.
**Prefer pictures?** Open [pictures.html](pictures.html) for mock-ups and diagrams. Open [mockup.html](mockup.html) to try it: throwaway code with sample data and pretend services.
Read with [LANGUAGE.md](LANGUAGE.md) and [ROADMAP.md](ROADMAP.md).

## 1. What we are making

A spreadsheet that a child can use, that feels instant, and that other applications can embed. It works alone in a browser tab or inside a host app through an API. Everyday Excel habits work from the start. Vendor files and rarer vendor features come from optional extensions.

**Principles, in priority order.** When two conflict, the higher one wins.

1. **A nine-year-old can use it.** Plain words, few controls, nothing breaks for good.
2. **It never feels slow.** Response time is a requirement with tests, not a later task.
3. **It never guesses or loses data silently.** It asks, or it says what it did and offers undo. Following a settled Excel habit, such as treating "12" in a text cell as a number, isn't guessing.
4. **It is a good guest.** Small, isolated, and controlled by its host.
5. **Familiar first, better when you want it.** What an Excel user types by habit works. Easier ways are offered, never forced.

**Releases** (ROADMAP section 1): **1** the sheet, embedding, and opening Excel files; **2** scripts; **3** forms and offline sending. This document describes all three.

**Who release 1 is for: children and developers.** Our working picture of day one, to be checked in review round 1:

| | Day one | So release 1 must |
|---|---|---|
| **Child** | Opens a page, makes a list with a total, colours it, comes back tomorrow and it's still there | Work with no account, no setup, and by touch |
| **Developer** | Pastes a few lines, sees a working sheet in their app, loads their data and listens for changes | Have a small API, runnable examples, and look right with only CSS |

Because children use it, the product itself collects nothing about them: no tracking, no adverts, no accounts, and no network requests except those the host or a script asks for. Rules on children's data differ by country, so a legal check comes before release. Office habits still work, but don't decide priorities.

**Not in any of the three:** live mode, live collaboration, charts, pivot tables, running VBA or Apps Script, a hosted backend, native mobile apps. The design leaves room for collaboration and charts (section 6).

## 2. Easier ways, beside the familiar ones

The left column still works where marked ✓.

| Convention | What we add or do instead |
|---|---|
| Ribbon and menus | A grid, one line above it, and one **Do…** button that searches every action |
| ✓ Column letters | Click a letter to add a name beside it. The letter stays |
| ✓ Fill a formula down 10,000 rows | A **column rule**: one formula that covers the column, including new rows. Offered, not automatic |
| ✓ `$A$1` | Or name the cell |
| ✓ `VLOOKUP(x, A:D, 4, FALSE)` | `seek(name, in Customers.name, give Customers.city)` |
| `#REF!`, `#VALUE!` | A sentence: "Can't add "apple", because it isn't a number", with a link to the cell |
| Text such as `3/4` silently turned into dates | Unclear input is kept as typed, with a one-tap offer to convert it |
| ✓ Totals typed under the data | A pinned **total row** under each column |
| Macros in a separate programming tool | The same language as formulas, attached to things on the sheet |
| Merged cells | Text flows over empty neighbours. Imported merges display but can't be created |

## 3. User experience

### 3.1 The screen

```
┌──────────────────────────────────────────────────────────┐
│ total    = price * quantity                         Do…  │  one line: where you are, what's in it
├────┬───────────┬──────────┬──────────┬───────────────────┤
│    │ A item    │ B price  │ C quant. │ D total           │  letters, plus names if you want
│  1 │ Apples    │    0.50  │       12 │     6.00          │
│  2 │ Bread     │    2.20  │        1 │    ▐2.20▌         │
│  3 │           │          │          │                   │
├────┼───────────┼──────────┼──────────┼───────────────────┤
│    │ 2 items   │          │          │ sum   8.20        │  total row, pinned
└────┴───────────┴──────────┴──────────┴───────────────────┘
```

- Sheet tabs appear only when there are two or more sheets. The total row appears only once used.
- **Everything around the grid can be hidden:** the row of buttons, the top line and the tabs, by the user or the host. Actions stay reachable by right-click, long-press or Ctrl/Cmd+K. The button row never appears unless someone has added a button.
- A form is opened from **Do…**. It gets a button only if someone adds one.
- Selecting several cells shows their sum, average and count at the right of the line.
- By default: one typeface, one accent colour, hairline rules, light and dark. A host can restyle all of it with CSS (section 7.3).
- Nothing moves or animates in response to typing or arrow keys.

### 3.2 Core interactions

| Do this | Result |
|---|---|
| Type | Replaces the cell. Enter moves down, Tab moves right |
| Type `=` | Starts a formula in that cell only. Tapping a cell or heading inserts it; suggestions show plain-word help |
| Finish a formula in a column of data | It stays in that cell, with an offer: "*Use for the whole column*". Accepting makes a column rule |
| Type over a cell in a column with a rule | That cell keeps what you typed, with a small corner mark. The rest of the column is unaffected |
| Drag the selection's corner | Continues a pattern (1, 2, 3 or Mon, Tue) or copies |
| Drag, Shift+click, or Ctrl/Cmd+click | Selects several cells, columns or rows, next to each other or not. On touch: **Do… → Select several cells** |
| Style, clear or change with several selected | Applies to all of them, as one undo step |
| Type with several selected | Enter changes one cell and offers "*Change all 6 selected*". Ctrl/Cmd+Enter changes all at once |
| Tap the small arrow in a heading | Sort, or **filter**: tick values, or "more than 10", "contains", "is blank". Hidden rows leave a visible gap in the row numbers, and the line says "12 of 80 rows. *Show all*" |
| **Do… → Keep rows above in view** | Freezes rows above and columns left of the selected cell |
| Tap **Do…** or press Ctrl/Cmd+K | Search actions, go to a cell or name, or find text |
| Right-click or long-press | The five most relevant actions for what was touched |
| Ctrl/Cmd+Z | Undoes any single action, including a whole import or macro run |

Every action is in **Do…**. Shortcuts are shown there and nowhere else. The usual keys work as people expect: arrows, Shift to extend, Ctrl/Cmd to jump, Ctrl/Cmd+C, X, V.

### 3.3 What an Excel user can rely on

- **Any cell holds anything.** Text, numbers, dates and formulas mix freely in one column. `sum` skips text in a range, as Excel does.
- **Everyday formulas work as typed:** `=B2*C2`, `=SUM(B2:B9)`, `=IF(D2>10,"big","small")`, `=$A$1*B2`, `=B2&" boxes"`. The core accepts about 60 common Excel function names, listed in LANGUAGE.md section 3.
- **Copying and filling** shift references the same way, including `$`.
- **Headings typed in row 1 stay as cells.** We offer once to use them as column names.
- **Text behaves:** long text flows over empty neighbours or wraps, Alt+Enter adds a line, and a leading `'` keeps input as text.
- **Their files open.** Release 1 reads `.xlsx` (section 9.2).
- **The usual keys work:** F2, F4, Ctrl+D, Ctrl+R, Ctrl+;, Ctrl+B, Ctrl+I, Ctrl+arrows and Ctrl+Shift+arrows.
- **Answers match Excel** wherever a formula is valid in both. A function name shared with Excel always means the same thing. The two deliberate differences: problems read as sentences (with Excel's code shown beneath), and unclear dates are asked about.

### 3.4 Growing with the person

There are no beginner and expert modes. Features appear when the content calls for them:

1. **Grid.** Type, colour, sort, add up.
2. **Names and rules.** Discovered by naming a column.
3. **Buttons and macros.** Discovered through "Record what I do" (see LANGUAGE.md).
4. **Extensions.** Switched on by the user, or by the host.

### 3.5 Words

- Reading level: age 9 to 10. No term appears in the interface that isn't in the glossary (LANGUAGE.md section 7).
- A problem message has three parts: what happened, why, and one thing to try.
- Text is translatable. The language's keywords are English for now (open question Q6).

### 3.6 Regional formats

| | Rule |
|---|---|
| What sets it | The book's region, taken from the host or browser when it is made, and changeable |
| Numbers | Typed and shown the local way: `1.234,56` or `1,234.56` |
| Formulas | Where the decimal mark is a comma, inputs are separated by `;`, as Excel does: `=ROUND(B2;1,5)`. Function names are English for now |
| Dates | Typed in the local order. `03/04/2026` follows the book's region. A date from another region's order is kept as text, with an offer |
| Scripts, files and the API | Always the neutral form (`1234.56`, `,`, `2026-04-03`), so they work anywhere |
| CSV | Decimal mark and separator are detected, shown in the import report and correctable |
| Sorting text | The region's alphabet |

Two people with different regions see the same book, each in their own format. Right-to-left text displays correctly; a mirrored right-to-left sheet comes later.

### 3.7 Touch and accessibility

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

`number` (64-bit float), `text`, `yes/no`, `date` (days, with fraction for time), `blank`, `problem` (code, plus the cell it started in), `list` (spills into neighbouring blank cells, or gives a problem if they are in use), and `waiting` (a host function hasn't answered yet; it spreads like a problem and clears by itself).

`date` is a real type. Vendor dialects convert it to and from serial numbers at their boundary.

### 4.3 Recalculation

1. An operation marks cells as changed.
2. The graph finds what depends on them. A range is stored once however many formulas use it, and a column rule is one node, not one per row. Cells typed over a rule are exceptions stored beside it.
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
- **Suspension.** Macros that `ask`, `wait` or run out of fuel must pause without blocking the worker. The compiler turns such macros into state machines that save their position in memory. Formulas never suspend: a cell using an asynchronous host function becomes `waiting`, and recalculates when the answer comes.

### 5.1 What we measured

`spikes/wasm-compile.mjs`, in headless Chromium 159 in our Linux container. "Ready" means compiled, instantiated and called once. Only the first function in each batch is called, so batch figures may exclude work the browser defers.

| | Median | 95th percentile |
|---|---|---|
| One new formula ready | 0.1 ms | 0.1 ms |
| 1,000 distinct formulas in one module ready | 1.1 ms | 1.5 ms |
| 10,000 distinct formulas in one module ready | 9.2 ms | 27.3 ms |
| `a * b + k` over 1M rows, compiled Wasm | 1.3 ms | 1.5 ms |
| The same, JavaScript closure interpreter | 32 ms | 47.8 ms |

Those are best cases: numbers only, no checks. `spikes/wasm-mixed.mjs` repeats the test with type tags, blanks as 0, problems that spread, and a runaway check every 1,024 rows. It adds a stronger rival: a **ready-made engine**, whose fixed Wasm loops do one operation at a time and need no compiling. All three gave identical answers. Milliseconds for 1M rows, Chromium:

| Formula and data | Compiled | Ready-made engine | JavaScript closures |
|---|---|---|---|
| `a*b+7`, numbers | 1.6 | 3.1 | 28.7 |
| `a*b+7`, mixed cells | 2.4 | 4.6 | 45.6 |
| `if b>10 then a*b*0.9 else a*b`, numbers | 5.4 | 10.9 | 41.4 |
| The same, mixed cells | 7.0 | 15.1 | 33.4 |

Compiling 1,000 different formulas of this kind and calling every one took 9.3 ms the first time (227 KB of code). "Mixed" means 5% blank and 5% text in each column. Single runs vary by some tens of percent.

**What this tells us**

- Compiling formulas wins, by **about 2 times** over a good ready-made engine and 5 to 19 times over closures. The earlier "25 times" compared against a weak rival.
- Both fast options are far inside our budgets, so for formulas the choice is not about survival. We keep compiling because it was asked for, it is fastest, and scripts need the same compiler.
- **If code generation runs late, the ready-made engine is the fallback plan** for release 1. It is also WebAssembly, uses the same IR and memory layout, and could be replaced later. It would be a substitute, never a second engine shipped alongside (D6).
- Not yet measured: text-heavy formulas, scripts and pausing them, Firefox, Safari and phones (roadmap M0).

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
  | { op: 'filter';  sheet: Id; column: Id; keep: Condition | null }
  | { op: 'freeze';  sheet: Id; rows: number; columns: number }
  | { op: 'sort';    at: Range; by: { column: Id; down?: boolean }[] }
  | { op: 'size';    sheet: Id; axis: 'row' | 'column'; at: number; count: number; px: number | null }
  | { op: 'sheet';   do: 'add' | 'remove' | 'rename' | 'reorder'; id: Id; name?: string; to?: number }
  | { op: 'script';  id: Id; source: string | null };

type Source = { text: string; dialect: string };      // what the person wrote, kept exactly
type Transaction = { id: string; by: 'user' | 'api' | 'macro' | 'extension'; label: string; ops: Op[] };
```

- A transaction applies fully or not at all, and is one undo step.
- Operations are deterministic. Time and random numbers are inputs recorded in the transaction.
- Sheets, columns and rows have permanent ids. Row ids are stored as runs, so a million untouched rows cost almost nothing. Formulas still refer to rows by position.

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
  features: { macros: false, tabs: false, line: true, buttons: true, filter: true, extensions: ['excel'] },
  readOnly: false,
  region: 'de-DE',                        // default: the browser's
  services: {                                                  // see section 8
    orders: { url: 'https://api.example.com/orders', headers: async () => ({ /* sign-in token */ }) },
  },
  offline: 'queue',                       // or 'block': submitting needs a connection
  css: '/* iframe mode only; see 7.3 */',
  functions: { convert: { args: ['number', 'text'], gives: 'number', run: async (n, to) => 0 } },
  actions:   [{ name: 'Send to payroll', run: g => {} }],      // appears in Do…
});

await g.get('b2');                        // value
await g.read('Orders.price');             // whole column
await g.set('b2', 12);                    // a value; never parsed as typed text
await g.type('b2', '= price * 2');        // exactly as if a person typed it
await g.apply({ label: 'Import', ops });  // transaction
const stop = g.on('change', tx => {});    // also: select, problem, ready, save, submit, reply, outbox, dialog
await g.save();                           // book
g.destroy();
```

- All calls are asynchronous and behave the same in all three modes.
- `set` stores data and `type` parses it, so host data can never turn into a formula by accident.
- Host functions may be asynchronous. Their cells show as waiting, and calls are batched.
- In iframe mode each side checks the exact origin of every message. Wildcards are refused.
- The API follows semantic versioning from 1.0. The message protocol carries its own version.

### 7.3 Appearance: styled with CSS

An embedded sheet should look as if it belongs to the app around it. Hosts use the CSS they already know:

```css
grid-let {                                    /* simple: set a few values */
  --font: "Inter"; --size: 15px;
  --ink: #1b1b1b; --paper: #fff; --lines: #e6e6e2; --accent: #d9480f;
  --row-height: 32px; --corner: 8px;
}
grid-let::part(heading) { font-weight: 600; text-transform: uppercase; }   /* precise: style a part */
grid-let::part(money)   { color: darkgreen; font-variant-numeric: tabular-nums; }
@media (prefers-color-scheme: dark) { grid-let { --paper: #1a1a19; --ink: #eee; } }
```

With nothing set, the sheet inherits the host's font. It does not inherit text colour, because light host text on our white paper would vanish. `--ink` and `--paper` are changed together, and we warn in the console when their contrast is too low.

**Parts:** `cell`, `heading`, `row-number`, `total`, `selection`, `problem`, `line`, `button`, `menu`, `dialog`, `field`, and `style-…` for every named style in the book. Names are made safe: "Unit price" becomes `style-unit-price`, so it can't clash with a built-in part.

**Who wins**, weakest first:

1. Gridlet's defaults
2. The host's CSS
3. The book's named styles (Title, Heading, Money, Note, or the user's own)
4. Column and row styles
5. The cell's own style
6. Styles set by a condition, such as "red when below 0"

A host can lock appearance (`features: { styling: false }`), which ignores levels 3 to 6 except number formats. Selection and problem marks always stay visible.

**What people can change** from **Do… → Style**: typeface, size, bold, italic, underline, colour, fill, alignment, wrapping, borders and number format. Changing a named style changes every cell using it.

**How it reaches the canvas.** Canvas ignores CSS, so each distinct style has one hidden element inside the component. The browser applies all CSS rules to it, and we paint from the result. `spikes/css-to-canvas.mjs` confirms this in Chromium: host variables and `::part` rules arrived, later changes were noticed without polling, and making and reading 1,000 different styles took about 19 ms.

The spike also found a trap: **a host's `::part` rule normally beats a style set inside the component**, which would reverse the order above. Levels 3 to 6 must therefore be written with `!important` on the hidden elements; tested, and it works. Firefox and Safari are to be tested in M0.

**Limits and safety**

- Supported properties: `font-*`, `color`, `background-color`, `text-align`, `vertical-align`, `text-decoration`, `text-transform`, `letter-spacing`, `border-*`, `padding`, `white-space`. Others, such as shadows and transforms, have no effect in cells. The line, buttons and menus are ordinary HTML and accept any CSS.
- Web fonts are the host's to load. We repaint when they arrive, and list any missing font in the import report.
- A page's CSS can't cross into an iframe, so iframe mode takes the same CSS as text through the `css` option, limited to the properties above.
- Books store styles as checked data, never as raw CSS, so a file from a stranger can't restyle or load anything in the host.

## 8. Forms, services and offline

### 8.1 Forms

A form is another view of a sheet: one row at a time, one field per column. There is no second data model, so anything true of the sheet is true of the form. **Do… → Make a form** creates one; a host can open straight into it and hide the grid.

**Checks** belong to columns and run as people type, offline too: needed, number between, one of a list, date range, text pattern, or a script. A failed check marks the field with a sentence.

**Buttons** run scripts. *Check* and *Submit* come ready-made, and both can be changed.

### 8.2 Two ways to use a service

| | `call` | `submit` |
|---|---|---|
| For | Looking something up, or a check only the server can do | Handing in an entry |
| Online | Waits for the answer | Sends at once |
| Offline | Fails with "You're offline", which the script can handle | Saved in the outbox and sent later |
| Runs twice? | Never retried by us, unless it is a `GET` | May arrive twice; the server uses its id to ignore repeats |

```
        ┌─ problem ◄─ mark the field ◄──────────────┐
        ▼                                           │ 422
 Fill in ─► Check here ─► Outbox (on device) ─► Your service ─► Accepted: update the row
                              ▲      │ no connection, or 5xx
                              └──────┘ try again, waiting longer each time
```

### 8.3 Submitting

```
POST /orders/new          Idempotency-Key: 7f3c…
{ "id": "7f3c…", "form": "Orders", "formVersion": 4, "savedAt": "2026-12-28T10:15:00Z",
  "rows": [ { "id": "r81", "values": { "item": "Lemonade", "quantity": 12 } } ] }

200  { "rows": [ { "id": "r81", "values": { "status": "accepted" } } ] }
422  { "problems": [ { "row": "r81", "field": "quantity", "message": "Only 8 left." } ] }
```

| Reply | What happens |
|---|---|
| 2xx | Marked sent; returned values are written into the row |
| 422 | Fields are marked; the person fixes and resubmits |
| 409 | "Someone changed this first", showing both versions to choose from |
| 401 or 403 | Queue pauses until the person signs in again |
| 408, 429, 5xx or no connection | Tried again, honouring `Retry-After` |
| Any other 4xx | Stops and shows the entry as needing help. Never dropped |

- Entries leave in the order they were made. One that needs fixing doesn't hold up unrelated rows.
- Each entry shows one state: *waiting*, *sending*, *sent* or *needs fixing*. The line shows "3 waiting to send".
- Undo takes back an entry that is still waiting. After it has been sent, only the service can cancel it.
- An entry keeps the form version it was made with, so the service can handle older ones.

### 8.4 Working modes

Release 3 has **store and forward** only. The two live modes are a direction, not a design: loading rows, row versions, update messages and undoing a change that came from the server all need specifying first.

| Mode | Behaviour |
|---|---|
| **Store and forward** | The book is on the device. Entries wait in the outbox until there is a connection |
| **Live** | Rows load from the service and each change is sent straight away, with the row's version. Updates from others arrive by server-sent events, or by checking at intervals |
| **Live, then offline** | The last loaded rows stay usable and are marked with their age. Changes go to the outbox |

In live mode, two people changing the same row would give the 409 case above. This is sharing by row, not editing the same cell together.

### 8.5 Limits to plan for

- **Sending needs the page open.** Only some browsers can send in the background, so a closed tab sends when next opened.
- **Browser storage can be cleared** by the user or the browser. We ask for persistent storage and warn when it is refused. An iframe on another site may get none; then the host must hold the outbox through the API.
- **Opening offline** works in standalone mode, which caches itself. An embedded sheet opens offline only if the host app does.
- **Services must allow browser calls** (CORS) from the page's address. Otherwise requests go through the host, which can supply its own `send` function.
- **Checks on the device are a convenience.** The service must check everything again.

### 8.6 Safety

- Sign-in details come from the host when needed. They are never stored in a book, visible to scripts, or written to the outbox.
- A script can reach only services the host named, or web addresses the user allowed. Addresses must be written out in the script, so the permission question can list them.
- HTTPS only, except on `localhost`.
- The outbox isn't encrypted, so it is not suitable for sensitive personal data. The host documentation says so plainly.
- The outbox is kept per signed-in user, and is cleared on `signOut()` after a warning if entries are waiting.

## 9. Extensions

An extension is a manifest plus a lazily loaded module. The core has none enabled by default, and the host can allow, force or forbid each one.

| It can add | Through |
|---|---|
| A formula dialect | Parser and printer to and from the IR |
| Functions | Typed signatures, implemented in Wasm or by the host |
| A file format | `read(bytes) → book + report`, `write(book) → bytes + report` |
| Actions and side panels | Entries in **Do…**; panels are sandboxed frames |
| Themes | CSS limited as in 7.3 |

Extensions change data only through operations, and declare the permissions they need: `sheet`, `web:<host>`, `files`, `clipboard`.

### 9.1 Vendor packs

| Pack | Provides | Known limits |
|---|---|---|
| **Excel** | Saving `.xlsx`, the full function list, exact edge-case behaviour, serial dates, array formulas in `{ }`. *Opening* `.xlsx` is in release 1 (9.2) | VBA isn't run. It is kept in the file untouched if the book is saved as `.xlsm` |
| **Google Sheets** | Sheets dialect and functions; import by link through the host's own sign-in | Apps Script isn't available. `QUERY` comes after the first release |
| **LibreOffice** | `.ods` in and out, OpenFormula dialect | Basic macros aren't run |
| **Apple Numbers** | Through files that Numbers exports as `.xlsx` or CSV | We don't read `.numbers`, which has no published specification |

- With a pack on, the user picks which style formulas are shown in. The stored source keeps its dialect.
- Dialect differences are explicit in the IR. Where vendors treat blanks, text or errors differently, each dialect names the exact step it wants.
- Every import and export ends with a **report** in three groups: kept, changed, and couldn't keep. Nothing is lost without appearing there.
- "Compatible" means a published pass rate on a fixed set of real files, comparing our results with the values the vendor saved in them. We publish the number and don't claim "full compatibility".

### 9.2 Opening Excel files (release 1)

A separately loaded part of the core product, so it costs nothing until someone opens a file.

| Comes in | Doesn't yet, and is listed in the report |
|---|---|
| Values, dates, formulas, sheets, named cells | Charts, pictures, pivot tables, VBA |
| Typeface, size, bold, italic, colours, borders, alignment, number formats | Conditional formats beyond simple comparisons |
| Column widths, frozen rows, merged cells (shown, not editable) | Data checks other than lists and number ranges |

- A formula using a function we don't have keeps Excel's saved answer, marked as "not recalculating", with the formula preserved.
- After opening, every formula is recalculated and compared with the answer saved in the file. Differences are listed.
- The original file is never changed. Until saving to `.xlsx` arrives, work is saved in our format or as CSV, and the person is told so when they open the file.
- Files are untrusted: size and unzip limits apply, and links to outside workbooks are never followed.

## 10. Saving and safety

- A book saves as one JSON document: sheets, columns, sources with dialect, last values, names, styles, scripts, extension data. It has a version, and unknown fields survive a round trip.
- Standalone mode saves to the browser's IndexedDB after each pause in typing, and to files on request. Embedded mode saves nothing by itself, except the outbox when a host turns it on; the host receives `save` events.
- Files from others are untrusted. Their macros stay off until the user allows them, seeing in plain words what they ask for.
- Generated modules are given only their granted imports. A macro without web permission has no function it could call to reach the web.
- Cell text is never inserted as HTML. CSV export offers to neutralise text that other spreadsheets would treat as a formula.
- No telemetry unless the host provides a handler.

## 11. Budgets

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

## 12. Decisions and open questions

**Proposed decisions**, to be confirmed or overturned in review:

| | Decision | Main alternative | Why |
|---|---|---|---|
| D1 | One language for formulas and macros | Separate languages | Learn once; one compiler |
| D2 | Names live in the column header beside the letter; headings typed in row 1 still work | First row is always the heading | Familiar, and names stay reliable |
| D3 | A formula fills one cell; a column rule is offered | Rules are automatic | **Changed in draft 2:** matches what Excel users expect |
| D4 | Core in Rust, shell in TypeScript | All TypeScript, or Zig / AssemblyScript | Mature Wasm tooling and memory safety for untrusted files |
| D5 | Canvas grid with a parallel DOM for accessibility | DOM cells | Scrolling speed; costs extra accessibility work |
| D6 | Formulas and scripts compile to Wasm; only one engine is ever shipped | Ready-made vectorised engine | Asked for, and about 2 times faster (5.1). The alternative is the fallback plan for formulas. For scripts, confirm after the pausing spike |
| D7 | Vendor formulas stay in their own dialect | Convert everything to Patter | Lossless round trips |
| D8 | The core accepts everyday Excel formulas and gives Excel's answers | Excel syntax only in a pack | **New in draft 2:** familiar from the first minute |
| D9 | Hosts style the grid with real CSS, through parts and variables | Theme options in JavaScript | **New in draft 2:** designers already know it, and it follows the host live |
| D10 | Two verbs for services: `call` needs a connection, `submit` is saved and sent when possible | One verb that behaves differently offline | **New in draft 2:** people can tell what will happen |
| D11 | Rows have permanent ids | Rows by position only | **New in draft 2:** late replies must find their row after sorting |
| D12 | **Settled:** our own message format (8.3) is the only one at first | Mapping to existing services | No services exist yet, so new ones are built to it |
| D13 | **Settled:** unsent entries are kept until sent, without encryption or expiry | Encrypt and expire | Forms won't hold sensitive data. Revisit before any that do |
| D14 | **Settled:** design for children, sell to developers | Office workers first | Keeps it simple for everyone |
| D15 | **Settled:** no editing the same cells together, and no live mode, in the first three releases | Build them in now | No services exist yet. Permanent row ids keep both options open |
| D16 | **Settled:** one table per sheet is the normal case | Several tables per sheet | Keeps names simple. Imported extra tables become named regions |
| D17 | **Settled:** three releases | One large version 1 | Something useful ships early |
| D18 | **Settled:** release 1 opens `.xlsx` | Wait for the Excel pack | Excel users can start with their own work |
| D19 | A function name shared with Excel always means the same | Meaning depends on how it's used | No silent wrong answers. Gave us `seek` and `howmany` |
| D20 | **Settled:** release 1 is for children and developers | Office workers first | Decides which features matter most (section 1) |

**Open questions**, each with our recommendation:

| | Question | Recommendation |
|---|---|---|
| Q0 | Should scripts move into release 1 and opening Excel files into release 2? | Yes: buttons and small programs suit children and developers better than Excel files do. Until decided, D17 and D18 stand |
| Q2 | Is 0.1 + 0.2 shown and compared as 0.3? | Yes: 64-bit floats, compared at 15 digits, which vendor packs need. True decimals would be cleaner but break compatibility |
| Q5 | Pause macros with our own state machines, or the browser's JS Promise Integration? | Our own, unless M0 shows support on every browser we target |
| Q6 | Translate the language's keywords? | Not at first, but keep keywords in a table so it stays possible |
| Q7 | Licence, and is any part paid? | Yours to decide before release 1, when the API becomes public |
| Q8 | Which browsers and versions? | Current and previous two major versions of Chrome, Edge, Firefox and Safari |
