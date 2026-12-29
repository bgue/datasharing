# C2: formulas

The grammar is in [LANGUAGE](../docs/LANGUAGE.md) section 5. This page settles what it leaves open.

## 1. Reading what someone typed

In this order, for text typed into a cell. Spaces at the ends are ignored for the test but kept in text.

1. Nothing, or only spaces: `blank`.
2. Starts with `'`: text, without the `'`.
3. Starts with `=` and has more after it: a formula. The stored text leaves out the `=` and is in neutral form.
4. `true` or `false`, any capitals: `bool`. **`yes` and `no` stay text**, as in Excel.
5. A number in the book's region: optional sign, digits with optional group marks (first group 1 to 3 digits, the rest exactly 3), decimals, `e` exponent, `%` after it (divides by 100), or a currency sign before or after it. `(5)` is text. The style gets `format` `0%` or the currency if the cell has none.
6. A date: `2026-12-28` in any region; two or three numbers separated by `/`, `.` or `-` in the region's order; day and month name with an optional year. No year means the year of `now`. Two-digit years: 00 to 29 are 2000s, 30 to 99 are 1900s. The date must exist. **A two-number form with `.` is not a date** if `.` is the region's decimal mark. A time `H:MM` or `H:MM:SS` may follow, or stand alone as a fraction of a day.
7. Anything else: text.

A number has at most 15 digits kept; **whole numbers of 16 or more digits are text**, so card and account numbers survive.

**Neutral form.** If the region's decimal mark is a comma, then before parsing, outside quotes and brackets `[ ]`: `;` becomes `,` and a comma directly between two digits becomes `.`. Any other comma is a `parse` problem. The editor shows the local form again.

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

- Brackets add no node. Operators in a chain group to the left.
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
| `character` | A character that starts no token, or text without a closing quote (`at` is the opening one) |
| `too_long` | Over 8,192 characters. `at` 0 |
| `too_deep` | More than 64 levels. Every `(`, function call, `if … then`, and unary sign directly on another sign counts one. `at` is the token that goes too far |
| `too_big` | A number that doesn't fit |

If several apply, `too_long` comes first, then the one starting furthest left.

## 3. Finding names

Done after parsing, knowing the sheet and cell the formula is in. Capitals don't count.

- `(name x)`: a column of this sheet, else a named range, else a `name` problem. `row`, `cell`, `problem` and dialogs exist only in scripts.
- `(dot (name s) x)`: a column of sheet `s`.
- **What a column means depends on where it stands.** Where C4 says an input is a `list`, it is the whole column: its data rows, without the cell the formula is in. Everywhere else it is the cell on the formula's row, and in a total or on another sheet that is a `group` problem.
- Within a list input, `price * quantity` is worked out row by row over the data rows. All columns in it must be from one sheet: otherwise `group`.
- `where` is worked out row by row over the same sheet as the input it filters, and keeps rows where it is yes.
- In a list input, an address such as `b2:b9` is itself. It can't be combined with operators: `sum(b2:b9 * 2)` is a `group` problem in version 0.1.
- A range or list where one value is needed: `group`. A formula that is only a range, a list or a function giving one spills.
- `A:A` typed in column A is a `loop`; a column's *name* leaves out its own cell.

## 4. Combining values

**Checked first, in this order:** a `problem` input gives that problem, the leftmost first; then a `waiting` input gives `waiting`.

| Used as | blank | number | bool | date | text |
|---|---|---|---|---|---|
| Number | 0 | itself | 1 or 0 | its number | if section 1 rule 5 reads it as a number in neutral form, that; else `not_number` |
| Yes or no | no | 0 is no, others yes | itself | yes | `yes` `true` `no` `false`, any capitals; else `not_yes_no` |
| Text | `""` | see below | `TRUE` `FALSE` | in the region's short form | itself |
| Date | 0 | itself | `not_date` | itself | if rule 6 reads it as a date; else `not_date` |

- **Arithmetic** gives a number, except: date ± number is a date, number + date is a date. Date − date is a number. An answer too big, or not a number, is a `number` problem. Dividing by zero, 0/0 included, is `div0`. `0^0` is `number`. A minus zero becomes zero.
- **Number to text:** rounded to 15 significant digits, shortest form; `1E+20` style from 1e21 up and below 1e-9.
- **Comparing numbers:** both are rounded to 15 significant digits first. This includes sort, filter and lookup.
- **Comparing text:** each character is case-folded with Unicode simple folding. For `=`, the results must be identical. For order, by the region's alphabet; ties by folded code units.
- **Comparing different types:** blank equals 0, `""`, and `no`. Yes-or-no with text: the text is read as yes or no if it can be, so `"no" is no`. Date with number: as numbers. Otherwise number < text < bool, and never equal.
- `contains`: both as text, capitals ignored. If the left side is a list, whether any item is equal.
- `and`, `or`, `if` and `otherwise` work out only what they need, left to right. `and` stops at the first no.
- `otherwise` catches problems, but not `waiting`. `(if A B C)` with a problem in A gives that problem.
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

## 7. Scripts (written after the stepping test)

To be added before packet 1.11 starts. No other M1 packet depends on it.
