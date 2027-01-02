# C1: operations and messages

Types are in [c1-types.json](c1-types.json). This page says what they mean.

## 1. Books

- Every sheet always has **1,048,576 rows and 16,384 columns**. Only those with something in them take space.
- `rowOrder` lists row ids from top to bottom as runs, and always covers every row. A new sheet has one run, `{from: 0, count: 1048576}`, and `nextRow` is 1048576. Columns work the same way with 16384.
- **Ids are never reused.** New ones come from `nextRow` and `nextCol`, which only go up, even after undo.
- `Id` strings for sheets, buttons, scripts and conditional styles are chosen by whoever creates them, up to 40 letters, digits, `-` and `_`.
- In `cells`, a cell is found by row id and column id, not position.
- **Data rows** run from position `headings` to the last row holding any `content`, blank rows between included. If no row from there on holds content, there are none.
- `Style` in a book never holds `null`; in an operation `null` means "remove this". In a named style's own definition, `look` isn't allowed.

**Canonical form**, for saving and comparing: columns, rows and cells that say nothing are left out; `columns`, `rows` and `cells` are in order of position, cells by row then column; runs are as long as possible, so two neighbours that could be one run are one; names and looks are sorted by name ignoring capitals; `hidden` is sorted by row id; other lists keep their order.

**The exact same book** means equal canonical forms, leaving out `last`, `nextRow` and `nextCol`.

## 2. Transactions

- Operations apply in order. If one is refused, the whole transaction is refused and the book is exactly as before.
- An applied transaction is one undo step and clears the redo list. The last 200 steps are kept. Undo or redo with nothing left answers `done` without `tx`, and isn't journalled.
- `now` is days since 1899-12-30, local to the book's user, with the time as a fraction. `seed` starts the random numbers. Both are used for every recalculation this transaction causes.
- Undo restores the exact same book, and recalculates.
- The journal holds every `do`, `undo` and `redo`. Replaying it on the *base* book gives the exact same book **and the same undo history**.
- **The base** is a book plus nothing. To shorten the journal, move the base forward by replaying the oldest entries onto it, but only steps that can no longer be undone or redone. So undo always works after a crash. A book saved to a file has no history: undo starts afresh.
- **Nothing is worked out again on replay.** `ids`, `order` and `hidden` in an operation are results. The core fills them in from a *request* before writing the journal. A host that sends operations itself must fill them in, and they are checked.

## 3. Addresses

- `rows: null` means all rows, and `row` must then be 0. `cols: null` means all columns, and `col` must be 0.
- A range must fit inside the sheet and have at least one row and column. Otherwise: `bad_range`.
- An id or range name that doesn't exist: `unknown`. An unknown look inside a style: `bad_value`.
- If several reasons apply to one operation, the first of these is given: `locked` or `read_only`, `unknown`, `bad_range`, `limit`, `shape`, `bad_name`, `name_taken`, `bad_value`, `not_blank`.

## 4. What each operation does

| Operation | Effect | Refused when |
|---|---|---|
| `set` | Replaces content, keeps style. `cells` has one list per row. See section 5 for `blank` | `shape`: `cells` doesn't match the range. `limit`: more than 1,000,000 cells, or `null` rows or columns |
| `clear` | `content`: removes content **and** exceptions, so a rule fills the cell again. `style`: removes styles stored in the range. `all`: both. Never changes column rules or names | |
| `style` | Merges the given fields. See section 6 | `bad_value`: unknown look, font size outside 1 to 400, colour not `#rrggbb` |
| `rule` | Sets or removes a column's rule. Typed content stays. Removing it leaves its cells blank | |
| `total` | Sets or removes a column's total | |
| `name` | Names or renames; `null` removes the name. For a range, `target.name` is its present name, or `""` for a new one, which needs `at`; giving `at` for an existing one moves it. See section 7 | `bad_name`, `name_taken`; a sheet's name can't be removed: `bad_name` |
| `insert` | New blank rows or columns before `at`. The same number fall off the end. `headings`, `freeze` and named styles don't change; widths, rules, totals, checks, filters, names and styles belong to a column or row id and go with it | `not_blank`: those falling off hold any of these or content. `bad_value`: `ids` aren't exactly the next `count` ids |
| `delete` | Removes them with all they hold. New blank ones, with `ids`, join the end | as `insert` for `ids` |
| `move` | Content and cell styles go to the same shape at `to`; the source becomes blank. The two may overlap | `bad_range`: it doesn't fit. `limit`: as `set` |
| `sort` | Puts **data rows** in the given order. `order` lists exactly the ids of the data rows | `bad_value`: `order` isn't those ids |
| `filter` | Stores or removes the column's condition, and replaces the sheet's whole `hidden` list | `bad_value`: a hidden id isn't a data row |
| `find` | Stores or removes the sheet's search, and replaces the whole `hidden` list as `filter` does | as `filter` |
| `freeze` | Keeps the first rows and columns in view | `bad_range`: more than 1,000 |
| `headings` | How many rows at the top are headings typed in cells | `bad_range`: more than 100 |
| `lock` | `on`: from here on only scripts and the host change what is on the sheet. `locked` is left out of a book where it is off | `locked`: `by` is `user` |
| `size` | Height or width, 4 to 2,000 px. `null` returns to normal | `bad_value` |
| `beside` | These columns are shown as text beside the sheet: `folded` also leaves them out of the grid, `open` doesn't. `null` ends it. The column keeps it, so it moves, goes and comes back with the column | `bad_range`; `limit`: more than 100 at once |
| `sheet` | `add` puts a blank sheet at `to`, or last. `remove`. `reorder` moves it to `to`, counted after taking it out | `add` without a good name: `bad_name`, `name_taken`. Id in use now, or used by a sheet earlier in this journal: `bad_value`. `remove` also removes named ranges and conditional styles on it. Removing the last sheet, or more than 256 sheets: `limit` |
| `looks` | Creates, changes (merges) or removes a named style. Removing one also removes `look` fields using it | |
| `when` | Creates or replaces a conditional style; `style: null` removes it. Later ones win | `bad_value`: `at` or `test` missing when creating |
| `check` | Replaces the column's checks | `bad_value`: the pattern isn't valid. Patterns use the syntax of Rust's `regex` crate and must match the whole text. `needed` with `when`, `from`, `show`, `change` and `question` count only while questions are on, below |
| `button` | Creates, renames, moves (`to`) or removes a button | |
| `script` | Creates, replaces or removes a script. It is stored even if it doesn't parse | `limit`: over 1,000,000 characters |
| `setting` | Book name or region | `bad_value`: a region not in section 11 |

**Locked cells.** `locked` in a style marks cells: `true` is locked, `false` is open, and the strongest level counts, as for any other field. A transaction by `user` is refused with `locked` if it would change, move, clear, style or delete a cell marked `true`, give its column a rule, or sort a sheet that has one. A style that says nothing but `locked` is never refused on a sheet that isn't locked, so whoever can change the sheet can lock and unlock. In a range of more than 10,000 cells, any mark in it counts.

On a locked sheet, `user` may still set and clear the content of cells marked `false`, and nothing else there. Copying and filling then leave the styles behind. The outline says `open` if there are such cells.

**A locked sheet.** But for cells marked `false`, a transaction by `user` is refused with `locked` if it would change the cells, columns, rows, headings or name of a locked sheet, or remove it. Widths, filters, rows kept in view, buttons and the order of the sheets stay free. `undo` is refused with `locked` if the step to undo changed a locked sheet or a lock, whoever asks; so what a script has written there stays, and so does everything before it. The `undo` of a script takes back only what a person did, so it is never in the way.

Formula text that doesn't parse **is stored**, and the cell shows a `parse` problem. It is never refused, because people must not lose what they typed. A cell's text is at most 32,767 characters and a formula 8,192: otherwise `limit`.

## 5. Column rules and typed-over cells

- A rule fills every **data row** whose cell in that column has no content of its own.
- A cell with content in a column with a rule is an *exception*, and shows a corner mark.
- `set` with `{"t": "blank"}` in a column with a rule stores that blank, as an exception that stays empty. In a column without a rule it removes the content.
- When a rule is removed, stored blanks are removed too. A cell moved or copied from a blank cell that isn't a stored blank arrives as nothing, so a rule fills it. A stored blank that arrives in a column without a rule is dropped. So stored blanks exist only in columns with rules.
- Cells filled by a rule don't count as content for *used rows*. Stored blanks do.

## 6. Styles

- Cell ranges store on cells. `rows: null` stores on the columns, `cols: null` on the rows; both `null` stores on the sheet, and removes the same fields from its columns, rows and cells.
- Storing on a column removes the same fields from its cells. Where a row already sets one of those fields, the crossing cell gets the new value, so the latest change always shows. Storing on a row does the same with the two swapped. A `null` field only ever removes: it never makes a crossing cell store anything.
- Weakest to strongest: host CSS, sheet, column, row, cell, then conditional styles in order. `look` is resolved at the level where it is set, and is weaker than other fields of that level.
- **When a cell's own style becomes empty it is left out.**

## 7. Names

- A name has 1 to 100 characters, with no `[ ] " ! '` or line break, and no space at either end.
- It can't be one of the 14 reserved words, or look like a cell, columns or rows (`a1`, `tax2026`, `a:b`, `1:2`; the refusal suggests adding a space), or start with a digit. A name with other characters, such as a space, is written `[unit price]`. **Sheet names are freer:** they may also be reserved words, look like cells, or start with a digit, such as `2026`.
- Capitals are kept but don't count when comparing.
- Unique: column names within a sheet; sheets and named ranges together across the book. Otherwise `name_taken`.
- **Renaming rewrites the name in every formula, rule, total and condition.** Scripts aren't rewritten. The new name gets brackets only if it needs them.
- **Finding a bare name:** a column of the formula's own sheet, else a named range. After a dot it is a column of the sheet before the dot. Inside `where`, the same rules hold. Scripts and dialog words are never renamed.
- Removing a name turns formulas using it into a `name` problem. Their text stays.

## 8. What happens to references

Only formulas, rules, totals, conditions, named ranges and conditional styles are rewritten, and **only the reference itself**: spaces, capitals and brackets around other things stay as typed. A name that is renamed is written afresh, with `[ ]` only if needed. `$` makes no difference here, **except in column rules**: there, rows without `$` count from the first data row, so inserting, deleting, moving and sorting rows leaves them alone. Changing `headings` by `n` adds `n` to them, or gives `#REF!` if that is above the sheet.

**Insert** `n` at `p`, for a cell, or the ends `a` and `b` of a range (`a` first):

| | Becomes |
|---|---|
| Cell at `x ≥ p` | `x + n` |
| Range, `p ≤ a` | both ends `+ n` |
| Range, `a < p ≤ b` | only `b + n`: it grows |
| Range, `p > b` | unchanged |
| Pushed off the sheet | `#REF!`; for a range, `b` stops at the last row or column |

**Delete** rows or columns `p` to `q`:

| | Becomes |
|---|---|
| Cell inside | `#REF!` |
| Cell after | moves back |
| Range wholly inside | `#REF!` |
| Range partly inside | shrinks to what is left |
| A name of a deleted column | `#REF!`, including any `Sheet.` in front |

`a:d` follows columns and `1:3` follows rows. A reference to a removed sheet becomes `#REF!`, including its sheet name. A named range or conditional style that is wholly deleted is removed, and formulas using it have a `name` problem.

**Move.** A cell reference into the source follows it. A range follows only if it is wholly inside the source. References inside moved formulas are otherwise unchanged. References to cells that were overwritten stay where they are and see the new content.

**Copy and fill.** Parts without `$` shift by the distance copied. Off the sheet: `#REF!`. Names don't change.

**Sort.** In a formula on a row that moves, a reference on the same sheet, without `$` on its row, that points to *that same row* follows the row; a range does only if both its ends do. Everything else, on any row, stays as it is.

**When a formula changes sheet** by copying, references without a sheet mean the new sheet. When it changes sheet by moving, the old sheet's name is added to them, column names included; references elsewhere that follow moved cells get the new sheet's name.

## 9. Requests

A request is what a person or host asks for; the core turns it into operations.

- `load`: `user` is who is signed in, for `user()` in scripts. It is never saved.
- `type`: reads the text as C2 section 1 says, then `set`. In the cell editor, an unchanged text sends nothing.
- `type_all`: the text is for `from`, and is copied to every other cell, shifting references. Hidden rows are skipped.
- `fill`: `to` contains `from` and extends it in one direction. Each line of cells along that direction is handled alone:
  - two or more plain numbers, or dates, with equal steps continue that step; one number is copied, one date continues by days
  - text ending in a whole number counts up: `Item 1`, `Item 2`
  - day and month names, short or full, in the book's language, continue
  - anything else repeats, with formulas shifted. Styles repeat.
- `copy`: hidden rows are left out of the source.
- `sort_by`: compares calculated values, by C2 section 4. Keys are used in turn. Blanks are always last, even when `down`. Problems come just before blanks. Equal rows keep their order. If a key cell is `waiting`: refused with `waiting`. With no data rows, nothing happens.
- `filter_by`: works out `hidden` from every column's condition and the sheet's search together. A row shows if all hold.
- `find_by`: the same, for the sheet's search: a formula that is yes for the rows to show, read as in a column rule. It follows renamed and moved columns as formulas do. If it has a problem in every row, it is refused with `bad_value`, and the message says what the problem is.
- `outline`: everything the screen needs besides cells: sheets, column names, widths and checks, buttons. `at` is the column's position, `dataRows` the position after the last data row, `shownRows` how many of all 1,048,576 rows aren't hidden, `hidden` runs of positions, `heights` only rows with their own height, `usedRows` and `usedCols` the positions after the last content. Quick for any size of book.
- `source`: answers `text`, what the cell editor starts with: a formula with `=`, or the value, as the book's region writes it. Typing it back unchanged gives the same content.
- `summary`: over the areas, each cell counted once and hidden rows left out. `count` is cells that aren't blank, `numbers` how many are numbers. `sum` and `average` are ready to show, and left out when there are no numbers. Problems are skipped.
- `edge`: where Ctrl+arrow lands, in `cell`. `down` and `right` are -1, 0 or 1, one of them 0. From a filled cell with a filled neighbour: the last filled cell before a blank. Otherwise the next filled cell, or the edge of the sheet. Hidden rows are stepped over.
- `text_of`: answers `text`, what the range displays, as lines with tabs between cells and hidden rows left out. A cell holding a tab, line break or `"` is put in `"`, with `"` doubled.
- `paste`: reads each text as `type` does, starting at `at` and skipping hidden rows. An empty text clears. One undo step.
- `check`: answers `failed`, the first check that each cell fails, by position and row by row, up to 1,000 cells. Rows below the data count too when they are asked for, so a new row can be checked before anything is typed; `rows: null` is the data rows only. Script checks never fail here. Also `rows`, the ids of the rows looked at, as runs in order.
- **Lists:** a cell passes `list` if its text is one of `values`, capitals aside; a number also as it is written with a decimal point. With `many` its text is one or more of them with commas between, as in `Tea, Milk`. Where a value has a comma of its own, the longest that fits counts. `texts` are what people see in a form, in the same order; the cell holds the value.
- **Photos:** a cell passes `photo` if its text is the name of one: `photo-`, 32 of `0-9a-f`, `.jpg`. The picture itself is never in the book.
- **Questions** are on only if `load` said `questions: true`. Otherwise `needed` with `when`, `from`, `show`, `change` and `question` are kept in the book and do nothing. A `when` is a formula as in a column rule, worked out for each row; if it has a problem it doesn't count: the cell is shown, may be changed and isn't needed.
  - `show`: while it gives no, the cell isn't asked for, so none of its checks fail. `needed` with `when`: only while it gives yes. `from`: one of the texts in another column, of its first 10,000 data rows; if there are more, or that column is gone, anything goes.
  - `question`: `text` and `help` are what a form asks; `long` gives room for several lines; `name` is what entries call the column, also while questions are off.
  - `change`: while it gives no, `set`, `clear`, `move` and deleting the row are refused with `locked` when the transaction is `by: 'user'`. Scripts, the host and undo aren't held back. A `when` that can't be read is refused with `bad_value`, also only for `user`.
  - The answer to `check` then has `asked`: the cells that are `hidden`, `fixed` or `needed` because of a `when`.
- `find_rows`: answers `places`, the position of each row id, or -1 where the row has gone.
- `read` with `rows: null` gives rows 0 up to the last with content.
- `window`: from now on, send views of this window whenever it changes. Rows are counted **without hidden rows**. `above` and `before` put so many of the sheet's first rows and columns in front of the others, for those that stay in view; the window itself then begins no earlier than after them. `view` says both again, and its `rows` and `cols` count them.

With hidden rows, a host or the screen sends one operation per visible block for style, clear, set and delete.

## 10. Messages

- The screen sends `Message` with a rising `n`. The core sends exactly one `done` or `refused` with that `n`. Messages with `n: null` are news.
- **A `journal` message goes out before the `done` it belongs to**, so nothing is reported as finished that can't be recovered.
- `done.changes` lists changed values, up to 10,000; beyond that it is left out and the host reads what it needs.
- `view` comes with one buffer that is transferred, in this order, all little-endian. `R` rows × `C` columns, row by row. The screen returns the buffer when finished so that it can be reused.

| Part | Type | Holds |
|---|---|---|
| Row positions | u32 × R | Position on the sheet, for the row number |
| Row ids | u32 × R | |
| Text ends | u32 × (R·C) | End of each cell's text in the text part |
| Style | u16 × (R·C) | Index into the style list |
| Kind | u8 × (R·C) | C3 tag numbers |
| Flags | u8 × (R·C) | 1 exception, 2 stale, 4 has a formula, 8 spilled, 16 failed a check |
| Zeros | 0 to 3 bytes | Up to a multiple of 4 |
| Style list length | u32 | Bytes of the next part |
| Style list | UTF-8 JSON | `Style[]`, already combined |
| Text | UTF-8 | What each cell displays; for a problem, its sentence |

Every refusal comes with a sentence. Beyond those in section 4: `locked` means the host has switched the feature off, and `read_only` that nothing in this book may change now.

## 11. Regions

| Region | Decimal | Groups | Short date |
|---|---|---|---|
| `en-US` | `.` | `,` | M/D/Y |
| `en-GB` `en-AU` | `.` | `,` | D/M/Y |
| `en-CA` | `.` | `,` | Y-M-D |
| `ja-JP` | `.` | `,` | Y/M/D |
| `de-DE` | `,` | `.` | D.M.Y |
| `es-ES` `it-IT` `pt-BR` | `,` | `.` | D/M/Y |
| `nl-NL` | `,` | `.` | D-M-Y |
| `fr-FR` | `,` | space | D/M/Y |
| `pl-PL` | `,` | space | D.M.Y |
| `sv-SE` | `,` | space | Y-M-D |

Dates show four-digit years; Y-M-D and Y/M/D show two-digit months and days, the others as short as possible, so `12/28/2026` and `3/4/2026`. A typed group space may be any kind of space; the shown one is U+00A0.
