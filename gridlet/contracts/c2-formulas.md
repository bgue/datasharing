# C2: formulas

The grammar is in [LANGUAGE](../docs/LANGUAGE.md) section 5. This page settles what it leaves open.

## 1. Reading what someone typed

In this order, for text typed into a cell. Spaces at the ends are ignored for the test but kept in text.

1. Nothing, or only spaces: `blank`.
2. Starts with `'`: text, without the `'`.
3. Starts with `=` and has more after it: a formula. The stored text is everything after the `=`, spaces included, in neutral form.
4. `true` or `false`, any capitals: `bool`. **`yes` and `no` stay text**, as in Excel.
5. A number in the book's region: optional sign, digits with optional group marks (first group 1 to 3 digits, the rest exactly 3), decimals, `e` exponent, `%` after it (divides by 100), or one of `$ € £ ¥` before or after it, with or without a space; a minus sign comes first. `.5` and `5.` count. `(5)` is text. The style gets a `format` if the cell has none: `0%`, or `$#,##0.00` with the sign where it was typed (`#,##0.00 €` if after).
6. A date: `2026-12-28` in any region; two or three numbers separated by `/`, `.` or `-` in the region's order; day and month name, in either order, with an optional year; names in English or the region's language, full or three letters. Years have two or four digits. No year means the year of `now`. Two-digit years: 00 to 29 are 2000s, 30 to 99 are 1900s. The date must exist. **A two-number form with `.` is not a date** if `.` is the region's decimal mark. A time `H:MM` or `H:MM:SS` may follow, or stand alone as a fraction of a day.
7. Anything else: text.

A number has at most 15 digits kept; **whole numbers of 16 or more digits, leading zeros included, are text**, so card and account numbers survive.

**Neutral form.** If the region's decimal mark is a comma, then before parsing, outside quotes and brackets `[ ]`: `;` becomes `,` and a comma directly between a whole number and a digit becomes `.`. The end of `B1`, `$2` or `1,5` isn't a whole number, so in `SUM(B1,2)` the comma separates. Any other comma stays, and so also separates inputs. The editor shows the local form again.

## 2. The tree

A parser gives a tree, or one error. In code a node is an object of any shape that carries its start and end in the text, counted in UTF-16 units. **Tests compare this written form:**

| Written | For |
|---|---|
| `12.5` | Number, as JavaScript prints it: shortest form that reads back the same |
| `"hi"` | Text, as a JSON string |
| `yes` `no` `blank` | `true` and `yes` are both `yes` |
| `B2` `$B$2` | Cell: capitals, `$` kept |
| `(range B2 B9)` | As typed, not reordered |
| `(cols A D)` `(rows 1 3)` | `$` kept |
| `(on "Orders" B2)` | From `Orders!B2`, `'Orders'!B2` and `Orders.b2` alike. Also around `range`, `cols`, `rows` |
| `(name "price")` | As typed, without brackets `[ ]` |
| `(dot X "price")` | `row.price`, `a1.colour`. `Orders.price` and `Orders!price` are both `(dot (name "Orders") "price")` |
| `gone` | `#REF!` |
| `(call "sum" X …)` | Function name in small letters |
| `(none)` | An input left empty: `if(a1,,2)` has it in the middle |
| `(where X)` `(in X)` `(give X)` `(arg "rate" X)` | Special and named inputs |
| `(neg X)` `(% X)` | Unary `+` leaves nothing |
| `(+ A B)` | Also `- * / ^ &` |
| `(= A B)` | Also `<> < > <= >= contains`. `is` is `=`, `is not` is `<>` |
| `(and A B)` `(or A B)` `(not A)` | From the operators. The functions are `(call "and" …)` |
| `(if A B C)` | From `if … then … else`. The function is `(call "if" …)` |
| `(otherwise A B)` | |

- Brackets add no node. Operators in a chain group to the left, `otherwise` included.
- `not (a)` is `(call "not" (name "a"))`, never the operator.
- The reserved words are `and or not is if then else otherwise yes no true false blank contains`, in any capitals.
- No spaces around `.` `!` or inside a range: a space there makes the next token `unexpected`. Spaces before a function's `(` are fine.
- `rate:0.2` without a space is `unexpected` at the `:`.
- Leading zeros make a name: `A01`. So does anything beyond XFD1048576. `TAX2026` *is* a cell.
- Curly quotes open and close text like straight ones. Inside straight quotes they are ordinary letters.
- `#` begins a comment only in scripts. In a cell it is `character`, except in `#REF!`.
- `if (` without a comma directly inside its brackets starts `if … then`. Where only a value fits, as in `1 + if(a)`, it is `unexpected`.
- **Comparisons don't chain:** `1 < 2 < 3` is an error.
- `Orders.b2:b9` gives `(on "Orders" (range B2 B9))`.
- `f()` has no inputs. `f(,)` has two empty ones.
- `5.` is 5. A number too big for 64-bit is an error.
- **Names after a dot** may be reserved words: `row.is`.

**Errors** are `{ "at": 6, "end": 7, "why": "unexpected" }`. `at` is where the first token that can't be used starts.

| why | When |
|---|---|
| `ended` | The text stops too soon. `at` and `end` are its length |
| `unexpected` | A token doesn't fit |
| `character` | A character that starts no token, or an opening `"`, `[` or `'` without its partner (`at` is the opening one, `end` just after it is found missing: the end of the text) |
| `too_long` | Over 8,192 characters. `at` 0 |
| `too_deep` | More than 64 levels. Every `(`, function call, `if … then`, every unary sign directly on another, and every `%` directly after another count one while they last; a function call counts once, for its `(`. `at` is the token that goes too far |
| `too_big` | A number that doesn't fit |

If several apply, `too_long` comes first, then the one starting furthest left.

A chain such as `1+1+1…` isn't deep by this count but makes a tree thousands of levels tall. **Walk trees without recursion**, or flatten chains.

## 3. Finding names

Done after parsing, knowing the sheet and cell the formula is in. Capitals don't count.

- `(name x)`: a column of this sheet, else a named range, else a `name` problem. `row`, `cell`, `problem` and dialogs exist only in scripts.
- `(dot (name s) x)`: a column of sheet `s`.
- **What a column means depends on where it stands.** Where C4 says an input is a `list`, it is the whole column: its data rows. **The formula's own cell counts as blank there**, so paired lists stay lined up. Everywhere else it is the cell on the formula's row, and in a total or on another sheet that is a `group` problem.
- Within a list input, `price * quantity` is worked out row by row over the data rows. All columns in it must be from one sheet: otherwise `group`.
- `where` is worked out row by row over the same sheet as the input it filters, and keeps rows where it is yes.
- In a list input, an address such as `b2:b9` is itself. It can't be combined with operators: `sum(b2:b9 * 2)` is a `group` problem in version 0.1.
- A range or list where one value is needed: `group`. A formula that is only a range, a list or a function giving one spills.
- `A:A` typed in column A is a `loop`; a column's *name* leaves out its own cell.
- **A loop** is a formula whose references lead back to itself, whether or not they are used this time: `if yes then 1 else F1` in F1 is a loop. Every cell in the loop shows it. `{0}` lists them from the first by sheet, row and column, then in the order they refer, five at most, then `…`: `A1, B1`.
- **In a column rule, a row without `$` counts from the first data row.** `A1*2` in a sheet without headings, and `A2*2` in one with a heading row, both mean "column A, this row".

## 4. Combining values

**Checked first, in this order,** after each input has been turned into the type it is used as: a `problem` input gives that problem, the leftmost first; then a `waiting` input gives `waiting`. Only `otherwise`, `IFERROR`, `IFNA` and the functions starting with `IS` look at a problem instead of passing it on.

| Used as | blank | number | bool | date | text |
|---|---|---|---|---|---|
| Number | 0 | itself | 1 or 0 | its number | if rule 5 reads it as a number with en-US marks, or it is a date or time written `2026-12-28`, `12:30` or both, that; else `not_number` |
| Yes or no | no | 0 is no, others yes | itself | yes | `yes` `true` `no` `false`, any capitals; else `not_yes_no` |
| Text | `""` | see below | `TRUE` `FALSE` | in the region's short form | itself |
| Date | 0 | itself | `not_date` | itself | as for a number; else `not_date` |

- **Arithmetic** gives a number, except: date ± number is a date, number + date is a date. Date − date is a number. An answer too big, or not a number, is a `number` problem. Dividing by zero, 0/0 included, is `div0`. `0^0` is `number`. A minus zero becomes zero.
- **Number to text:** rounded to 15 significant digits, shortest form; `1E+20` style from 1e21 up and below 1e-9.
- **Comparing numbers:** both are rounded to 15 significant digits first. This includes sort, filter and lookup.
- **Comparing text:** each character is case-folded with Unicode simple folding. For `=`, the results must be identical. For order, by the region's alphabet; ties by folded code units.
- **Comparing different types:** blank equals 0, `""`, and `no`. Yes-or-no with text: the text is read as yes or no if it can be, so `"no" is no`. Date with number: as numbers. Otherwise number < text < bool, and never equal.
- `contains`: both as text, capitals ignored. If the left side is a list, whether any item is equal.
- `and`, `or`, `if` and `otherwise` work out only what they need, left to right. `and` stops at the first no.
- `otherwise` catches problems, but not `waiting`. `(if A B C)` with a problem in A gives that problem.
- **A formula whose whole answer is blank gives 0**, as in Excel.
- An input left empty, as in `f(a,,b)`, is blank, even if it has a default: `VLOOKUP(x, t, 2, )` is an exact lookup, as in Excel.
- Dates are days since 1899-12-30. 1900-01-01 is 2. Before 1900-03-01 this differs from Excel by one, on purpose; packs convert.

## 5. Problems

| Code | Sentence, with `{0}` from `parts` | Excel |
|---|---|---|
| `div0` | Can't divide by zero. | `#DIV/0!` |
| `not_number` | Can't use "{0}" as a number. | `#VALUE!` |
| `not_yes_no` | "{0}" isn't yes or no. | `#VALUE!` |
| `not_date` | "{0}" isn't a date. | `#VALUE!` |
| `group` | This is a whole group of cells. Wrap it in something like sum( ). | `#VALUE!` |
| `name` | I don't know the name "{0}". | `#NAME?` |
| `function` | There's no function called "{0}". | `#NAME?` |
| `gone` | This used a cell that has been deleted. | `#REF!` |
| `none` | Couldn't find "{0}". | `#N/A` |
| `number` | This number is too big, or can't be worked out. | `#NUM!` |
| `loop` | This goes round in a circle: {0}. | `#CIRC!` |
| `spill` | There isn't room for the whole answer. | `#SPILL!` |
| `input` | {0} can't work with what it was given. | `#VALUE!` |
| `parse` | I can't read this formula. Look near "{0}". | `#ERROR!` |
| `limit` | This takes too long to work out. | `#BUSY!` |
| `stale` | This can't be worked out again here, so it may be out of date. | `#N/A` |

`from` is the cell the problem started in. `parts` are cut to 40 characters. For `parse`, `{0}` is the token at the error, or the last one if the text ended.

### 5.1 Different from Excel on purpose

| | Ours | Excel |
|---|---|---|
| Joining a date to text | `Due 12/28/2026` | `Due 46384` |
| `"no" is no`, with the literal words | yes | no |
| Dates before March 1900 | One day different | Counts a day that never existed |
| Whole numbers of 16 digits or more | Kept, as text | Last digits become 0 |
| A loop in a branch that isn't used | Still a problem | Not always noticed |
| `B1:B3 * 2` | A problem, for now | A list |

Any other difference from Excel in a formula valid in both is a mistake to report.

### 5.2 Number formats

`format` and `TEXT` use Excel's codes, limited to: `0` `#` `,` `.` `%` `"text"` `\x`, the signs `$ € £ ¥ - + ( )` and space as themselves; `yyyy yy mmmm mmm mm m dddd ddd dd d hh h ss AM/PM`, where `m` beside `h` or `s` is minutes; `@` for the text itself; and up to three parts split by `;` for above zero, below zero, zero. Codes are neutral, results use the region. An unknown code is an `input` problem.

## 6. What the compiler receives

After names are found, a tree becomes a list of steps. Each step has one answer, and may use only earlier ones. The last is the result.

| Step | Fields | Meaning |
|---|---|---|
| `const` | `v` | A value |
| `cell` | `dr` or `r`, `dc` or `c`, `sheet` | One cell: `d…` counts from the formula's cell, the others are fixed |
| `area` | two corners, as `cell` | A list input |
| `column` | `sheet`, `id` | Data rows of a column, as a list input |
| `each` | `steps`, `over` | Row-by-row steps over the data rows of one sheet, as a list input. Inside, `at` is a column on the current row |
| `at` | `id` | The formula's own row in that column (or see `each`) |
| `num` `yesno` `text` `date` | `a` | Turns a value into that type, or a problem, by section 4 |
| `add` `sub` `mul` `div` `pow` `neg` | `a`, `b` | On numbers |
| `todate` | `a` | Marks a number as a date |
| `join` | `a`, `b` | On text |
| `cmp` | `how`, `a`, `b` | Section 4 |
| `pick` | `test`, `yes`, `no` | The two sides are step lists of their own, and only one runs |
| `catch` | `try`, `else` | Step lists |
| `lib` | `fn`, `args`, `where` | A C4 function |
| `user` | `fn`, `args` | A function from the book's scripts |

- **A shape** is this list written as canonical JSON. Formulas with the same shape share one compiled kernel. `const` values are lifted out into inputs if the shapes are otherwise equal, so `a1*2` and `a1*3` share a kernel.
- A step's possible types are tracked, so conversions and checks that can't matter are left out.
- `now()`, `random()` and the like read the transaction, never the clock.
- **Script steps are in section 7.**

## 7. Scripts

From `spikes/script-stepping.mjs`, which tested all of this. Provisional until packet 1.11 is built.

**What happens to changes**

- **While a script runs or waits, only it changes the sheet.** Typing waits with a note, "*A script is using this sheet*", and a Stop button. Host edits by key are held until it ends; those by position are refused with `locked`.
- A script that finishes, or reaches `stop`, keeps its changes as one undo step.
- A script that fails, or is ended with the Stop button, leaves the sheet exactly as it was, and says so.
- In `try`, a problem undoes only the **sheet changes** made since that `try` began, including those in functions it called. Variables keep their values. Then the `otherwise` part runs.
- Calls and submissions already sent can't be undone.

**How they run.** Each function becomes a state machine. Its variables live in a frame in memory, so it can pause anywhere and go on later. Changes go into an undo log, 16 bytes for each write.

| Frame, at | Holds |
|---|---|
| 0 | i32 function |
| 4 | i32 state: where to go on |
| 8 | i32 line |
| 12 | i32 depth |
| 16 | `T` try marks of 8 bytes: place in the undo log, spare |
| 16 + 8T | `L` variables, a 16-byte slot each (C3 section 6) |

A called function's frame follows its caller's.

| Step | Meaning |
|---|---|
| `line n` | A new line starts. Steps and breakpoints stop here |
| `set v, steps` | A variable becomes the answer of section 6 steps, which may also read variables |
| `write place, v` / `clear place` | Changes a cell, logging the old content first |
| `label` `jump` `unless v` | Loops and `if` |
| `fuel` | At each loop turn and function call |
| `ask` | Pauses with a request to the outside, then goes on with the answer. Also `call`, `wait`, `tell`, `open` |
| `call f` | Calls a function. Always a step of its own, never inside an expression |
| `mark` `keep` | Enter and leave a `try` |
| `fail` | Undoes to the nearest mark and goes to its `otherwise`, or fails the caller, or ends the script |
| `give v` / `stop` | |

**Two builds.** The normal one keeps loops that can't pause as plain loops. The other, made when someone opens the script editor's *Step*, can stop at every line. Both number their states alike, so a paused script can move from the first to the second.

**Records** are script-only values, never in a cell or a formula. A whole record can only be set, given, compared by `remove`, or sent; its parts are read by a path of names. Copying is by value. The answer to `call` comes back as JSON text and becomes a record.

**Rows.** `delete` blanks the row at once and leaves it in place; `repeat` passes over it; writing to it fails. `sort` moves whole rows with their formulas and rules, and rows deleted before it go then. All of it is one transaction in the end: for each `sort`, the cells set before it, the rows deleted before it, and the sort itself.

**What a script asks of the page,** as `wants` in a `pause`: `ask`, `tell`, `wait`, `call`, `submit` and `dialog` wait for an answer. `note`, `go`, `progress`, `run`, `forget` and `shut` don't.

**Submitting.** `submit` gives rows and perhaps a service. The page checks them and answers with blank, or with a sentence that becomes the problem. Meanwhile, and only then, a second script may run: an `on check of …`, whose `marks` come with its `done`. The page holds entries until the script's own `done`, and drops them if it is refused or after `forget`.

**Dialogs.** A dialog is a function that shows itself with `dialog`, takes one thing the person did as the answer, does what belongs to it, and shows itself again. `shut` says it is over.

- `dialog` has an `id`, `title`, `buttons`, `parts` and `marks`. A part that isn't shown is `{}`, so that the others keep their places.
- With `fresh` everything is told. After that `choices` are left out if they are the same, and `value` if it is as the person left it.
- The answer is JSON text: `{do, field?, button?, values}`. `do` is `type` (still busy in a field), `change`, `press` or `close`. Values are text as typed, dates as `2027-01-05`, and choices by their places.
- What is to be seen is decided at each `type` or `change`, so the page sends one of those before `press` if anything is new.

**Scripts that start by themselves.** The outline's `listens` names the handlers that the page starts. After a person's change, `run` names one for each row that `on change of …` is waiting for; the page asks for each to run in turn.

**Who is there.** `user()` gives the name that `load` brought, as text, or blank. It is only for scripts: in a formula it is a function that doesn't exist, as a cell must show everyone the same.

**Smaller rules**

- A problem used as a value fails the script at that line, unless a `try` or `otherwise` catches it. `f(x) otherwise y` also undoes what `f` changed.
- Using a variable that is never set anywhere is a mistake shown before the script runs. One not set yet is blank.
- `repeat for each` goes over the rows of a sheet, and over the values of a column, range or list. Blank gives no turns. `repeat N times` works out `N` once.
- `ask` without a kind gives text. An answer that doesn't fit is asked for again.
- `stop` inside a function ends the whole script and keeps its changes.
