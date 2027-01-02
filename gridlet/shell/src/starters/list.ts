import type { Check, Condition, Style } from '../c1';

/** A ready-made sheet. `S` in a script, a rule or a label is the sheet's name, as scripts write it. */
export interface Starter {
  id: string; name: string; about: string; for: 'home' | 'work';
  columns: { name: string; px?: number; style?: Style; rule?: string; total?: string; checks?: Check[]; /** As text beside the sheet. */ beside?: true }[];
  /** Rows to begin with. A `Day` is so many days from today. */
  rows: (string | number | Day | null)[][];
  /** Columns from `from`, `cols` wide, look like this when it is so. A formula is about the first row. */
  whens?: { from: number; cols: number; test: Condition; style: Style }[];
  buttons: { label: string; script: (S: string) => string }[];
}
export class Day { constructor(readonly from: number) {} }
const day = (n: number) => new Day(n), money: Style = { format: '0.00' };
const f = (text: string): Condition => ({ is: 'formula', src: { text, dialect: 'patter' } }), is = (v: string): Condition => ({ is: 'equal', to: { t: 'text', v } });
const yesNo: Check[] = [{ check: 'list', values: ['yes', 'no'] }], GOOD = '#d7f0dc', WARM = '#ffe3c2', BAD = '#ffd9d4';
/** What each different entry of a column comes to, as `Ann 12, Ben 7`. */
const each = (S: string, by: string, add: string, format: string, only = 'yes') => `  set lines to list()
  repeat for each who in unique(${S}.${by})
    set total to 0
    repeat for each row in ${S}
      if row.${by} is who and ${only} then
        set total to total + row.${add}
      end
    end
    if not isblank(who) then
      add who & " " & text(total, "${format}") to lines
    end
  end
  tell join(lines, ", ") & "."`;

export const STARTERS: Starter[] = [
  {
    id: 'bills', name: 'Bills', about: 'What to pay, by when, and what to do about each.', for: 'home',
    columns: [{ name: 'bill', px: 170 }, { name: 'due', px: 120 }, { name: 'amount', style: money, total: 'sum(amount)' }, { name: 'paid', checks: yesNo }, { name: 'what to do', px: 300, beside: true }, { name: 'who to call', px: 200, beside: true }, { name: 'last time', px: 200, beside: true }],
    rows: [['Electricity', day(4), 96.4, 'no', 'Pay online or at the bank.', 'City Power\n555-0177', 'You paid 88.10. More in winter.'], ['Telephone', day(-2), 31, 'yes', 'Nothing. The bank pays it.', '555-0140', null], ['House insurance', day(9), 412, 'no', 'Call first and ask for a better price.', 'Hill Insurance\n555-0126', 'You paid 386.00.'], ['Water', day(28), 54.2, 'no', 'Read the meter first. It is under the stairs.\nWrite the number on the bill.', 'Water office\n555-0119', 'You paid 51.75.'], ['Newspaper', day(-1), 24, 'no', 'Stop it if you no longer read it.', '555-0163', null]],
    whens: [{ from: 0, cols: 4, test: f('$D1 is "yes"'), style: { fill: GOOD } }, { from: 1, cols: 1, test: f('$B1 < today() and $D1 is not "yes" and not isblank($B1)'), style: { fill: BAD } }, { from: 1, cols: 1, test: f('$B1 >= today() and $B1 <= today() + 7 and $D1 is not "yes" and not isblank($B1)'), style: { fill: WARM } }],
    buttons: [{ label: 'What is due?', script: S => `on click of [What is due?]
  set lines to list()
  set total to 0
  repeat for each row in ${S}
    if not isblank(row.due) and row.paid is not "yes" and row.due <= today() + 7 then
      add row.bill & " " & text(row.amount, "0.00") to lines
      set total to total + row.amount
    end
  end
  if howmany(lines) = 0 then
    tell "Nothing to pay in the next 7 days."
  else
    tell "To pay by next week: " & join(lines, ", ") & ". Together " & text(total, "0.00") & "."
  end
end` }, { label: 'I paid one', script: S => `on click of [I paid one]
  ask "Which one did you pay?" from ${S}.bill into which
  if isblank(which) then
    stop
  end
  repeat for each row in ${S}
    if row.bill is which then
      set row.paid to "yes"
    end
  end
  tell which & " is paid." quietly
end` }],
  },
  {
    id: 'appointments', name: 'Appointments', about: 'When, where, and what to bring.', for: 'home',
    columns: [{ name: 'day', px: 120 }, { name: 'time' }, { name: 'what', px: 160 }, { name: 'where', px: 190 }, { name: 'bring', px: 240, beside: true }, { name: 'who to call', px: 200, beside: true }],
    rows: [[day(2), '10:30', 'Dentist', '12 Mill Street, first floor', 'The insurance card', '555-0182'], [day(12), '9:00', 'Car service', 'Hill Garage', 'The keys and the service book', '555-0155'], [day(6), '14:15', 'Lunch with Rosa', 'Station café', 'The photos', null]],
    whens: [{ from: 0, cols: 5, test: f('$A1 = today()'), style: { fill: WARM } }, { from: 0, cols: 5, test: f('$A1 < today() and not isblank($A1)'), style: { strike: true } }],
    buttons: [{ label: 'What is next?', script: S => `on click of [What is next?]
  set found to ""
  set when to 0
  repeat for each row in ${S}
    if not isblank(row.day) and row.day >= today() then
      if found is "" or row.day < when then
        set when to row.day
        set found to row.what & ", " & text(row.day, "d mmmm") & " at " & row.time & ". Where: " & row.where & ". Bring: " & row.bring & "."
      end
    end
  end
  if found is "" then
    tell "Nothing is coming up."
  else
    tell found
  end
end` }, { label: 'Soonest first', script: S => `on click of [Soonest first]
  sort ${S} by day
end` }],
  },
  {
    id: 'birthdays', name: 'Birthdays', about: 'Who is next, and how old they will be.', for: 'home',
    columns: [{ name: 'name', px: 150 }, { name: 'born', px: 130, checks: [{ check: 'date' }] }, { name: 'idea', px: 180 }, { name: 'birthday', px: 130, rule: 'if(isblank(born), "", date(year(today()) + if(date(year(today()), month(born), day(born)) < today(), 1, 0), month(born), day(born)))' }, { name: 'turns', rule: 'if(isblank(born), "", year(birthday) - year(born))' }, { name: 'days to go', rule: 'if(isblank(born), "", birthday - today())' }],
    rows: [['Rosa', day(-26290), 'Tulips'], ['Tom', day(-3270), 'A kite'], ['Ellen', day(-17500), 'The new cookbook']],
    whens: [{ from: 0, cols: 6, test: f('$F1 <= 14 and not isblank($B1)'), style: { fill: WARM } }],
    buttons: [{ label: 'Who is next?', script: S => `on click of [Who is next?]
  set best to 1000
  set found to ""
  repeat for each row in ${S}
    if not isblank(row.born) then
      if row.[days to go] < best then
        set best to row.[days to go]
        set found to row.name & " turns " & row.turns & " on " & text(row.birthday, "d mmmm") & "."
      end
    end
  end
  if found is "" then
    tell "Nobody is on the list yet."
  else
    tell found
  end
end` }],
  },
  {
    id: 'reading', name: 'Reading', about: 'Books you are reading and have read, with stars.', for: 'home',
    columns: [{ name: 'title', px: 200 }, { name: 'author', px: 150 }, { name: 'pages' }, { name: 'finished', px: 120, checks: [{ check: 'date' }] }, { name: 'stars', checks: [{ check: 'number', min: 1, max: 5, whole: true }] }],
    rows: [['The Wind in the Willows', 'Kenneth Grahame', 240, day(-40), 4], ['Treasure Island', 'R. L. Stevenson', 290, day(-12), 5], ['Black Beauty', 'Anna Sewell', 250, null, null]],
    whens: [{ from: 4, cols: 1, test: { is: 'equal', to: { t: 'number', v: 5 } }, style: { fill: GOOD } }],
    buttons: [{ label: 'How much have I read?', script: S => `on click of [How much have I read?]
  set books to 0
  set pages to 0
  repeat for each row in ${S}
    if not isblank(row.finished) then
      add 1 to books
      set pages to pages + row.pages
    end
  end
  tell "Books: " & books & ". Pages: " & pages & "."
end` }],
  },
  {
    id: 'shared-costs', name: 'Shared costs', about: 'Who paid for what, and who owes whom.', for: 'work',
    columns: [{ name: 'day', px: 120 }, { name: 'what', px: 180 }, { name: 'who' }, { name: 'amount', style: money, total: 'sum(amount)' }],
    rows: [[day(-5), 'Train tickets', 'Ann', 84], [day(-5), 'Lunch', 'Ben', 36.5], [day(-4), 'Hotel', 'Ann', 210], [day(-4), 'Taxi', 'Cy', 18], [day(-3), 'Dinner', 'Ben', 71.5]],
    buttons: [{ label: 'Who owes whom?', script: S => `# Everyone shares everything equally.
on click of [Who owes whom?]
  set people to list()
  set left to list()
  repeat for each who in unique(${S}.who)
    if not isblank(who) then
      add who to people
    end
  end
  if howmany(people) < 2 then
    tell "This needs at least two people."
    stop
  end
  set share to sum(${S}.amount) / howmany(people)
  repeat for each who in people
    set paid to 0
    repeat for each row in ${S}
      if row.who is who then
        set paid to paid + row.amount
      end
    end
    add record(who: who, more: round(paid - share, 2)) to left
  end
  set lines to list()
  # Whoever paid least pays whoever paid most, until it is even.
  repeat howmany(people) times
    set low to item(left, 1)
    set high to item(left, 1)
    repeat for each p in left
      if p.more < low.more then
        set low to p
      end
      if p.more > high.more then
        set high to p
      end
    end
    set much to high.more
    if 0 - low.more < much then
      set much to 0 - low.more
    end
    if much < 0.01 then
      stop repeating
    end
    add low.who & " pays " & high.who & " " & text(much, "0.00") to lines
    set next to list()
    repeat for each p in left
      if p.who is low.who then
        add record(who: p.who, more: round(p.more + much, 2)) to next
      else if p.who is high.who then
        add record(who: p.who, more: round(p.more - much, 2)) to next
      else
        add p to next
      end
    end
    set left to next
  end
  if howmany(lines) = 0 then
    tell "Everyone is even."
  else
    tell join(lines, ". ") & "."
  end
end` }],
  },
  {
    id: 'stock', name: 'Stock', about: 'What you have, what it is worth, and what to order.', for: 'work',
    columns: [{ name: 'item', px: 170 }, { name: 'price', style: money }, { name: 'have', checks: [{ check: 'number', min: 0 }] }, { name: 'least' }, { name: 'worth', style: money, rule: 'price * have', total: 'sum(worth)' }, { name: 'order', rule: 'if(have < least, least * 2 - have, 0)' }],
    rows: [['Paper, box', 24, 6, 4], ['Toner', 68.5, 1, 3], ['Envelopes', 7.25, 30, 10], ['Labels', 11.9, 2, 5], ['Pens, pack', 5.4, 12, 6]],
    whens: [{ from: 2, cols: 1, test: f('$C1 < $D1'), style: { fill: WARM } }],
    buttons: [{ label: 'What to order', script: S => `on click of [What to order]
  set lines to list()
  repeat for each row in ${S}
    if row.order > 0 then
      add row.order & " × " & row.item to lines
    end
  end
  if howmany(lines) = 0 then
    tell "Nothing to order."
  else
    tell "Order " & join(lines, ", ") & "."
  end
end` }, { label: 'In or out', script: S => `on click of [In or out]
  ask "What came in or went out?" from ${S}.item into what
  if isblank(what) then
    stop
  end
  ask "How many? Put a minus in front if it went out." as number into many
  if isblank(many) then
    stop
  end
  repeat for each row in ${S}
    if row.item is what then
      if row.have + many < 0 then
        tell "There are only " & row.have & "."
        stop
      end
      set row.have to row.have + many
    end
  end
end` }],
  },
  {
    id: 'timesheet', name: 'Timesheet', about: 'Hours by day and project, and what they come to.', for: 'work',
    columns: [{ name: 'day', px: 120 }, { name: 'project', px: 170 }, { name: 'hours', total: 'sum(hours)', checks: [{ check: 'number', min: 0, max: 24 }] }, { name: 'rate', style: money }, { name: 'pay', style: money, rule: 'hours * rate', total: 'sum(pay)' }],
    rows: [[day(-4), 'Website', 6.5, 55], [day(-3), 'Website', 4, 55], [day(-3), 'Training', 3, 70], [day(-2), 'Reports', 7.5, 50], [day(-1), 'Training', 5, 70]],
    buttons: [{ label: 'Hours by project', script: S => `on click of [Hours by project]
${each(S, 'project', 'hours', '0.0')}
end` }],
  },
  {
    id: 'tasks', name: 'Tasks', about: 'Who does what by when. What is late stands out.', for: 'work',
    columns: [{ name: 'task', px: 220 }, { name: 'who' }, { name: 'due', px: 120 }, { name: 'done', checks: yesNo }],
    rows: [['Write the invitation', 'Ann', day(-2), 'yes'], ['Book the room', 'Ben', day(-1), 'no'], ['Order lunch', 'Cy', day(3), 'no'], ['Print the badges', 'Ann', day(6), 'no']],
    whens: [{ from: 0, cols: 4, test: f('$D1 is "yes"'), style: { strike: true } }, { from: 2, cols: 1, test: f('$C1 < today() and $D1 is not "yes" and not isblank($C1)'), style: { fill: BAD } }],
    buttons: [{ label: 'Soonest first', script: S => `on click of [Soonest first]
  sort ${S} by due
end` }, { label: 'Clear what is done', script: S => `on click of [Clear what is done]
  set gone to 0
  repeat for each row in ${S}
    if row.done is "yes" then
      add 1 to gone
      delete row
    end
  end
  tell "Cleared: " & gone & "." quietly
end` }],
  },
];
