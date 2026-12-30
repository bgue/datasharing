# Patter: the language

**Draft 4, for review round 1.** Draft 4 answers the first critique: one meaning per name, and a grammar checked by `spikes/grammar-check.mjs`, which parses every example here and a list of everyday Excel formulas.

## 1. Ideas

From **HyperTalk** we take plain words, scripts attached to things people can see, and events. From **Python** we take a small, strict grammar with one obvious way to say each thing.

HyperTalk was easy to read but hard to write, because it looked like English and accepted only some of it. We counter that in three ways: a small strict grammar, an editor that offers what can come next, and a recorder that writes the first draft.

Patter ignores capitals. Spaces and indentation don't change meaning; blocks finish with `end`, because indentation is easily lost on phones and in copied text.

## 2. Formulas

A formula is `=` and one expression.

Everyday Excel formulas work as they are. Names and plain words are the easier way to say the same thing:

| Familiar | Plain |
|---|---|
| `=B2*C2` | `= price * quantity` |
| `=SUM(B2:B9)` | `= sum(price)` |
| `=IF(C2>10,"big","small")` | `= if quantity > 10 then "big" else "small"` |
| `=IFERROR(B2/C2,0)` | `= price / quantity otherwise 0` |

```
= price * quantity
= sum(price)
= if quantity > 10 then price * 0.9 else price
= seek(customer, in Customers.name, give Customers.city)
= "Hello " & name
```

**Names**

- `b2` is a cell, `b2:b9` a range, `a:d` whole columns and `1:3` whole rows. They shift when copied, and `$b$2` stays fixed, as in Excel.
- `price` is the column with that heading. `Orders.price` is a column on another sheet, and `Orders.b2` a cell on it. Excel's `Orders!B2` and `'My sheet'!B2` work too.
- A name with spaces takes brackets: `[unit price]`. The editor adds them.
- A name can't look like a cell address or be one of the 14 reserved words: `and or not is if then else otherwise yes no true false blank contains`. Function names are not reserved: a function is always followed by a bracket, so a column may be called `item` or `count`.

**What a column name means.** On its own, `price` is the value *in this row*. Inside a function that summarises, it is *the whole column*, worked out row by row. So `sum(price * quantity)` multiplies each row and then adds up the results.

**Operators**, loosest first:

| | |
|---|---|
| `or` | |
| `and` | |
| `not` | |
| `is` `is not` `<` `>` `<=` `>=` `contains` | `=` and `<>` mean `is` and `is not` |
| `&` | joins text |
| `+` `-` | |
| `*` `/` | |
| `^` | left to right, as in Excel |
| unary `-` | so `-2^2` is 4, as in Excel |
| `%` after a number | |

**Text and numbers together**

- Text in a range is skipped by `sum`, `average` and similar, as in Excel.
- Arithmetic on a text cell uses it if it reads as a number ("12") and is otherwise a problem ("lots").
- Blank counts as 0 in arithmetic and is skipped by `average`, `count`, `smallest` and `biggest`.
- Text comparison ignores capitals.
- A problem passes through every calculation that uses it, unless caught: `price / quantity otherwise 0`.

## 3. Starter functions

**The rule: a name has one meaning.** Capitals never matter, so if Excel already has a function by that name, ours does the same thing. Where we want something different, it gets a different name.

| Group | Plain names |
|---|---|
| Summarise | `sum` `average` `count` (numbers) `howmany` (anything not blank) `smallest` `biggest` `middle`; each takes an optional `where`: `sum(price, where paid is no)` |
| Numbers | `round` `roundup` `rounddown` `whole` `remainder` `abs` `root` `random` |
| Text | `length` `upper` `lower` `trim` `first` `last` `part` `swap` `split` `join` |
| Dates | `today` `now` `date` `year` `month` `day` `weekday` `days` |
| Look up | `seek` `position` `item` `unique` `sorted` |
| Check | `isblank` `isnumber` `istext` `isdate` `isproblem` |

**Excel names the core also accepts** (the rest come with the Excel pack): `SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK MEDIAN PRODUCT STDEV SUMIF SUMIFS COUNTIF COUNTIFS AVERAGEIF · IF IFS SWITCH AND OR NOT IFERROR IFNA · ROUND ROUNDUP ROUNDDOWN INT MOD ABS SQRT POWER RAND RANDBETWEEN · VLOOKUP HLOOKUP XLOOKUP INDEX MATCH CHOOSE · LEFT RIGHT MID LEN TRIM UPPER LOWER PROPER SUBSTITUTE FIND SEARCH CONCAT TEXTJOIN TEXT VALUE · TODAY NOW DATE YEAR MONTH DAY WEEKDAY DAYS · ISBLANK ISNUMBER ISTEXT ISERROR`

When `count` is used on a column of words it gives 0, as in Excel, with an offer: "*Count the words too*", which changes it to `howmany`.

**Totals inside the column they add up.** `=sum(amount)` typed under the amounts leaves out its own cell. `=SUM(B1:B9)` typed inside B1 to B9 is a problem ("goes round in a circle"), as in Excel. A total typed among the data is still counted by formulas elsewhere, so the total row is the safer place.

## 4. Macros

A script belongs to a sheet, a button or the book. It holds event handlers and new functions.

```
on click of [Mark late]
  set found to 0
  repeat for each row in Orders
    if row.paid is no and row.due < today() then
      set row.colour to "red"
      add 1 to found
    end
  end
  tell "I found " & found & " late orders."
end

on change of Orders.quantity
  if row.quantity < 0 then
    tell "Quantity can't be below zero."
    undo
  end
end

```

### Functions

```
to discount(price, quantity, rate: 0.1)
  if quantity > 10 then
    give price * (1 - rate)
  end
  give price
end

to tidy(r)
  set r.colour to "none"
  set r.name to upper(r.name)
end
```

| Use it | How |
|---|---|
| In a cell | `= discount(price, quantity)` |
| In a script, for its answer | `set total to discount(20, 12, rate: 0.2)` |
| In a script, to do something | `do tidy(row)` |

- `give` returns a value and leaves the function. A function without `give` returns blank.
- An input with a value after its colon can be left out.
- **In every script, a bare name is a variable, never a column.** Columns are written `row.price` or `Orders.price`. So `set total to 5` always means the same thing.
- Names inside a function are its own. It can't see or change the caller's variables.
- Functions can call each other and themselves, up to 150 deep.
- **In a cell, a function may only work things out.** It can't change the sheet, ask, wait or call a service. In a script it can do all of these.
- Functions belong to the book and work on every sheet. A function can't take the name of a built-in one.
- The editor suggests your functions beside the built-in ones. A comment on the line above becomes the help text.
- Sharing a set of functions between books is done with an extension (SPEC section 9).

### Messages and questions

| Write | Get |
|---|---|
| `tell "Done"` | A message that waits for OK |
| `tell "Saved" quietly` | A notice that goes away by itself |
| `ask "How many?" as number start 1 into n` | One question. Kinds: `text`, `long text`, `number`, `date`, `yes no` |
| `ask "Which size?" from list("Small", "Large") into size` | A button for each choice, or a list when there are more than five |
| `ask "Which ones?" from Stall.item as several into picks` | Tick boxes; gives a list |
| `progress 3 of 10` | A progress bar with Stop |

An answer is `blank` if the person closes the question.

### Dialogs

A dialog asks several things at once. It is described once and opened from any script.

```
dialog [New order form]
  title "New order"
  field name "Who is it for?" needed
  field item "What would they like?" from Stall.item
  field quantity "How many?" as number start 1
  field gift "Is it a present?" as yes no
  field message "Message on the card" as long text when dialog.gift
  text "Cost: " & cost(dialog.item, dialog.quantity)
  buttons "Add order", "Cancel"

  on check
    if dialog.quantity > 100 then
      mark dialog.quantity with "The most we can send is 100."
    end
  end
end

on click of [New order]
  open [New order form] with name: row.name into answer
  if answer.button is "Add order" then
    insert row in Orders with name: answer.name, item: answer.item
  end
end
```

- `text` lines and `when` are worked out again as the person types, so the cost above is live.
- `needed`, the field's kind and `on check` are tested when the first button is pressed. Other buttons skip them. Without `buttons` there are OK and Cancel.
- A field takes the same kinds and choices as `ask`. A field that isn't shown isn't tested, and is blank in the answer.
- `mark dialog with "…"` is about the whole dialog. `title`, `text`, `when` and `on check` only look: they can't change cells or ask.
- What can't be worked out yet is left out, so a `text` line may stay empty until its fields are filled in.
- `on change of item` inside a dialog can fill in other fields: `set dialog.price to …`. It runs when the person has finished with the field. It can also ask, call, or open another dialog.
- `with` fills fields in beforehand.
- The answer is a record holding every field, plus `button`: the one pressed, or `blank` if the dialog was closed.
- **Do… → Add a dialog** puts one together by filling in, with a question for every named column to begin with, and writes these lines, a button and what happens with the answers. **Change the dialog** in the script editor opens it the same way again. Lines it doesn't know, such as `on check`, stay as they are written.
- Dialogs follow the host's CSS through the parts `dialog`, `field` and `button`. They trap keyboard focus, announce problems, and fill the screen on phones.
- A host can replace them with its own by handling the `dialog` event (SPEC section 8).
- Not planned yet: dialogs with several pages, pictures, tables inside dialogs, or panels that stay open beside the sheet.

### Lists, records and problems

```
set names to list("Ana", "Ben")
add "Cy" to names
remove "Ana" from names
set first to item(names, 1)
set person to record(name: "Ana", age: 9)
set person.age to person.age + 1

try
  call stock.price with item: "Tea" into answer
  set b2 to answer.data.price / 0
otherwise
  tell "That didn't work: " & problem.message
end
```

Items count from 1. Lists and records are copied when set, so changing one never changes another. After a failed `try`, sheet changes made inside it are reversed; variables keep their values.

### Forms and web services

`orders` and `stock` are services the host has named. `row` is the row on the form, or the selected row. In `on reply`, it is the row the reply is about.

```
on check of Orders
  if row.quantity > 100 then
    mark row.quantity with "The most we can send is 100."
  end
end

on click of [Get price]
  call stock.price with item: row.item into answer
  if answer.ok then
    set row.price to answer.data.price
  else
    tell "Couldn't get the price: " & answer.message
  end
end

on click of [Submit]
  submit row to orders.new
  tell "Saved. It will be sent when you're online."
end

on reply from orders.new
  tell "Order " & reply.data.number & " is in." quietly
end
```

- Values in a reply that match column names are written into the row for you. `on reply` is for anything more.
- `call` waits for the answer and needs a connection. `submit` runs the checks, saves the entry, and sends it when it can (SPEC section 8).
- An answer has `ok`, `status`, `message` and `data`. JSON becomes records and lists: `answer.data.items`.
- A failed `call` doesn't stop the script. It gives an answer where `ok` is no, and `message` says why, such as "You're offline."
- `stock.price` is the service named `stock.price`, or else `price` at the service `stock`: its address with `/price` after it.
- What goes out is one record: as JSON, or after the address with `using "GET"`. Dates go as `2027-01-05`.
- Any web address works too, with permission: `call "https://api.example.com/rates" using "GET" with day: today() into answer`.
- Calls stop after 30 seconds, or as you say: `call stock.price within 60 seconds into answer`. **Stop** cancels one in progress.
- **Undo can't unsend.** If a script fails, its sheet changes are reversed and its `submit` entries are never queued, but a `call` that already reached a service has happened.

**Every statement**

| Statement | Does |
|---|---|
| `set X to Y` | Changes a variable, a cell, or a property such as `b2.colour`, `price.font`, `b2.size` or `b2.style` |
| `add Y to X`, `remove Y from X` | Adds to a number or list; removes from a list |
| `if … then … else if … then … else … end` | Chooses |
| `repeat N times … end` | |
| `repeat for each X in Y … end` | Y is a sheet (its rows), column, range or list, fixed at the start |
| `repeat while … end` | |
| `stop repeating` | Leaves the loop |
| `tell X`, optionally `quietly` | Shows a message |
| `ask X into Y` | Asks one question, optionally with `as`, `from` and `start` |
| `open D with a: 1 into X` | Opens a dialog |
| `progress X of Y` | Shows how far along the script is, once it has taken a second |
| `try … otherwise … end` | Carries on after a problem |
| `wait N seconds` | |
| `insert row in S with a: 1, b: 2` | Adds a row at the end |
| `delete X` | A row, as in `repeat for each row in Orders`. It is blank from then on, and the rows below move up at the end or at the next `sort`. Columns and sheets come later |
| `sort S by C`, optionally `down` | |
| `go to X` | Moves the selection |
| `do f(x)` or `do "action name"` | Runs a function, or anything from **Do…** including host actions |
| `call S with a: 1 into X` | Asks a service and waits. Optional `using "GET"` (the default is `POST`) and `within 60 seconds` |
| `submit X to S` | Checks a row or rows, as they are at that moment, and sends them once the script is done. `X` is `row`, a sheet, or rows such as `2:5`, up to 1,000. Not after `sort` in the same script |
| `check X` | Runs the checks. If any fail, that is a problem like any other: it ends the script, or `try` catches it |
| `mark X with Y` | In `on check`: says what is wrong with a column of the row, such as `row.quantity`, or with all of `row` |
| `undo` | Only in `on change of …`: takes back that change and all that the script did, and ends it. A `tell` goes before it |
| `give X` | Returns a value from a `to` function and leaves it |
| `stop` | Ends the script and keeps its changes |

**Events:** `click of <button>`, `change of <cell, range or column>`, `open`, `select of <range>`, `check of <sheet or column>`, `reply from <service>`, `online`, `offline`.

- `on change of` waits for what people put in cells: typed, pasted, filled or cleared. What a formula works out, an undo, a script or the host changes doesn't count. It runs once for each row that changed, and that row is `row`. More than 1,000 rows at once run nothing, and say so.
- `price` alone is that column on the sheet that changed; `Orders.price` is on that sheet only.
- `on open` runs when the sheet appears on the page and can be edited. `on online` and `on offline` run when the connection comes and goes.
- Typing goes on while such a script runs, for up to a second.
- `on select of` runs once the person has stayed on a cell for a moment. `row` is its row.
- `on check of` runs for each row when it is submitted, from a form, a script or the host, after the column's own checks. It only looks and marks: it can't change cells, ask or call.
- `on reply from` runs once for each entry the service has taken, after its values are in the row.
- In `on click of`, `row` is the row the person is on.

**Steps an entry goes through**

A state machine is two sheets and one short script. `Steps` says what may happen: `from`, `action`, `to`. `History` keeps who did what, when and why, one row for each step, like commits. The people who own the process change `Steps`; nobody touches the script.

```
on click of [Next step]
  set choices to list()
  repeat for each s in Steps
    if s.from is row.state then
      add s.action to choices
    end
  end
  if howmany(choices) = 0 then
    tell "This one is finished."
    stop
  end
  ask "What happens now?" from choices into action
  if isblank(action) then
    stop
  end
  ask "Why? This is kept in the history." into comment
  if isblank(comment) then
    tell "Every step needs a comment."
    stop
  end
  set before to row.state
  repeat for each s in Steps
    if s.from is before and s.action is action then
      set row.state to s.to
      insert row in History with entry: row.id, from: before, to: s.to, author: user(), comment: comment, when: now()
    end
  end
end

on change of Requests.state
  tell "Use Next step to change this."
  undo
end
```

`user()` is who is signed in, as the host says. The host locks `History` (`{ op: 'lock', sheet, on: true }`), so that only scripts write there and those steps can't be undone. Lock a sheet for the state too, if it has nothing else in it; then `on change of` isn't needed. People who may write scripts can still get round this, so where it matters the service checks and keeps the steps as well.

**Rules that make it safe to experiment**

- A run is one transaction. If it fails, the sheet (not the outside world) returns to how it was, and the message points to the line.
- One undo reverses the whole run.
- A **Stop** button appears after one second.
- A macro's own changes don't trigger `change` events, so scripts can't chase each other.
- While a script runs or waits, only it changes the sheet. People can scroll, or press Stop, which puts everything back.
- By default a script can touch only its own book. Web, files and clipboard each need permission.
- Variables live for one run. To remember something, put it in a cell.

## 5. Grammar

```
script     = { handler | function | dialog } ;
handler    = "on" event NL block "end" NL ;
event      = ( "click" | "change" | "select" | "check" ) "of" place | "reply" "from" service
           | "open" | "online" | "offline" ;
function   = "to" NAME "(" [ input { "," input } ] ")" NL block "end" NL ;
input      = NAME [ ":" expr ] ;
dialog     = "dialog" NAME NL { part NL } "end" NL ;
part       = "title" expr | "text" expr [ "when" expr ]
           | "field" NAME expr { option } | "buttons" TEXT { "," TEXT }
           | "on" ( "check" | "change" "of" NAME ) NL block "end" ;
option     = "as" kind | "from" expr | "start" expr | "needed" | "when" expr ;
kind       = "text" | "long" "text" | "number" | "date" | "yes" "no" | "several" ;
block      = { statement NL } ;

statement  = "set" place "to" expr
           | "add" expr "to" place | "remove" expr "from" place
           | "if" expr "then" NL block { "else" "if" expr "then" NL block } [ "else" NL block ] "end"
           | "repeat" ( "for" "each" NAME "in" expr | "while" expr | expr "times" ) NL block "end"
           | "try" NL block "otherwise" NL block "end"
           | "stop" [ "repeating" ] | "undo" | "give" expr
           | "tell" expr [ "quietly" ] | "ask" expr { option } "into" place
           | "open" NAME [ fields ] [ "into" place ] | "progress" expr "of" expr
           | "wait" expr ( "second" | "seconds" )
           | "insert" "row" "in" place [ fields ] | "delete" place
           | "sort" place "by" place [ "down" ] | "go" "to" place
           | "call" service [ "using" TEXT ] [ fields ] [ "within" expr "seconds" ] [ "into" place ]
           | "submit" expr "to" service | "check" place | "mark" place "with" expr
           | "do" ( TEXT | call ) ;
service    = NAME "." NAME | TEXT ;
fields     = "with" NAME ":" expr { "," NAME ":" expr } ;

expr       = choice { "otherwise" choice } ;
choice     = "if" expr "then" expr "else" choice | or ;
or         = and { "or" and } ;
and        = not { "and" not } ;
not        = [ "not" ] compare ;
compare    = joined [ ( "is" [ "not" ] | "=" | "<>" | "<" | ">" | "<=" | ">=" | "contains" ) joined ] ;
joined     = sum { "&" sum } ;
sum        = product { ( "+" | "-" ) product } ;
product    = power { ( "*" | "/" ) power } ;
power      = unary { "^" unary } ;
unary      = ( "-" | "+" ) unary | postfix ;
postfix    = primary { "%" } ;
primary    = NUMBER | TEXT | "yes" | "no" | "true" | "false" | "blank"
           | call | place | "(" expr ")" ;
call       = ( NAME | "if" | "and" | "or" | "not" | "true" | "false" ) "(" [ argument { "," argument } ] ")" ;
argument   = [ "where" | "in" | "give" | NAME ":" ] expr | (* nothing *) ;
place      = [ SHEET | NAME "." ] ( CELL [ ":" CELL ] | COLUMNS | ROWS ) { "." NAME }
           | [ SHEET ] NAME { "." NAME } | "#REF!" ;

CELL       = [ "$" ] column [ "$" ] row ;
COLUMNS    = [ "$" ] column ":" [ "$" ] column ;      (* no spaces *)
ROWS       = [ "$" ] row ":" [ "$" ] row ;            (* no spaces *)
SHEET      = ( NAME | "'" { any except "'" | "''" } "'" ) "!" ;
NAME       = letter { letter | digit | "_" } | "[" { any except "]" } "]" ;
```

`#` starts a comment, except in `#REF!`, which marks a deleted cell. Exact rules for building a parser, with test cases, are in [contracts](../contracts/c2-formulas.md). `NL` is one or more line breaks.

**Rules the grammar can't show**

1. `if (` starts the Excel function when its brackets hold a comma at the outer level. Otherwise it starts `if … then … else`.
2. `or (` and `and (` between two values are operators. Where a value is expected, they are functions.
3. A colon with no space makes a range (`a:d`). A colon followed by a space names an input (`a: d`).
4. **Before a bracket, a word is a function**, even if it looks like a cell: `LOG10(100)`. Otherwise anything that fits inside the sheet's limits (`A1` to `XFD1048576`) is a cell, and the rest are names. Take care: `tax2026` is a cell, as column TAX exists. `budget2026` is a name.
5. `not (` where a value is expected is the function, so `not (a) = b` compares the answer of `not(a)` with `b`. Write `not (a = b)` for the other.
6. `where`, `in` and `give` introduce an input unless an operator, comma or closing bracket follows them.
7. After a dot, any word is a name, even a reserved one. Comparisons don't chain: `1 < 2 < 3` is an error.
8. Ranges have no spaces: `a1:b2`, never `a1 : b2`.
9. An `otherwise` after `if … then … else …` covers the whole `if`.
10. Numbers are written `12`, `1.5`, `.5` or `1.5e3`. Text uses straight quotes, doubled inside: `"say ""hi"""`. Curly quotes from pasted text are changed to straight ones, with a note.
11. Letters of any alphabet can be used in names. In a cell, a line break counts as a space.
12. A formula can hold 8,192 characters and 64 levels of brackets, functions and `if`s. Beyond that is a problem with a sentence, never a crash.
13. Statement and dialog words such as `text`, `from`, `start` and `row` are special only where the grammar expects them. They can be used as names.
14. A name of more than one word, or one that looks like a cell, goes in brackets everywhere: `on click of [New item]`, `dialog [New item]`, `row.[unit price]`.
15. `repeat for each row in Orders` goes over a sheet's rows, and `row.price` reads or changes a column. In `on click of`, `row` is the row the person is on; in `on change of Orders.price`, the row that changed.
16. Inside a dialog its fields are `dialog.price`. `on check` runs when the first button is pressed. It only looks: `mark dialog.price with "…"` refuses that answer.
17. A dialog does nothing by itself. A handler opens it and uses the answer: `open [New item] into answer`, then `if answer.button is "Add" then` and `answer.price`. `answer.button` is blank if it was closed. So is the answer to a closed `ask`.
18. `call … into answer` waits. The answer has `answer.ok`, `answer.message` and `answer.data`; a failed call doesn't stop the script.
19. `undo` ends the script, so `tell` why before it.
20. `user()` is the name of who is signed in, or blank. Only scripts have it.
21. Functions are those of formulas: `today()`, `now()`, `isblank(x)`, `text(x, "0.00")`, `list(…)`, `howmany(list)`, `join(list, ", ")`, and Excel's own.

**Still open for round 3:** assigning a list to `a1:b2`; whether `select` events are useful; how scripts read when keywords are translated.

## 6. Writing it

- **Record what I do** turns actions into readable steps, using names rather than addresses where they exist, and `do "…"` for the rest.
- **The editor** suggests the next valid words, closes blocks, and shows problems in the margin in plain words.
- *Later:* **Add a function** in **Do…** writes a working starter to change.
- **Step** runs one line at a time, highlighting the cells it touches and the current variable values.
- Buttons are placed on the sheet from **Do… → Add a button**.

## 7. Glossary

The only technical words the interface may use: *sheet, row, column, cell, heading, formula, rule, total, name, list, script, button, dialog, function, form, check, submit, service, extension, problem.* Not used: function argument, range, array, boolean, null, exception, syntax, macro (users see "script").
