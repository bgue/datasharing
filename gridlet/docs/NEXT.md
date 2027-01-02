# Next: easier to read, beside the sheet, signing in

**A design, not built.** To see and try it: `next/` (`node docs/next/build.mjs`, then open `docs/next/out/` through a web server).

**Who it is for, changed on 2 January 2027:** people who are new to spreadsheets, many of them over 65, and developers. Children are no longer the group we design for or test with. What we did for them (plain words, few controls, nothing breaks for good) stays.

## Order

| | Step | Release | Done when |
|---|---|---|---|
| 1 | **Make room.** Take at least 12 KB out of what everyone downloads | 0.1.0 | `budget.mjs`: 266 KB or less, same tests |
| 2 | **Easier to read** | 0.1.0 | Below, and at Very large nothing is cut off on a 390 px phone |
| 3 | **Beside the sheet** | 0.1.0 | Below, and Bills and Appointments use it |
| 4 | **Signing in** | 0.2 | Below, tried once with each real provider |
| 5 | **Versions and notes** | 0.3 | Below |

## Easier to read

- **Three sizes: 15, 18 and 22 px**, under **Do… → Text size**. Chosen by the person, kept on the device and not in the book: another reader has other eyes. Hosts can set the first one with `textSize: 'large'`, or leave the choice out with `textSize: false`.
- It multiplies. A host's `--size` and `--row-height`, and the width of every column, grow by the same factor. Widths in the book don't change, so nobody else gets wide columns, and nothing lands in the undo list.
- **Undo** is a button with its word, on every screen. Redo stays in **Do…** and on Ctrl+Y. On a phone, where the room is short, Undo keeps its word and Redo leaves the line.
- Messages have no timer any more. They go when the person does the next thing.
- Everything a long press does can also be found in **Do…** A test compares the two lists.
- **Do…** or **Menu**? Half of the six people get one, half the other. Six are too few for proof, but enough to see someone search.
- Ready-made sheets for home: **Bills, Appointments, Birthdays, Reading.** Pocket money, Chores and Times tables go. Work stays as it is. No medicines: a wrong sum could hurt someone.

## Beside the sheet

Chosen columns of the selected row, as headings and text.

**In the book.** `Sheet.beside?: { columns: ColId[], fold: boolean }` and one operation, `beside { sheet, columns, fold }`, where an empty list takes it away. By id, so moving, inserting and sorting don't disturb it. A deleted column leaves the list, and undo brings it back. Older versions must keep what they don't know when they save.

**Setting it up.** Select the columns, then **Do… → Show beside the sheet**. From a column's own menu, one column joins or leaves. For hosts: `beside: ['why', 'what to do']`, `beside: false`, and the CSS part `beside`.

| | |
|---|---|
| Title | The first column that isn't beside. Empty: "Row 7" |
| Heading | The column's name, or its letter |
| Text | As the cell shows it, so dates and money look the same. Line breaks stay. Empty ones are left out |
| A problem in a cell | Its sentence, as in the grid |
| To tap | `https:` addresses, mail addresses and phone numbers. Nothing else, and never `javascript:` or `data:`. Web addresses open in a new tab, without telling where from |
| Never | HTML, Markdown or pictures |
| Several rows selected | The one with the active cell |
| A row without anything | "There is nothing beside this row." |
| While a text is being changed | The panel stays on that row until it is saved or left |

**Folded columns.** Folded is how it starts. The grid leaves them out and shows a thin mark that opens them again. Today only rows can be hidden, so this is new in the grid: selecting, filling, pasting and the arrow keys must pass over them, and say so when a paste lands there. **This is the riskiest part.** If it takes too long, 0.1.0 can go without folding.

**Changing.** A **Change** button at each text, as folded columns can't be reached otherwise. Not there when the column has a rule, the cell has a formula, or the sheet is only for reading. Checks of the column count here too.

**Previous and Next** move the selection in the grid too, over the rows that are shown, in their order. That needs a public `grid.select('a3')`, which hosts have missed as well.

**Room.** As wide as 20 letters' heights, 280 to 420 px. If less than 420 px would be left for the grid, it is a bar at the bottom instead. The bar opens only when tapped, to 72% of the height at most.

**With the keyboard and a screen reader.** It is a region named "About this row". F6 goes there and back, Escape goes back. It isn't read out at every row: the name of the bar or region changes, and that is enough.

**As an add-on.** `gridlet-beside.js`, 6 KB at most, fetched when a book or host has something beside. What everyone downloads grows by 1 KB at most.

**In other files.** Excel and CSV keep the columns, in their place. Only that they stand beside is lost, and the report says so.

**Later:** printing one page for each row, as letters.

## Signing in

Off unless the server is started with it. Without it, all stays as it is: one key, and links.

**Ways in:** a code by email, Google, Microsoft, GitHub. Each is there only when whoever runs the server has set it up.

- **On the server**, by the authorization code flow with PKCE, `state` and `nonce`. The page never holds a token. We ask only for the name and the address, and throw the provider's tokens away afterwards.
- **A person is a number, not an address.** Google: `sub`. Microsoft: `tid` with `oid`. GitHub: `id`. Both [Google](https://developers.google.com/identity/openid-connect/reference) and [Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference) say an address must not be used for this.
- **The owner's list holds addresses**, because people know those. So the first time, the address must be proven: Google with `email_verified`, GitHub with its verified main address, Microsoft **always** with a code by email. Then the number is tied to the line in the list, and a later change of address opens nothing.
- **"Everyone at club.example"** needs more than the end of an address. Google: the `hd` claim. Everyone else: a code sent to that address, again every 30 days.
- **The code:** six digits, 10 minutes, five tries, used once, kept only as a hash, tied to the browser that asked. Limits per address and per network. The answer is the same whether or not someone is on the list.
- **The session:** a cookie (`HttpOnly`, `Secure`, `SameSite=Lax`), 30 days, ended by **Sign out** and by the owner. On a shared tablet, **Sign out** also clears what is kept there, after a warning if entries still wait.
- **The server's key still works**, so nobody locks themselves out.

**What people may do**

| | Form | Sheet |
|---|---|---|
| Can read | Earlier entries, if the owner allows that for the form | Yes |
| Can fill in | Yes | |
| Can change | | From step 5 |

Somebody who isn't on the list can ask. The owner gets a mail, and sees the proven address.

**Offline.** An entry made while the session ran out waits on the device, and goes after signing in again. If that person may no longer fill it in, the entry stays, they are told, and can save it as a file.

**Inside another app.** Sign-in pages refuse to be shown inside a frame, and a second sign-in would be a nuisance. The app's own server signs a short note: who, for which form, for five minutes. `user: 'ann'` in the page stays possible. It is shown as "says to be ann", because anyone could change it.

**Open:** the exact GitHub and Apple rules aren't checked yet. Apple is left out because it needs a paid account.

## Versions and notes

- **Save** sends a whole version, with the number of the one it began from. If a newer one came in between, nothing is overwritten: both are kept, and the person sees them side by side.
- **"What changed?"** is filled in already, from the labels that changes have today: "3 amounts in Plants, 1 row added". Leaving it is fine. Nobody has to write.
- **Name and time come from the server.** In a file on one's own device they prove nothing, and it says so there.
- **History:** who, when, the note. Look at one, or bring it back, which is a new version and not a step back in time.
- **To be forgotten:** names are kept apart from the versions and become "someone".
- A change by a script or the assistant is marked as such, with the person who started it. That is H1 and part of H2 in the [roadmap](ROADMAP.md).

## Privacy

The check on children's data is no longer needed before 0.1.0. Ordinary privacy law still holds for whoever collects names, addresses or entries with a form. From step 4 on, the server's guide needs a page on it: what is kept, how long, and how to delete one person.
