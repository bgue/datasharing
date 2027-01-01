// What a model has to know: the language, in a page, and the sheets that are there. And a grammar that lets it write nothing else.

/** `sheets`: [{ name, columns: [name], rows: [[value]] }], with the first few rows. */
export function teach(sheets) {
  const like = v => v === null ? 'blank' : typeof v === 'string' ? JSON.stringify(v.slice(0, 30)) : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  const seen = sheets.map(s => `Sheet ${place(s.name)}, ${s.count} rows. Columns: ${s.columns.map(place).join(', ')}.\nFirst rows:\n${s.rows.slice(0, 3).map(r => r.map(like).join(' | ')).join('\n')}`).join('\n\n');
  const S = sheets.find(s => s.columns.length) ?? { name: 'Sheet1', columns: ['item', 'price'] }, s = place(S.name);
  return `You write short scripts for a spreadsheet. Answer with the script only, no explanation.

The language:
repeat for each row in ${s} … end      goes over the rows; inside, row.column is a cell
if … then … else if … then … else … end
set row.column to value
insert row in ${s} with column: value, column: value
delete row                          inside repeat
sort ${s} by column down            without "down": smallest first
set count to 0, add 1 to count      count, total, best, found and note are the only variables. Set them before a repeat
tell "text" & value                 to answer a question
Comparisons: is, is not, <, >, <=, >=, contains. Joined with and, or, not ( … ). & joins text.
Functions: sum(${s}.column), average(…), min(…), max(…), howmany(${s}.column), round(x, 2), upper(x), lower(x), trim(x), isblank(x), today(), left(x, n), right(x, n), length(x)
Functions take whole columns. To count or add up only some rows, use repeat with if.
Percentages: "10% more" is * 1.1, "20% off" is * 0.8.

Use tell only to answer a question, or to say that you can't. Do only what is asked. Columns that aren't mentioned stay as they are.

Examples, for a sheet Pets with the columns name, kind, weight, fee and fed (yes or no).
Request: double the fee for cats
repeat for each row in Pets
  if row.kind is "cat" then
    set row.fee to row.fee * 2
  end
end
Request: Milo's fee is 30, not 25
repeat for each row in Pets
  if row.name is "Milo" then
    set row.fee to 30
  end
end
Request: all dogs have been fed
repeat for each row in Pets
  if row.kind is "dog" then
    set row.fed to yes
  end
end
Request: Bun is a new rabbit, weighs 2
insert row in Pets with name: "Bun", kind: "rabbit", weight: 2
Request: how many dogs are heavier than 20?
set count to 0
repeat for each row in Pets
  if row.kind is "dog" and row.weight > 20 then
    add 1 to count
  end
end
tell count
Request: what do we get for the cats?
set total to 0
repeat for each row in Pets
  if row.kind is "cat" then
    add row.fee to total
  end
end
tell total
Request: what do all the fees come to?
tell sum(Pets.fee)
Request: what is the biggest weight?
tell max(Pets.weight)
Request: which pet is the lightest?
repeat for each row in Pets
  if row.weight is min(Pets.weight) then
    tell row.name
  end
end
Request: heaviest first
sort Pets by weight down
Request: from light to heavy
sort Pets by weight
Request: remove everything without a name
repeat for each row in Pets
  if isblank(row.name) then
    delete row
  end
end
Request: paint the cats green
tell "I can't do that with a script."

The spreadsheet now:
${seen}`;
}

/** A name as scripts write it. */
export const place = n => /^\p{L}[\p{L}\d_]*$/u.test(n) && !/^[a-z]{1,3}\d+$/i.test(n) ? n : `[${n}]`;

const FUNCTIONS = ['sum', 'average', 'min', 'max', 'howmany', 'round', 'upper', 'lower', 'trim', 'isblank', 'today', 'left', 'right', 'length'];
const quoted = s => JSON.stringify(s), any = list => list.map(quoted).join(' | ');
/**
 * The part of the language that is taught, as xgrammar reads EBNF, with the names that are really there.
 * Text has no greatest length here: a counted repeat of so many kinds of letters takes WebLLM 8 seconds to prepare, and this 0.06.
 * So a script can always be read, and can't name a column that doesn't exist. Whether it does what was meant is another matter.
 */
export function grammar(sheets) {
  const some = sheets.filter(s => s.columns.length), columns = [...new Set(some.flatMap(s => s.columns))].map(place), I = ['', '  ', '    ', '      '];
  const inner = I.slice(1).map((pad, i) => {
    const n = i + 1, deeper = n < 3;
    return `b${n} ::= (${quoted(pad)} s${n} "\\n"){1,12}
s${n} ::= set | add | tell | "delete row" | insert | "stop"${deeper ? ` | if${n}` : ''}
${deeper ? `if${n} ::= "if " expr " then\\n" b${n + 1} (${quoted(pad)} "else if " expr " then\\n" b${n + 1}){0,4} (${quoted(pad)} "else\\n" b${n + 1})? ${quoted(pad)} "end"\n` : ''}`;
  }).join('');
  return `root ::= (top "\\n"){0,9} top
top ::= set | add | tell | insert | sort | repeat | if0
repeat ::= "repeat for each row in " sheet "\\n" b1 "end"
if0 ::= "if " expr " then\\n" b1 ("else if " expr " then\\n" b1){0,4} ("else\\n" b1)? "end"
${inner}set ::= "set " (cell | var) " to " expr
add ::= "add " expr " to " (var | cell)
tell ::= "tell " expr
insert ::= "insert row in " (${some.map(s => `${quoted(`${place(s.name)} with `)} ${sheetFields(s)} (", " ${sheetFields(s)}){0,${Math.max(0, s.columns.length - 1)}}`).join(' | ')})
sort ::= "sort " (${some.map(s => `${quoted(`${place(s.name)} by `)} (${any(s.columns.map(place))})`).join(' | ')}) " down"?
expr ::= and (" or " and){0,4}
and ::= not (" and " not){0,4}
not ::= "not (" expr ")" | compare
compare ::= sum ((" is not " | " is " | " < " | " > " | " <= " | " >= " | " contains ") sum)?
sum ::= product ((" + " | " - " | " & ") product){0,8}
product ::= value ((" * " | " / ") value){0,4}
value ::= number | text | "blank" | "yes" | "no" | call | cell | column | var | "(" expr ")"
call ::= (${any(FUNCTIONS)}) "(" (expr (", " expr){0,2})? ")"
cell ::= "row." (${any(columns)})
column ::= ${any(some.flatMap(s => s.columns.map(c => `${place(s.name)}.${place(c)}`)))}
sheet ::= ${any(some.map(s => place(s.name)))}
var ::= "count" | "total" | "best" | "found" | "note"
number ::= "-"? [0-9]{1,9} ("." [0-9]{1,4})? "%"?
text ::= "\\"" [^"\\n\\\\]* "\\""
`;
  function sheetFields(s) { return `((${any(s.columns.map(c => `${place(c)}: `))}) expr)`; }
}
