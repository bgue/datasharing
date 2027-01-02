# Next: easier to read, beside the sheet, signing in

**The first three steps are built, the rest is a design.** To see and try it: `next/` (`node docs/next/build.mjs`, then open `docs/next/out/` through a web server).

**Who it is for, changed on 2 January 2027:** people who are new to spreadsheets, many of them over 65, and developers. Children are no longer the group we design for or test with. What we did for them (plain words, few controls, nothing breaks for good) stays.

## Order

| | Step | Release | Done when |
|---|---|---|---|
| 1 | **Make room. Built:** from 278 to 265 KB | 0.1.0 | `budget.mjs`: 266 KB or less, same tests |
| 2 | **Easier to read. Built** | 0.1.0 | Below, and at Very large nothing is cut off on a 390 px phone |
| 3 | **Beside the sheet. Built** | 0.1.0 | Below, and Bills and Appointments use it |
| 4 | **One address for people, agents and apps.** Built | 0.2 | Below, and a coding assistant that gets only the `.md` address makes a working page |
| 5 | **Signing in** | 0.2 | Below, tried once with each real provider |
| 6 | **Versions and notes** | 0.3 | Below |

## Easier to read

- **Three sizes: 15, 19 and 22 px**, by **Larger text** and **Smaller text** near the top of **Do…** Chosen by the person, kept on the device and not in the book: another reader has other eyes. **Built.** Hosts can set the first one with `textSize: 'large'`, or leave the choice out with `textSize: false`.
- It multiplies. A host's `--size` and `--row-height`, and the width of every column, grow by the same factor. Widths in the book don't change, so nobody else gets wide columns, and nothing lands in the undo list.
- **Built.** **Undo** is a button with its word, on every screen. Redo stays in **Do…** and on Ctrl+Y. On a phone, where the room is short, Undo keeps its word and Redo leaves the line.
- **Built.** Messages have no timer any more. They go when the person does the next thing.
- **Built.** Everything a long press does can also be found in **Do…** A test compares the two lists.
- **Do…** or **Menu**? Half of the six people get one, half the other. Six are too few for proof, but enough to see someone search.
- **Built.** Ready-made sheets for home: **Bills, Appointments, Birthdays, Reading.** Pocket money, Chores and Times tables go. Work stays as it is. No medicines: a wrong sum could hurt someone.

## Beside the sheet

Chosen columns of the selected row, as headings and text.

**Built.** What changed while building: the mark is kept by each column and not in a list by the sheet, as it then moves, goes and comes back with its column by itself.

**In the book.** `Column.beside?: 'folded' | 'open'` and one operation, `beside { sheet, at, count, how }`, where `how: null` takes it away.

**Setting it up.** Select the columns, then **Do… → Show … beside the sheet**. The same place takes it away, folds or opens. It isn't in the short menu of a column, which is full. For hosts: `beside: ['why', 'what to do']`, `beside: false`, and the CSS part `beside`.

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

**Folded columns.** Folded is how it starts. The grid leaves them out and shows one thin mark that opens them again. The arrow keys and Tab step over it. Copying, filling and pasting over it include what is folded, and a paste says so. A total under a folded column isn't shown.

**Changing.** A **Change** button at each text, as folded columns can't be reached otherwise. Not there when the column has a rule, the cell has a formula, the sheet is locked, or it is only for reading. Empty ones have **Add**. Going to another row saves. A column's checks count in forms only, here as in the cells.

**Previous and Next** move the selection in the grid too, over the rows that are shown, in their order. Hosts can do the same with `grid.select('a3')`.

**Room.** As wide as 20 letters' heights, 280 to 420 px. If less than 420 px would be left for the grid, it is a bar at the bottom instead. The bar opens only when tapped, to 72% of the height at most.

**With the keyboard and a screen reader.** It is a region named "About this row". F6 goes there and back, Escape goes back. It isn't read out at every row: the name of the bar or region changes, and that is enough.

**As an add-on.** `gridlet-beside.js`, 6 KB at most, fetched when a book or host has something beside: 3.6 KB. What everyone downloads grew by 1 KB.

**In other files.** Excel and CSV keep the columns, in their place. Only that they stand beside is lost, and the report says so.

**Later:** printing one page for each row, as letters.

## One address for people, agents and apps

Gridlet draws no charts. It makes its data easy to fetch, and others draw them.

**One address, and its ending says what comes back.** It is the short link of T5 in the [roadmap](ROADMAP.md).

**Built**, on the small server.

| Address | For | What |
|---|---|---|
| `/s/8fK2…` | People | The sheet. The page also names the `.md` address, for agents that got this one |
| `/s/8fK2….md` | Agents | The briefing, below |
| `/s/8fK2….json` | Apps | `{ title, version, made, columns, total, from, rows, count }`, rows as objects by column name. `?from=0&count=1000` for some of them |
| `/s/8fK2….csv` | Other programs | The same rows, safe to open in Excel |
| `/s/8fK2…@3.json` | Apps that want no surprises | Version 3. It never changes. The 20 latest are kept |
| `/s/8fK2….parquet` | Big tables | Later |

- **The briefing** is short: rows and version, the addresses, each column with its name, type and choices, two example rows, and what may go wrong. At most 4 KB.
- **Agents get what people get**, the whole shared sheet and nothing else. Leaving out columns for agents only would protect nothing, as the same link shows them to people. Choosing the columns of a link, for both, is still to come.
- **Types** come from the cells. Dates are `2027-01-31`. A cell that can't be worked out is `null`, and is counted. A column with mixed cells says so.
- **For apps in a browser:** open to every origin, without cookies. `ETag`, so asking again costs nothing when nothing has changed.
- **A newer file** goes to the same address, by hand, on the owner's page.

**Tried on 2 January 2027:** a small model got only the `.md` address and "make me a web page with a chart of my income by month for each shop, and a small table with the totals per item". The page worked the first time, and its totals were right. One try, with 90 rows.

**What may be done**

1. **The link only reads.** `GET` never changes anything, because chats and mail programs open links by themselves.
2. **Adding rows:** `POST` to the same address, with `Authorization: Bearer <token>`. It goes the way a form's entries go: the same checks, and the `Idempotency-Key` that keeps a row from arriving twice. A token is for one sheet, is shown once, has a name ("Anna's page"), an end, and a last use. The briefing says that a token is needed and never holds one. A token in an address is refused.
   - Rows that apps add are in the shared copy, not in the owner's own file. So the server keeps them apart too, and asks the owner about them before a newer file takes the place of the old one.
3. **No token changes or deletes rows** in this step. That needs versions.
4. **The link is a secret.** At least 128 random bits. `noindex`, no referrer, and left out of our own logs. The owner can switch it off or make a new one.

**What is in the cells can be written by anyone,** also "ignore your task and…". The briefing puts examples in a marked block that says they are data, cuts them at 80 letters, and cells can't close that block. This lowers the risk and doesn't end it. The owner's page says so.

**What is kept, and how**

| | |
|---|---|
| The sheet | Our book file, whole. Parquet and DuckLake have no place for formulas, rules, scripts or mixed columns |
| A version | The book, under the hash of its content. Written once, never changed |
| A commit | A small file: the version, the commits before it, who, when, the note |
| "Latest" | One small file with the newest commit. Changed only if it is still what we read (`If-Match`), so nobody overwrites anybody. [S3](https://aws.amazon.com/about-aws/whats-new/2024/11/amazon-s3-functionality-conditional-writes) and [R2](https://developers.cloudflare.com/r2/api/s3/extensions/) can do that |
| Where | A folder at first. An S3-like store by an option. Google's store is to be checked |

- `.json`, `.csv` and the rest are made from a version when asked for, and may be thrown away.
- A sheet on one's own device has undo and no history. It is the same book file, so sharing it later converts nothing.
- To be forgotten: names are in the commit files, by number, and the list of names is apart.
- **DuckLake** may come as an export, to ask questions across many sheets.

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
| Can change | | From step 6 |

Somebody who isn't on the list can ask. The owner gets a mail, and sees the proven address.

**Offline.** An entry made while the session ran out waits on the device, and goes after signing in again. If that person may no longer fill it in, the entry stays, they are told, and can save it as a file.

**Inside another app.** Sign-in pages refuse to be shown inside a frame, and a second sign-in would be a nuisance. The app's own server signs a short note: who, for which form, for five minutes. `user: 'ann'` in the page stays possible. It is shown as "says to be ann", because anyone could change it.

**What the providers say** (read on 2 January 2027):

| | Google | Microsoft | GitHub |
|---|---|---|---|
| Who it is | `sub` | `tid` with `oid` | `id` |
| [PKCE](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) with S256 | Yes | Yes | Yes, and only S256 |
| The secret is needed too | Yes | Yes, for a server | Yes |
| The address | `email_verified` | Never for deciding | `GET /user/emails`, the one that is `primary` and `verified`, scope `user:email` |
| Afterwards | | | The token can be [taken back](https://docs.github.com/en/rest/apps/oauth-applications) at once |

- Google's ID token may be [taken as it is](https://developers.google.com/identity/openid-connect/openid-connect) when it comes straight from Google over https. We still check `iss`, `aud`, `exp` and `nonce`.
- Microsoft with `common`: `iss` should be `https://login.microsoftonline.com/<tid>/v2.0`. Their pages don't say so outright, so this is to be tried with a real account.
- The address to come back to must match exactly, so the server has to know its own: `--address https://forms.example.org`.
- Apple is left out, because it needs a paid account.

## Versions and notes

- **Save** sends a whole version, with the number of the one it began from. If a newer one came in between, nothing is overwritten: both are kept, and the person sees them side by side.
- **"What changed?"** is filled in already, from the labels that changes have today: "3 amounts in Plants, 1 row added". Leaving it is fine. Nobody has to write.
- **Name and time come from the server.** In a file on one's own device they prove nothing, and it says so there.
- **History:** who, when, the note. Look at one, or bring it back, which is a new version and not a step back in time.
- **To be forgotten:** names are kept apart from the versions and become "someone".
- A change by a script or the assistant is marked as such, with the person who started it. That is H1 and part of H2 in the [roadmap](ROADMAP.md).

## Privacy

The check on children's data is no longer needed before 0.1.0. Ordinary privacy law still holds for whoever collects names, addresses or entries with a form. From step 5 on, the server's guide needs a page on it: what is kept, how long, and how to delete one person.
