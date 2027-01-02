# Gridlet: design specification

**Draft 4, for review round 1.** The product itself isn't built. Draft 4 takes in five more risk tests, an architecture review and a trial build by an agent that could ask no questions.
**Prefer pictures?** Open [pictures.html](pictures.html) for mock-ups and diagrams. Open [mockup.html](mockup.html) to try it: throwaway code with sample data and pretend services.
Read with [LANGUAGE.md](LANGUAGE.md) and [ROADMAP.md](ROADMAP.md).

## 1. What we are making

A spreadsheet that someone new to spreadsheets can use, that feels instant, and that other applications can embed. It works alone in a browser tab or inside a host app through an API. Everyday Excel habits work from the start. Vendor files and rarer vendor features come from optional extensions.

**Principles, in priority order.** When two conflict, the higher one wins.

1. **A nine-year-old can use it.** Plain words, few controls, nothing breaks for good.
2. **It never feels slow.** Response time is a requirement with tests, not a later task.
3. **It never guesses or loses data silently.** It asks, or it says what it did and offers undo. Following a settled Excel habit, such as treating "12" in a text cell as a number, isn't guessing.
4. **It is a good guest.** Small, isolated, and controlled by its host.
5. **Familiar first, better when you want it.** What an Excel user types by habit works. Easier ways are offered, never forced.

**Releases** (ROADMAP section 1): **1** the sheet, embedding and scripts; **2** Excel files, opened and saved, as an add-on that loads when needed (built, 9.2); **3** forms and offline sending, as an add-on (form, checks and outbox built, section 8). This document describes all three.

**Who release 1 is for: people new to spreadsheets, many of them over 65, and developers.** (Until January 2027: children and developers.) Our working picture of day one, to be checked in review round 1:

| | Day one | So release 1 must |
|---|---|---|
| **Newcomer** | Opens a page, makes the text larger, makes a list with a total, adds a button that does something, comes back tomorrow and it's still there | Work with no account, no setup, and by touch; let a first script be recorded, not written |
| **Developer** | Pastes a few lines, sees a working sheet in their app, loads their data, listens for changes, and adds a button that calls their service | Have a small API, runnable examples, and look right with only CSS |

The product itself collects nothing about people: no tracking, no adverts, no accounts, and no network requests except those the host or a script asks for. Office habits still work, but don't decide priorities.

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
| Long notes squeezed into cells | Columns shown **beside the sheet**, as headings and text about the selected row ([how](NEXT.md#beside-the-sheet)). On a phone they are a bar below |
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
- A form is opened from **Do…**, **Fill in as a form**. It gets a button only if someone adds one.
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
| Drag the selection's corner | With a mouse: continues a pattern (1, 2, 3 or Mon, Tue) or copies. On touch: selects more cells; **Fill the rest from the start** is in the menu |
| Drag, Shift+click, or Ctrl/Cmd+click; by keyboard, Shift+arrows, then Shift+F8 to add another area | Selects several cells, columns or rows, next to each other or not. On touch: **Do… → Select several cells** |
| Style, clear or change with several selected | Applies to all of them, as one undo step |
| Type with several selected | Enter changes one cell and offers "*Change all 6 selected*". Ctrl/Cmd+Enter changes all at once |
| Tap the small arrow in a heading | Sort, or **filter**: tick values, or "more than 10", "contains", "is blank". Hidden rows leave a visible gap in the row numbers, and the line says "12 of 80 rows. *Show all*". Style, clear, fill, paste and delete then touch **only the rows you can see**. Formulas such as `sum` still count hidden rows, as in Excel. The filter is applied again when asked, not while typing |
| **Do… → Keep rows 1 to 3 in view**, or columns A to B | They stay while the rest scrolls, up to the selected cell. Rows of headings stay by themselves. At most 60% of the room is used, so that something is left to scroll |
| **Do… → Search this sheet** | Shows only the rows for which several conditions are true: lines such as *price*, *is less than*, *5*, joined by "all of these" or "any of these", with groups inside groups. Underneath it is a formula, such as `item contains "tea" and (price < 5 or sold is yes)`, which can be typed instead. It works together with the filters in the headings, can be undone, and is kept in the book. A blank is never found by "is less than 5" |
| **Do… → Hide row numbers and column letters**, or column names | For a sheet that is just a table |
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
- **Their files open.** CSV (section 9.5), and `.xlsx` with an add-on (section 9.2).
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
| CSV | Decimal mark, separator and order of dates are detected. The first rows are shown before the file is opened, and all of it can be corrected there. What can't be known from the file, such as `03/04/2026`, is asked |
| Sorting text | The region's alphabet |

Two people with different regions see the same book, each in their own format. Right-to-left text displays correctly; a mirrored right-to-left sheet comes later.

### 3.7 Touch and accessibility

- WCAG 2.2 AA. Every action works by keyboard, touch and screen reader.
- The grid is made of real page elements (`role="grid"`) for the cells in view, with their true row and column numbers, plus announcements of selection, edits and problems.
- **Keyboard focus stays in one text box** placed over the active cell, which names that cell with `aria-activedescendant`. This is what lets Japanese, Chinese and Korean input start straight from a cell. Clicking elsewhere mid-word finishes the word in its own cell.
- The active cell's element is never reused for another row while scrolling, or screen readers rename it.
- A correct accessibility tree isn't proof. People test with NVDA, VoiceOver and TalkBack (roadmap M0).
- Touch targets are at least 44 px: on touch screens rows are never shorter than that, whatever `--row-height` says. Colour is never the only signal. Honours reduced motion and browser zoom.

## 4. Architecture

```
 Host app ── API ──┐
                   │ main thread (TypeScript)            │ worker
 ┌─────────────────▼───────────────────┐  ops ───────►  ┌▼──────────────────────────────┐
 │ Shell: grid, line, Do…,             │                │ Core (Rust → Wasm)            │
 │ cell editor                         │  ◄── views     │  store · graph · undo         │
 │ Journal: snapshot + ops since       │  ◄── events    │  parser → IR → Wasm codegen   │
 └─────────────────────────────────────┘                │ Generated modules             │
                                                        │ Extensions (Wasm)             │
                                                        └───────────────────────────────┘
```

**The core owns the truth.** The shell sends operations and receives *views*: display-ready text and styles for the visible window plus a margin. The shell never computes a cell value.

**Everything runs in a worker** so a heavy calculation can't freeze typing or scrolling. We do not use `SharedArrayBuffer`: it needs cross-origin isolation headers that embedding pages rarely have. Views travel as transferable buffers.

**Typing is echoed locally.** The shell shows typed text at once and replaces it when the core answers.

**The journal** is the last snapshot, including undo history, plus every operation, undo and redo since. If the worker crashes or must be killed, a new one is started from the journal, so no committed work is lost. If the same operation crashes it twice, that operation is set aside and the person is told what was left out.

**Cells are page elements, not a canvas** (D5). Only the visible cells plus a margin exist, and they are reused while scrolling. A tall sheet exceeds the browser's maximum height, so the scrollbar is scaled. While scrolling fast, row numbers and placeholders appear at once and contents follow.

`spikes/worker-roundtrip.mjs` tested the worker split with a canvas grid; the split itself is what matters here. Median ms of work, headless Chromium:

| | Laptop | Slowed 4 times, sharp screen |
|---|---|---|
| Echo a typed letter | 0.6 | 2.2 |
| Commit, recalculate a simple 100,000-row column, redraw | 5 to 7 | 34 |
| Scroll 20 rows | 3 to 5 | 26, about 30 frames a second |

A busy worker did not delay typing. The slow case, typical of school tablets, needs work: fewer cells in the margin while moving, and styles applied after scrolling stops.

### 4.1 Data store

- A sheet is a set of columns. A column is a list of 1,024-row chunks, allocated only when used.
- A cell is a 1-byte type tag and an 8-byte payload, in separate arrays. Typed and loaded text is interned, with the payload holding its id. Each string also has a second id that ignores capitals, for comparing. **Computed text is not interned until something needs to compare it**: interning made joining names about 8 times slower.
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

- With numbers, compiling formulas wins by **about 2 times** over a good ready-made engine and 5 to 19 times over closures. The earlier "25 times" compared against a weak rival.
- Both fast options are far inside our budgets, so for formulas the choice is not about survival. We keep compiling because it was asked for, it is fastest, and scripts need the same compiler.
- **If code generation runs late, the ready-made engine is the fallback plan** for release 1. It is also WebAssembly, uses the same IR and memory layout, and could be replaced later. It would be a substitute, never a second engine shipped alongside (D6).
- Not yet measured: Firefox, Safari and phones (roadmap M0).

**Text** (`spikes/wasm-text.mjs`, 1M rows, ms). Here compiling helps less, and not at all for lookups:

| | Compiled | Ready-made engine | JavaScript |
|---|---|---|---|
| Join first and last name | 17 | 24 | 144 |
| `if status = "paid" then price else 0` | 7.6 | 13 | 11 to 14 |
| Exact lookup in 10,000 rows | 4 to 7 | 5 | 24 to 40 |

**Pausing scripts** (`spikes/script-pausing.mjs`, 100,000 rows, ms). Our own state machines ran in 0.7, the browser's built-in pausing in 0.7, and a small JavaScript interpreter in 8.5. A pause and resume costs well under a thousandth of a millisecond. Runaway scripts stopped at the 100 ms limit, and cancelling while paused left nothing stuck. Running line by line, and undoing a failed script even after a pause, also work (`spikes/script-stepping.mjs`). **While a script runs or waits, only it changes the sheet**, so undoing it can't erase what someone typed. Scripts must give way to the worker's message queue when they pause, or **Stop** never arrives.

### 5.2 The main constraint: host security policy

WebAssembly is blocked where a page's Content Security Policy has a `script-src` without `'wasm-unsafe-eval'`. We tested a host page with `script-src 'self'`:

| Where our code runs | Result |
|---|---|
| In the page | Blocked |
| In a worker served with the same policy | Blocked |
| In a worker whose own response has no such policy | Works |
| In an iframe from another origin | Works |

This supports running in a worker and offering an iframe mode. **If WebAssembly is missing or blocked, Gridlet runs as JavaScript.** It is the same engine, translated when we build, so the answers are the same; formulas run about 10 times slower. Browsers download `gridlet_core.js` and `gridlet-fallback.js` only when they need them. `grid.engine` says which one is running.

## 6. Operations

Every change, from the interface, the API, a macro or an extension, is one of these. This gives one path for undo, events, permissions, the journal and later collaboration.

There are 21: `set` `clear` `style` `rule` `total` `name` `insert` `delete` `move` `sort` `filter` `freeze` `headings` `size` `sheet` `looks` (named styles) `when` (conditional styles) `check` `button` `script` `setting`.

**Their exact types and effects are in [contracts/c1-operations.md](../contracts/c1-operations.md)**, along with the messages between the screen and the core. The contracts are the detail; this page is the reasoning.

- A transaction applies fully or not at all, and is one undo step.
- **Every saved field of a book is changed by some operation.** A test walks the saved format and fails if one isn't.
- Operations are deterministic. New ids, the time, the random seed and the resulting order of a sort are recorded in the transaction, never worked out again on replay.
- Sheets, columns and rows have permanent ids, never reused. Row ids are stored as runs, so a million untouched rows cost almost nothing. Formulas still refer to rows by position.
- `Source.text` is kept as typed, except that a structural change rewrites the references inside it, and nothing else. It is stored in the neutral form (3.6).

### 6.1 What happens to references and rules

| Action | References in formulas | Column rules and typed-over cells |
|---|---|---|
| Insert rows or columns | Shift to follow their cells; a range grows if the insertion is inside it | New rows get the rule |
| Delete | Shift; a range shrinks; a reference to a deleted cell becomes a problem | Exceptions in deleted rows go too |
| Move cells | References to the moved cells follow them. References to overwritten cells see the new content | The moved content becomes an exception |
| Copy, fill | Relative parts shift, `$` parts don't | Copied content becomes an exception |
| Sort | Whole table rows move with their ids. A formula's references to its own row go with it; all others keep their positions | Exceptions travel with their row |
| Filter, freeze | None | None |
| Undo | Exactly as before, including ids | Exactly as before |

- **Sorting always moves whole rows**, never part of one. Headings and the total row stay. Values are compared after calculation, blanks go last, equal rows keep their order. Sorting is refused with a sentence while a sorted column is waiting for an answer.
- Typing over a rule cell, or emptying it by typing, makes an exception. **Clear** removes the exception and the rule fills the cell again. A new rule never erases what people typed.
- Scripts hold addresses as text, so inserting rows doesn't rewrite them. The editor suggests column names instead.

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
  style: 'friendly',                      // or 'professional'; see 7.4
  region: 'de-DE',                        // default: the browser's
  rowKey: 'orderId',                      // your own id for each row; see below
  assetBase: '/gridlet/',                 // where you host our files
  signal,                                 // AbortSignal: cancels loading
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
await g.set({ key: 'A-1042', column: 'price' }, 12);   // the same row, wherever it is now
await g.type('b2', '= price * 2');        // exactly as if a person typed it
await g.apply({ label: 'Import', ops });  // transaction
const stop = g.on('change', tx => {});    // also: select, problem, ready, save, submit, reply, outbox, dialog
await g.load(book);                       // replaces the book
await g.save();                           // book
await g.destroy();                        // finishes pending changes, then frees everything
```

- **Match changes to your records by key, not position.** With `rowKey`, `change` carries `cells: [{ key, column, before, after }]` and `by`, which says whether it was the user, your own code, a script or an undo. Positions can be stale by the time an answer comes back.
- `dialog` fires when a script opens a dialog. To show it yourself, call `const acts = d.take(show)` before your handler returns. `show` gets the dialog again after each change, and `null` when it is over. Then say what the person did with `acts.change(field, values)`, `acts.press(button, values)` or `acts.close()`.
- **Cells can be locked:** select them, then **Do… → Lock these cells**, or `{ op: 'style', at, style: { locked: true } }`. They turn grey, and a person can't change them until they are unlocked. On a locked sheet it is the other way round: only cells with `locked: false` can be filled in.
- **A sheet can be locked:** `apply({ ops: [{ op: 'lock', sheet: 's2', on: true }] })`, or `locked: true` on a sheet in the book. Then people only read it, and only scripts and your own calls write there. A step that wrote there can't be undone. `user` in the options is what `user()` gives in scripts. To change who is signed in: `outbox.signOut()`, `save()`, `destroy()`, and create it again with the new `user`.
- **Titles and addresses are separate choices:**

  | | Row numbers and column letters | No addresses (`addresses: false`) |
  |---|---|---|
  | **Column names** | The usual sheet | A plain table |
  | **No names** (`titles: false`) | A plain grid | Cells only |

  `line: false` leaves out the line on top. On the element: `no-addresses`, `no-titles`, `no-line`, `no-search`. `show: 'A1:C8'`, or a name, shows only that part: nothing outside it can be selected, and what would reach beyond it isn't offered. The whole book is still there, so it keeps nothing secret. Rows that stay in view are part of the book: `{ op: 'freeze', sheet, rows, cols }`.
- `await g.run('sort Orders by day')` runs a few lines of script once, without keeping them: one step to undo, and nothing changed if something is wrong, which it says in a sentence with the line. Questions appear as usual. With `view: null` there is nobody to ask: what it tells comes back as `said`, and asking, calling, sending and waiting are refused (`needs_view`). So a copy is a safe place to try a script out. `sheet` says which sheet it is about.
- `await g.search('price > 5 and item contains "tea"', 'Orders')` shows only those rows, and `g.search(null)` all of them. It works in a read-only sheet too. A search that can't work is refused with a sentence. `search: false` leaves the window out of **Do…**.
- `save` fires after each committed change, at most once a second, with a function that returns the book.
- Errors have fixed codes as well as sentences. `destroy()` is safe to call before creation has finished.
- **You host our files** beside your own, as browsers refuse workers from another site. Nothing is ever fetched from us, including the Excel reader.
- All calls are asynchronous and behave the same in all three modes.
- `set` stores data and `type` parses it, so host data can never turn into a formula by accident.
- Host functions may be asynchronous. Their cells show as waiting, and calls are batched.
- **A book marked untrusted** (anything opened from a file, or loaded with `trusted: false`) can't call host functions or actions until they are allowed. Scripts can run a host action only if it is declared with `scripts: true`.
- In iframe mode the two sides check exact origins once, then talk over a private `MessageChannel`. Wildcards are refused, and sandboxed frames without an origin must be given a one-time token.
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

**How it reaches the cells.** Cells are ordinary elements inside the component, so variables and `::part` rules apply directly and update live. No copying of styles is needed.

`spikes/css-to-canvas.mjs` found a trap that still applies: **a host's `::part` rule normally beats a style set inside the component**, which would reverse the order above. Levels 3 to 6 are therefore written with `!important`; tested in Chromium, and it works. High-contrast mode works because the browser recolours the cells itself.

**Limits and safety**

- Supported properties: `font-*`, `color`, `background-color`, `text-align`, `vertical-align`, `text-decoration`, `text-transform`, `letter-spacing`, `border-*`, `padding`, `white-space`. Others, such as shadows and transforms, are unsupported in cells and may break scrolling. The line, buttons and menus are ordinary HTML and accept any CSS.
- Web fonts are the host's to load. The browser redraws when they arrive, and we list any missing font in the import report.
- A page's CSS can't cross into an iframe, so iframe mode takes the same CSS as text through the `css` option, limited to the properties above.
- Books store styles as checked data, never as raw CSS, so a file from a stranger can't restyle or load anything in the host.

### 7.4 Professional style (built, optional)

Embedded sheets will mostly be used at work. `style: 'professional'`, or `<grid-let professional>`, changes only how it looks:

| | Friendly (default) | Professional |
|---|---|---|
| Colour | Yellow accent | Blue accent, grey band behind headings and numbers |
| Size with a mouse | 15 px letters, 36 px rows | 13 px letters, 28 px rows |
| Touch | 44 px | 44 px |
| Selection | Black frame, yellow tint | Blue frame, pale blue tint |
| Script buttons | Filled | Outlined |
| The button for everything | **Do…** | **Actions** |
| Scripts | In the sheet's typeface | In a typeface for code |
| Form questions | As the columns are called | With a capital |

Your own CSS still wins over either. Besides the values in 7.3 there are:

| | |
|---|---|
| `--on-accent`, `--soft`, `--bad` | Letters on the accent; quieter letters; problems |
| `--head`, `--field`, `--frame` | The band of the headings; edges of fields; the frame of the selection |
| `--round`, `--wide` | Corners of buttons and fields, and of dialogs |
| `--strength` | How strong the tint of a selection is, such as `10%` |
| `--say`, `--press` | Letters and the height of buttons in dialogs |

**It never changes** answers, formulas, scripts, the file, undo, permissions, privacy or accessibility. It is one list of values and a few rules, not a second product.

*Not built:* familiar codes such as `#VALUE!` in place of sentences, Excel's function names first, and recently used actions first.

## 8. Forms, services and offline

**Built, as the add-on `gridlet-forms.js` (12 KB), off unless the host switches it on:** the form (8.1), checks, the outbox (8.3), and the host's calls. `submit`, `check` and `mark` in scripts, `on check of …` and `on reply from …` are built too. `call` in scripts needs no add-on. **Not built yet:** the live modes; a standalone app that opens offline.

```js
createGridlet(element, {
  extensions: ['forms'], user: 'ann',
  services: { orders: { url: '/orders/new', headers: async () => ({ Authorization: await token() }) } },
  forms: { Orders: { service: 'orders', version: 4, given: ['status'], only: true } },
});
grid.openForm('Orders');  grid.submit('Orders!2:4');  grid.outbox.list();  grid.on('outbox', counts => …);
```

### 8.1 Forms

A form is another view of a sheet: one row at a time, one field per column. There is no second data model, so anything true of the sheet is true of the form. **Do… → Fill in as a form** shows any sheet this way, so there is nothing to make first; a host can open straight into it and hide the grid (`only`). Fields are the sheet's own cells: rules work as people type, and a half-filled row is still there after a reload.

**Checks** belong to columns and run as people type, offline too: needed, number between, one of a list, date range, text pattern, or a script. A failed check marks the field with a sentence.

**Submit** checks everything and saves the entry. The host says which service a sheet's entries go to. A script can add checks of its own with `on check of …`, or submit rows itself, to that service or another.

### 8.2 Two ways to use a service

| | `call` | `submit` |
|---|---|---|
| For | Looking something up, or a check only the server can do | Handing in an entry |
| Online | Waits for the answer | Sends at once |
| Offline | Fails with "You're offline", which the script can handle | Saved in the outbox and sent later |
| Runs twice? | Never retried by us, unless it is a `GET`, but **browsers can resend a request themselves**. So every `call` also carries an `Idempotency-Key` | May arrive twice; the server uses its id to ignore repeats |

```
        ┌─ problem ◄─ mark the field ◄──────────────┐
        ▼                                           │ 422
 Fill in ─► Check here ─► Outbox (on device) ─► Your service ─► Accepted: update the row
                              ▲      │ no connection, or 5xx
                              └──────┘ try again, waiting longer each time
```

#### Looking through earlier entries (built, off by default)

`browse: true` for a form adds **Earlier entries**: a list, the latest first, with a search box.

- **Where the entries are rows of the sheet**, choosing one opens it in the form.
- **With `mode: 'collect'`** nothing stays on the device, so they come from the service, to read only: `GET <url>?find=<text>&before=<where>` gives `{ "rows": [{ "values": { "name": "Ann" }, "came": 1767225600000 }], "next": 120 }`. `next` is where to go on, or `null` at the end; a part may be empty. What was searched for is in the address, so a service shouldn't keep a log of those.
- **Without it**, a form that stands alone (`only`) shows only new entries and the one being made.
- **With our small server**, the owner switches it on for each form. Everyone with the link then sees every answer, but no photos, and the page says so first.

### 8.3 Submitting

```
POST /orders/new          Idempotency-Key: 7f3c…
{ "id": "7f3c…", "book": "51b0…", "form": "Orders", "formVersion": 4, "savedAt": "2026-12-28T10:15:00+01:00",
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
| 2xx with a page that isn't JSON | Not taken as an answer: it may be a sign-in page. Shown as needing help; trying again uses the same key |
| A redirect | Not followed, because the request could change on the way. Shown as needing help |
| Any other 4xx | Stops and shows the entry as needing help. Never dropped |

- Entries leave in the order they were made. One that needs fixing doesn't hold up unrelated rows.
- Each entry shows one state: *waiting*, *sending*, *sent* or *needs fixing*. The line shows "3 waiting to send".
- **Undo takes back an entry only before the first attempt to send it.** After that the service may already have it, even if no reply came, so only the service can cancel it.
- "Saved" appears only when the device confirms the write is complete. If storage is full, blocked or missing, it never appears, and the person is told.
- `book` is a random name for this book on this device, so `book` and a row's `id` together name a row everywhere. Sending "mine" after a 409 adds `"replace": true`.
- Dates go as `2027-01-05`, or `2027-01-05T14:30:00`, by the clock on the wall.
- Values in a reply can only reach the rows that were sent, and never a rule.
- The key is stored before sending and reused on every attempt. A corrected entry gets a new key.
- Only one tab sends at a time. After a restart, entries left as *sending* go back to *waiting*.
- **The service must** store the key and the result together, and keep keys longer than an entry could wait.

`spikes/outbox-crash.mjs` tested this in Chromium with random disconnections, lost replies, closed pages and killed browsers: of 1,003 entries, none was lost and none took effect twice. The outbox as built is tested the same way by `shell/test/forms/crash.mjs`, through the whole sheet (results in ROADMAP, M6). A real power cut, other browsers and phones are untested.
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
- **Browser storage can be cleared** by the user or the browser. We ask for persistent storage and warn when it is refused. Entries made in a private window vanish when it closes. An iframe on another site gets a separate outbox, or none; then entries stay in memory, and the person is told to keep the page open until they are sent.
- **Opening offline** works in standalone mode, which caches itself. An embedded sheet opens offline only if the host app does.
- **Services must allow browser calls** (CORS) from the page's address. Otherwise requests go through the host, which can supply its own `send` function.
- **Checks on the device are a convenience.** The service must check everything again.

### 8.6 Safety

- Sign-in details come from the host when needed. They are never stored in a book, visible to scripts, or written to the outbox.
- A script can reach only services the host named, or web addresses the user allowed. The host lists other sites in `sites`, or sets `sites: 'ask'` to have the person asked about each site once. Without `sites` there are none, so in an embedded sheet nobody is asked to judge a web address.
- HTTPS only, except on `localhost`. A `call` never follows a redirect, and to a site that isn't one of the host's services it sends no cookies and no sign-in details.
- The outbox isn't encrypted, so it is not suitable for sensitive personal data. The host documentation says so plainly.
- The outbox is kept per signed-in user, and is cleared on `signOut()` after a warning if entries are waiting.

### 8.6b Questions (built, optional)

**Off unless the host asks for it:** `extensions: ['questions']`, which brings forms too. Without it nothing changes: a form shows every column, the rules stay in the book unread, and nothing extra is fetched. With it, a column only behaves differently once it has been given a rule. The code is `gridlet-questions.js` (1 KB) and the second part of the engine, which sheets with scripts fetch anyway.

People set these in **Check what goes in…**, under **More about this question**. In a book they are checks of the column:

| In the window | In the book | What it does |
|---|---|---|
| Ask it only if | `{ check: 'show', when }` | Otherwise the form leaves it out, and none of the column's checks count. The sheet keeps the answer, but it isn't sent |
| It must be filled in if | `{ check: 'needed', when }` | |
| It can be changed only if | `{ check: 'change', when }` | Otherwise people can only read it, in the form and in the grid. Buttons, scripts and the host may still change it |
| One of a column in another sheet | `{ check: 'from', sheet, column }` | A list to choose from, up to 10,000 rows |
| What the form asks, Help under the question | `{ check: 'question', text, help }` | Entries still use the column's name |

- `when` is a formula, such as `{ text: 'state is "approved"', dialect: 'patter' }`. A name is that column in the same row. If it has a problem the question is asked, isn't needed and can be changed, so nothing disappears by mistake.
- Rules read what the sheet holds, hidden answers included. A question that depends on a hidden one should repeat its condition.
- In a new row other cells are still blank, so `state is "draft"` is no. Write `state is "draft" or isblank(state)` where a new row should be open.
- It keeps forms tidy. It isn't secrecy: whoever can open the sheet can read everything in it. The service must check entries itself.
- `forms: { Delivery: { one: true } }` is for a sheet with a single row: no paging, and **Done** closes the form.

### 8.7 Next for forms (a direction, not built)

**One question, richer (built, 8.6b, though set in a window and not yet in this text form).** A column can also hold a title, a line of help, a `show if` and choices that come from a column of another sheet:

```
title   What size?
help    Measure across the chest.
show if item is "T-shirt" and quantity > 0
choices Sizes.name
```

- `show if` is one formula in the language people already use, not a script: it is worked out as they type and can be drawn, tested and translated to other formats. Scripts stay for what a formula can't say.
- A hidden question isn't checked and its value isn't sent. What was typed stays in the row, so showing it again loses nothing.

**Photos (built, part of `forms`).** A column can ask for one: **It must be: A photo**, `{ check: 'photo' }`.

- **The device makes it small**: 1,600 pixels on its longest side (`photoSize: 400` for another), turned the right way up, and at most 1 MB. The full picture is never kept or sent.
- Drawing it anew also leaves out what cameras write into a file, such as where it was taken.
- The cell holds only a name, such as `photo-3f9c….jpg`. The picture is on the page until it is handed in, then in the outbox, offline too, until the service has it. After a reload before that it must be added again.
- An entry brings them beside its rows: `"files": { "photo-3f9c….jpg": "<base64 of a JPEG>" }`. With `answers: 'plain'` they go as SurveyJS sends files. All of an entry is 30 MB at most.

**SurveyJS, both ways. Built, as the add-on `gridlet-survey.js` (10 KB), off unless the host asks:** `extensions: ['survey']`, which brings questions and forms too. Our own shape stays the native one, because it carries what sending offline needs.

| | What | Notes |
|---|---|---|
| Answers | `answers: 'plain'` on a service sends one flat object, `{ "item": "Tea", "quantity": 3 }`, as SurveyJS's own results are. Needs only `forms` | The id goes only in the `Idempotency-Key` header, so an endpoint that ignores it can record repeats. One entry at a time. `accept: 'any'` takes every 2xx as accepted, whatever its text says |
| Opening a form | **Do… → Open a SurveyJS form…**, or `openFile`. `text`, `comment`, `dropdown`, `radiogroup`, `checkbox`, `tagbox`, `imagepicker`, `boolean`, `rating` and `expression` become columns; titles, descriptions, simple validators and `visibleIf`, `enableIf`, `requiredIf` become checks. Pages and panels are laid flat, and their conditions go to each question | Everything else is named in a report, as with Excel files: matrices, files, signatures, "Other" boxes, triggers, conditions on a single choice, patterns that look ahead |
| Saving a form | **Do… → Save as a SurveyJS form**, or `saveFile({ as: 'survey', sheet })` | The same set, the other way. Columns that add up a whole column, and script checks, are left out and reported |

- Conditions are translated into Patter, so they are drawn and changed like any other. SurveyJS treats blanks its own way (nothing is less than a blank, and a blank isn't "no"), so a translated condition may start with `not isblank(…) and`.
- A question whose name can't be a column's, such as `q1`, gets another (`q_1`). Entries still use the first, in `question.name`.
- Choosing several: `list.many`. The cell holds them with commas, `Ham, Egg`; a plain entry sends an array.
- **Tested against the real thing.** Random conditions, and 78 forms from SurveyJS's public examples with random answers, are asked of both engines: the same questions must be shown, needed and locked. The public forms aren't ours to include, so only the random ones are in the repository.

**Collecting only. Built**, part of `forms`: `forms: { Visits: { service: 'clinic', mode: 'collect' } }`. For a tablet that people share: one blank form after another, a "Thank you" between them, no sheet behind the form and no way back to earlier entries.

| Where answers could stay | What happens |
|---|---|
| The sheet, its history and the journal | A grid with such a form never keeps its book on the device, even with `keep`, and gives no `save` events. After each entry the book goes back to how it was, history and all. What the host changed meanwhile is put back |
| The outbox | Holds the entry until the service accepts it (it must, to send it later). Then the whole record is deleted, with the service's remarks |
| The screen | Fields are removed as soon as the entry is saved. **Start again** clears a form that someone left, after asking. Left alone, it clears itself |

- **Clearing itself:** after `clearAfter` minutes without a touch (5; `false` for never). For the last `clearWarning` seconds (30, and at most half the time) it asks "Are you still there?", and any tap or key keeps everything. It goes by the clock, so a tablet that slept past the time clears as it wakes. An entry that needed fixing stays in the outbox. "Thank you" goes back to a blank form after the same time, without asking.
- An entry the service wants changed (422) comes back at once if the person is still there. If someone else is typing by then, the form shows "1 needs fixing" instead, and whoever looks after the tablet opens it. So that entry's answers can be seen until it is fixed or dropped.
- A half-filled form doesn't survive a reload. Elsewhere it does; here that would leave it on the device.
- Rows get random ids, because the same blank row is used over and over. `on reply from …` doesn't run, as there is no row to put anything in, and a 409 needs someone to look.
- **Limits:** a browser deletes from its database, but bytes may stay on the disk until it tidies up, as with anything it stores. Host pages see entries in `change` events, and what they do with them is theirs. This guides people; it isn't security. The service must refuse changes itself.

**A small server, optional.** Nothing in Gridlet needs it. One program that a school or company can run itself, also the reference for C6.

| It does | How |
|---|---|
| Receives forms (built) | Checks every entry again with the same engine, in a thread that is ended after 5 seconds. Keeps the entry and its key in one step, on disk before it answers |
| Shares a form (built) | A link that opens in collecting mode. Only the questions go out, and the parts of other sheets that they need, which the owner is told of first. Answers already in the sheet and scripts stay behind. Photos are kept beside the entry, after a look that they are JPEGs |
| Shares a sheet (built) | A link to a copy as it was then, read-only, which others can keep a copy of. One sheet or the whole file. The link is long and random, can end by date and can be withdrawn. Scripts and buttons are left out |
| Passes entries on (built for Google Sheets) | From its own queue on the disk. Each batch carries a mark that Google takes only once, and goes in whole or not at all, so nothing arrives twice. Microsoft 365 comes later |
| Tells by mail (built) | How many entries came, never what they say. At once, or at most once an hour or a day |

- Anyone with a link can open it, so sharing says so in plain words, and sharing is off unless the host allows it.
- Google and Microsoft sign-ins live on the server, never in a book or a page.
- **One way first:** new entries are added to the other sheet and never changed. Two-way sync must settle who wins, deleted rows, moved columns and formulas, so it waits until people ask for it with real examples.
- Running such a server for others is a different business: accounts, people's data, abuse and taking things down. Not decided (Q9).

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
| **Excel** | The full function list, exact edge-case behaviour, serial dates, array formulas in `{ }`. Opening and saving `.xlsx` is built (9.2) | VBA isn't run. It is kept in the file untouched if the book is saved as `.xlsm` |
| **Google Sheets** | Sheets dialect and functions; import by link through the host's own sign-in | Apps Script isn't available. `QUERY` comes after the first release |
| **LibreOffice** | `.ods` in and out, OpenFormula dialect | Basic macros aren't run |
| **Apple Numbers** | Through files that Numbers exports as `.xlsx` or CSV | We don't read `.numbers`, which has no published specification |

- With a pack on, the user picks which style formulas are shown in. The stored source keeps its dialect.
- Dialect differences are explicit in the IR. Where vendors treat blanks, text or errors differently, each dialect names the exact step it wants.
- Every import and export ends with a **report** in three groups: kept, changed, and couldn't keep. Nothing is lost without appearing there.
- "Compatible" means a published pass rate on a fixed set of real files, comparing our results with the values the vendor saved in them. We publish the number and don't claim "full compatibility".

### 9.2 Excel files (built)

An add-on: `extensions: ['excel']`, or `<grid-let extensions="excel">`. It is one file of 17 KB, `gridlet-excel.js`, fetched the first time someone opens or saves an Excel file. It works in a worker of its own, so a bad file can't stop the page.

```ts
const { summary, changed, left } = await g.openFile(file);   // replaces the book
const { file, changed, left } = await g.saveFile();          // an .xlsx File
```

**Saving** turns column names into a heading row, and our own words into Excel's: `sum(price, where paid is "no")` becomes `SUMIFS(…)`. Where Excel has no match, the answer is saved without its formula, and the report says how many. Formulas and named values that only Excel understands are put back when the file is saved, unless rows, columns or sheets have moved since.

**Not done yet:** marking cells that no longer recalculate, and what depends on them (they are only counted in the report); drop-down lists and simple colour rules; more Excel functions, `SUMPRODUCT` first.

**Opening** in detail:

| Comes in | Doesn't yet, and is listed in the report |
|---|---|
| Values, dates, formulas, sheets, named cells | Charts, pictures, pivot tables, VBA |
| Typeface, size, bold, italic, colours, borders, alignment, number formats | Conditional formats beyond simple comparisons |
| Column widths, frozen rows, merged cells (shown, not editable) | Data checks other than lists and number ranges |

- A formula using a function we don't have keeps Excel's saved answer, marked as "not recalculating", with the formula preserved. If something it depends on changes, it and everything built on it are marked out of date rather than left looking right.
- After opening, every formula is recalculated and compared with the answer saved in the file. Differences are listed.
- The original file is never changed.
- Files are untrusted: size and unzip limits apply, and links to outside workbooks are never followed.

### 9.3 JavaScript scripts

Patter stays the language people meet first. JavaScript is a choice in the script editor, **off unless the host switches it on** (`features: { javascript: true }`).

```js
on('click', 'Change prices', async sheet => {
  const more = await sheet.ask('How much more?', { as: 'number' });
  for (const row of sheet.rows('Stall')) row.price += more;
});
```

| | Rule |
|---|---|
| Same abilities | `ask`, `tell`, `call`, `submit`, rows and cells, with the same names as in Patter. Nothing exists in one language only |
| Same promises | One undo step, nothing kept if it fails, Stop always works, and only the script changes the sheet while it runs |
| Speed | The browser compiles JavaScript itself, so it isn't turned into WebAssembly. Reading and writing cells goes through the core in blocks |
| Isolation | It runs in a worker of its own inside a sandboxed frame without an origin: no page, no cookies, no storage, no network except through `call`. Stop ends the worker |
| Trust | Scripts in a book from someone else never run until allowed, whichever language they use |
| Where it can't run | Pages whose policy forbids both sandboxed frames and `eval`. There the editor says so, and Patter still works |

**To prove first:** that the sandbox holds in Safari and Firefox, and what a round trip to the core costs for 10,000 rows. If it fails, JavaScript stays with the host (`actions`), which already has it.

**Python and SQL** can follow as add-ons in the same way: a file of their own, off unless the host switches them on, under the same rules.

| | Good for | Cost |
|---|---|---|
| **SQL** | Questions across sheets, which are tables already: `select item, sum(price) from Stall group by item`. The answer spills into the sheet. Reading only | A small engine of our own over the column store, or a ready-made one of several hundred KB |
| **Python** | People and agents who know it, and its libraries | The full one is several MB to download and slow to start; a small one leaves the libraries out. Trial needed |

### 9.4 Errors that tools and agents can read

People see one sentence. The console gets the whole story, as text and then as one line of JSON:

```
Gridlet script error: Can't divide by zero.
    in share, line 2
    started by "on click of [Bad]" (script half)
  1 | to share(n)
> 2 |   give 10 / n
  3 | end
Nothing was changed: everything this run had done was taken back.
{"gridlet":"script_error","code":"bad_value","script":"half","handler":"click of [Bad]","errors":[{"line":2,"function":"share",…}]}
```

- **Built:** the above, for Patter scripts.
- **Next:** every call on the way down, the values of the variables at each, and what to try. Values come from people's cells, so they are shown only with `debug: true`.
- **Next:** the same for formulas, failed `call` and `submit` requests, and refused API calls; `g.problems()` lists every problem in the book; `g.run(…)` runs a script and gives back its trace.
- Codes are fixed and wording isn't, so tools should read the JSON.

### 9.5 Gridlet's own files and CSV (built)

An add-on: `extensions: ['files']`. It puts *Open a file…*, *Save a copy* and *Save this sheet as CSV* in **Do…**. The code is `gridlet-files.js`, 9 KB, fetched when first used. A host can call `openFile` and `saveFile`, and give CSV text as `book`, without the extension.

**Ready-made sheets. Built, as the add-on `gridlet-starters.js` (4 KB), off unless the host asks:** `extensions: ['starters']`. It puts *Add a ready-made sheet…* in **Do…**, and a host can call `grid.addStarter(id)`. There are eight: pocket money, chores, times tables and reading for home; shared costs, stock, timesheet and tasks for work.

- Each comes as a new sheet and as one step to undo. Nothing that is there is replaced. A book with one empty sheet gets it on that sheet.
- A second one of the same kind has a number in its name and on its buttons, because a button runs every script that hears its name.
- Dates are counted from today, so nothing looks old.
- They use only what anybody can make by hand: names, rules, totals, colours, checks, buttons and scripts. The tests press every button.

| | Opening | Saving |
|---|---|---|
| **Gridlet** (`.gridlet.json`) | The whole book. Its scripts are off unless the person ticks *Let its scripts run* | The whole book |
| **CSV** | One sheet. What kind of file it is, is found out from its content | One sheet's values, in the neutral form of section 3.6 |

**Reading CSV is more careful than typing**, because nobody sees each cell go by:

- `007`, `+45 1234`, `12E5`, `MAR1`, `3/4`, `1.2.3` and numbers of 16 digits or more stay text. A date needs a year.
- Text that begins with `=` stays text, and the report says how many cells that is.
- The first row becomes column names if it looks like names. If some of them can't be names (`2026`), the row stays a row of headings.
- If all plain numbers in a column have as many decimals, the column shows that many.

**Writing CSV:** if text begins with `=`, `+`, `-` or `@`, the person chooses whether to put a `'` before it, so that another spreadsheet doesn't run it. Opening the file here takes it off again.

## 10. Saving and safety

- A book saves as one JSON document: sheets, columns, sources with dialect, last values, names, styles, scripts, extension data. It has a version, and unknown fields survive a round trip.
- Standalone mode adds each operation to the browser's IndexedDB as it happens, and to files on request. **Only one tab can edit a book**; a second opens it read-only, with "*Edit here instead*".
- The line says "Kept only on this device", with an offer to save a copy to a file. Some browsers delete a site's storage after a period without visits.
- Embedded mode saves nothing by itself, except the outbox when a host turns it on; the host receives `save` events.
- Files from others are untrusted. Their macros stay off until the user allows them, seeing in plain words what they ask for.
- Generated modules are given only their granted imports. A macro without web permission has no function it could call to reach the web.
- Cell text is never inserted as HTML. CSV export offers to neutralise text that other spreadsheets would treat as a formula.
- No telemetry unless the host provides a handler.

## 11. Budgets

**Now:** 266 KB for a sheet (compressed with Brotli). The limits are soft: `shell/budget.mjs` reports the sizes on every change and warns when one is passed, but stops nothing. What not everybody needs is apart and comes when it is needed: the second part of the engine, for scripts, questions and text patterns (`gridlet_scripts.wasm`, 87 KB with its tables of characters), what a running script shows (`gridlet-windows.js`, 6 KB), the script editor (`gridlet-writer.js`, 10 KB), the search window (`gridlet-search.js`, 4 KB) and the add-ons. The second part is cut out of the finished core by `shell/split-core.mjs`, so there is still one engine to write and test. If it can't be fetched, only what needs it is refused, and the sheet goes on.

**Targets, not results.** Reference machines: a mid-range laptop and a mid-range Android phone, to be named in M0. Each becomes an automated test, and a regression over 10% blocks merging, except for the download, which only warns.

| | Laptop | Phone |
|---|---|---|
| Core download, compressed, no extensions (soft) | 270 KB | 270 KB |
| Load to first keystroke, cached | 300 ms | 800 ms |
| Typed letter: our work before the browser paints, 95th percentile | 4 ms | 8 ms |
| Commit to redraw, simple 100,000-row column, 95th percentile | 16 ms | 50 ms |
| Scrolling 1M filled rows | 60 fps | 60 fps, never below 30 |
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
| D5 | Cells are page elements | Canvas with a parallel hidden grid | **Changed in draft 4:** no slower in our Chromium test (`spikes/canvas-a11y.mjs`), and CSS, high contrast and screen readers work directly. Final after timing on a real tablet |
| D6 | Formulas and scripts compile to Wasm; only one engine is ever shipped, with a JavaScript translation of it where Wasm is blocked | Ready-made vectorised engine | Asked for, and up to 2 times faster (5.1). The alternative is the fallback plan for formulas. Pausing scripts tested well |
| D7 | Vendor formulas stay in their own dialect | Convert everything to Patter | Lossless round trips |
| D8 | The core accepts everyday Excel formulas and gives Excel's answers | Excel syntax only in a pack | **New in draft 2:** familiar from the first minute |
| D9 | Hosts style the grid with real CSS, through parts and variables | Theme options in JavaScript | **New in draft 2:** designers already know it, and it follows the host live |
| D10 | Two verbs for services: `call` needs a connection, `submit` is saved and sent when possible | One verb that behaves differently offline | **New in draft 2:** people can tell what will happen |
| D11 | Rows have permanent ids | Rows by position only | **New in draft 2:** late replies must find their row after sorting |
| D12 | **Settled:** our own message format (8.3) is the only one at first | Mapping to existing services | No services exist yet, so new ones are built to it |
| D13 | **Settled:** unsent entries are kept until sent, without encryption or expiry | Encrypt and expire | Forms won't hold sensitive data. Revisit before any that do |
| D14 | **Settled:** design for people new to spreadsheets, sell to developers | Office workers first | Keeps it simple for everyone |
| D15 | **Settled:** no editing the same cells together, and no live mode, in the first three releases | Build them in now | No services exist yet. Permanent row ids keep both options open |
| D16 | **Settled:** one table per sheet is the normal case | Several tables per sheet | Keeps names simple. Imported extra tables become named regions |
| D17 | **Settled:** three releases | One large version 1 | Something useful ships early |
| D18 | **Settled:** scripts are in release 1; opening `.xlsx` is in release 2 | Excel files first | **Changed in draft 4:** buttons and small programs suit newcomers and developers better |
| D19 | A function name shared with Excel always means the same | Meaning depends on how it's used | No silent wrong answers. Gave us `seek` and `howmany` |
| D23 | An optional professional style for embedded sheets | One style for everyone, or two products | Embedded use is mostly at work. Same engine and files, so little to maintain |
| D21 | Scripts pause through our own state machines (was Q5) | The browser's built-in pausing | Same speed, works in older browsers, and paused state can be inspected |
| D22 | Developers address rows by their own key | By position | Late answers can't hit the wrong row |
| D24 | JavaScript as a second scripting language, after Patter, for developers and agents (section 9.3) | Patter only | Asked for. Professionals and agents already know it; nobody sees it unless it is switched on |
| D20 | **Settled:** release 1 is for people new to spreadsheets and developers | Office workers first | Decides which features matter most (section 1) |

**Open questions**, each with our recommendation:

| | Question | Recommendation |
|---|---|---|
| Q2 | Is 0.1 + 0.2 shown and compared as 0.3? | Yes: 64-bit floats, with both sides rounded to 15 digits and then compared, the same way in `is`, sort, filter and `unique`. Still needs checking against Excel's own answers. True decimals would be cleaner but break compatibility |
| Q6 | Translate the language's keywords? | Not at first, but keep keywords in a table so it stays possible |
| Q7 | Licence, and is any part paid? | **Decided:** open source, all of it, under the MIT licence. Parts by others that ship with it are in `THIRD-PARTY.txt` |
| Q9 | Do we run a sharing and forms server for others, or only provide one to run? | Only provide one at first. It serves developers, and leaves people's data and abuse handling with someone who knows the users |
| Q8 | Which browsers and versions? | Name the features we need, and support every version that has them, including iPadOS and Firefox's long-term release. "The last two versions" would cut off school devices. Needs a list of what target schools use |
