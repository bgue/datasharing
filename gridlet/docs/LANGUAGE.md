# Patter: the language

**Draft 2, for review round 1.** One language for formulas and macros.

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
= find(customer, in Customers.name, give Customers.city)
= "Hello " & name
```

**Names**

- `b2` is a cell and `b2:b9` is a range. They shift when copied, and `$b$2` stays fixed, as in Excel.
- `price` is the column with that heading. `Orders.price` is a column on another sheet.
- A name with spaces takes brackets: `[unit price]`. The editor adds them.
- A name can't look like a cell address or be a keyword.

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

About 40 in the core, by plain name.

| Group | Functions |
|---|---|
| Summarise | `sum` `average` `count` `smallest` `biggest` `middle`; each takes an optional `where`: `sum(price, where paid is no)` |
| Numbers | `round` `round up` `round down` `whole` `remainder` `size` `root` `random` |
| Text | `length` `upper` `lower` `trim` `first` `last` `part` `replace` `split` `join` |
| Dates | `today` `now` `date` `year` `month` `day` `weekday` `days between` |
| Look up | `find` `position` `item` `unique` `sorted` `where` |
| Check | `is blank` `is number` `is text` `is date` `is problem` |

Two-word functions are single names in the grammar.

**Excel names the core also accepts** (the rest come with the Excel pack): `SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK MEDIAN PRODUCT STDEV SUMIF SUMIFS COUNTIF COUNTIFS AVERAGEIF · IF IFS SWITCH AND OR NOT IFERROR IFNA · ROUND ROUNDUP ROUNDDOWN INT MOD ABS SQRT POWER RAND RANDBETWEEN · VLOOKUP HLOOKUP XLOOKUP INDEX MATCH CHOOSE · LEFT RIGHT MID LEN TRIM UPPER LOWER PROPER SUBSTITUTE FIND SEARCH CONCAT TEXTJOIN TEXT VALUE · TODAY NOW DATE YEAR MONTH DAY WEEKDAY · ISBLANK ISNUMBER ISTEXT ISERROR`

Where a plain name and an Excel name clash (`find`), the form of the arguments decides: `find(…, in …, give …)` is ours, and `FIND("a", b2)` is Excel's. To be tested in round 3.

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
  if cell.value < 0 then
    tell "Quantity can't be below zero."
    undo
  end
end

to discount(price, quantity)
  if quantity > 10 then
    give price * 0.9
  end
  give price
end
```

Functions made with `to` work in cells: `= discount(price, quantity)`. When used in a cell they may calculate only, not change anything or ask questions.

### Forms and web services

`orders` and `stock` are services the host has named. `row` is the row on the form, or the selected row.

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
  set row.status to reply.data.status
end
```

- `call` waits for the answer and needs a connection. `submit` runs the checks, saves the entry, and sends it when it can (SPEC section 8).
- An answer has `ok`, `status`, `message` and `data`. JSON becomes records and lists: `answer.data.items`.
- A failed `call` doesn't stop the script. It gives an answer where `ok` is no.
- Any web address works too, with permission: `call "https://api.example.com/rates" using "GET" with day: today() into answer`.
- Calls stop after 30 seconds unless you say otherwise. **Stop** cancels one in progress.
- **Undo can't unsend.** If a script fails, its sheet changes are reversed and its `submit` entries are never queued, but a `call` that already reached a service has happened.

**Every statement**

| Statement | Does |
|---|---|
| `set X to Y` | Changes a variable, a cell, or a property such as `b2.colour`, `price.font`, `b2.size` or `b2.style` |
| `add Y to X` | Adds to a number, or appends to a list |
| `if … then … else if … then … else … end` | Chooses |
| `repeat N times … end` | |
| `repeat for each X in Y … end` | Y is a sheet (its rows), column, range or list, fixed at the start |
| `repeat while … end` | |
| `stop repeating` | Leaves the loop |
| `tell X` | Shows a message |
| `ask X into Y` | Asks for an answer. Y is `blank` if cancelled |
| `wait N seconds` | |
| `insert row in S with a: 1, b: 2` | Adds a row at the end |
| `delete X` | A row, column or sheet |
| `sort S by C`, optionally `down` | |
| `go to X` | Moves the selection |
| `do "action name"` | Runs anything from **Do…**, including host actions |
| `call S with a: 1 into X` | Asks a service and waits. Optional `using "GET"`; the default is `POST` |
| `submit X to S` | Checks a row or rows, then saves them to be sent |
| `check X` | Runs the checks. Stops the script if any fail |
| `mark X with Y` | Shows a problem on a cell or field |
| `undo` | Cancels the change that started this event |
| `give X` | Returns a value from a `to` function and leaves it |
| `stop` | Ends the script |

**Events:** `click of <button>`, `change of <cell, range or column>`, `open`, `select of <range>`, `check of <sheet or column>`, `reply from <service>`, `online`, `offline`.

**Rules that make it safe to experiment**

- A run is one transaction. If it fails, the sheet (not the outside world) returns to how it was, and the message points to the line.
- One undo reverses the whole run.
- A **Stop** button appears after one second.
- A macro's own changes don't trigger `change` events, so scripts can't chase each other.
- While a macro waits or asks, the sheet can be scrolled but not edited.
- By default a script can touch only its own book. Web, files and clipboard each need permission.
- Variables live for one run. To remember something, put it in a cell.

## 5. Grammar

```
script     = { handler | function } ;
handler    = "on" event NL block "end" NL ;
event      = ("click" | "change" | "select" | "check" ) "of" place | "reply" "from" service
           | "open" | "online" | "offline" ;
service    = NAME "." NAME | TEXT ;
fields     = "with" NAME ":" expr { "," NAME ":" expr } ;
function   = "to" NAME "(" [ NAME { "," NAME } ] ")" NL block "end" NL ;
block      = { statement NL } ;

statement  = "set" place "to" expr
           | "add" expr "to" place
           | "if" expr "then" NL block { "else" "if" expr "then" NL block } [ "else" NL block ] "end"
           | "repeat" ( expr "times" | "for" "each" NAME "in" expr | "while" expr ) NL block "end"
           | "stop" [ "repeating" ]
           | "tell" expr | "ask" expr "into" place | "wait" expr "seconds"
           | "insert" "row" "in" place [ fields ]
           | "delete" place | "sort" place "by" place [ "down" ] | "go" "to" place
           | "call" service [ "using" TEXT ] [ fields ] [ "into" place ]
           | "submit" expr "to" service | "check" place | "mark" place "with" expr
           | "do" TEXT | "undo" | "give" expr ;

expr       = choice [ "otherwise" choice ] ;
choice     = "if" expr "then" expr "else" expr | or ;
or         = and { "or" and } ;
and        = not { "and" not } ;
not        = [ "not" ] compare ;
compare    = joined [ ( "is" [ "not" ] | "=" | "<>" | "<" | ">" | "<=" | ">=" | "contains" ) joined ] ;
joined     = sum { "&" sum } ;
sum        = product { ( "+" | "-" ) product } ;
product    = power { ( "*" | "/" ) power } ;
power      = unary { "^" unary } ;
unary      = "-" unary | postfix ;
postfix    = primary [ "%" ] ;
primary    = NUMBER | TEXT | "yes" | "no" | "blank" | call | place | "(" expr ")" ;
call       = ( NAME | "if" | "and" | "or" | "not" ) "(" [ argument { "," argument } ] ")" ;
argument   = [ "where" | "in" | "give" ] expr ;
CELL       = [ "$" ] column [ "$" ] row ;
place      = ( CELL [ ":" CELL ] | NAME ) { "." NAME } ;

NAME       = letter { letter | digit | "_" } | "[" { any except "]" } "]" ;
```

`#` starts a comment. `NL` is one or more line breaks.

**Found while building the mock-up:**

- `=sum(amount)` typed under the amounts would include itself. The mock-up skips the cell holding the formula. A total typed among the data is still counted by formulas elsewhere, so the total row stays the safer place.
- Excel's `COUNT` counts only numbers, while people expect `count(item)` to count names. The mock-up counts anything when given a column name, and only numbers when given a range.

**Known gaps for review round 3:** telling `if(a, b, c)` from `if (a) then`, which needs one rule for looking ahead; two-word function names must be recognised by the tokenizer before keywords, which matters for `is blank(x)` after `is`; assigning to `a1:b2` in one statement is undefined; list literals are missing.

## 6. Writing it

- **Record what I do** turns actions into readable steps, using names rather than addresses where they exist, and `do "…"` for the rest.
- **The editor** suggests the next valid words, closes blocks, and shows problems in the margin in plain words.
- **Step** runs one line at a time, highlighting the cells it touches and the current variable values.
- Buttons are placed on the sheet from **Do… → Add a button**.

## 7. Glossary

The only technical words the interface may use: *sheet, row, column, cell, heading, formula, rule, total, name, list, script, button, form, check, submit, service, extension, problem.* Not used: function argument, range, array, boolean, null, exception, syntax, macro (users see "script").
