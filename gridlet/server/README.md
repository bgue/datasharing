# Gridlet's small server

Optional. Gridlet works without it.

It does three things:

| | |
|---|---|
| **Shares a form by link** | Anyone who has the link can fill it in. Nobody can see what others wrote. |
| **Shares a sheet by link** | Anyone who has the link can read it and keep a copy. Nobody can change yours. |
| **Keeps what is handed in** | You see it as a sheet with its photos, or download it as CSV. |

## Start it

You need Node 22 or later, and nothing else.

```
cd shell && npm ci && node build.mjs     # needs the compiled core, see the main guide
node ../server/build.mjs                 # makes server/out/
node --disable-warning=ExperimentalWarning ../server/out/main.mjs --data ./data
```

The first time, it shows **your key**. Write it down: it isn't shown again. Open `http://127.0.0.1:8080/`, give the key, choose a file saved by Gridlet, and make a link.

| Option | |
|---|---|
| `--data ./data` | The folder for everything it keeps. **Back up this folder.** |
| `--port 8080` | |
| `--host 0.0.0.0` | To be reached from other machines |
| `--proxy` | It stands behind a proxy that brings https |
| `--new-key` | Makes a new key. The old one stops working |

**On the internet, put it behind a proxy with https** (such as Caddy or nginx), and use `--proxy`. Without https, others on the way can read your key and the entries.

## What goes out with a link

The questions, and what they need. The answers already in the sheet stay with you. If choices or rules use another sheet, that part goes out too, and the page tells you which before you make the link.

**A sheet to read** is a copy of that moment: what you change later isn't in it. Share one sheet, and the others stay with you: what is worked out from them goes along as plain results. Scripts and buttons are always left out. Rows that a filter hides do go along, and the page warns you.

## Photos

A form can ask for a photo. The device makes it small (1,600 pixels, 1 MB at most) before it is sent, and leaves out where it was taken. The server keeps only JPEGs that a question asked for.

## What it promises

- **Every entry is checked again here**, by the same engine as in the page. What a rule works out is worked out again.
- **An entry is kept once**, even if a tablet sends it many times. The entry is on the disk before the tablet is told so.
- **A closed form takes nothing new**, except entries that say they were made before it ended by date, for two weeks after. A tablet may have been offline. Somebody who knows how could claim that; close the form by hand to stop everything at once.
- **CSV files are safe to open in Excel**: a text can't turn into a formula.

## Limits

| | |
|---|---|
| One entry with its photos | 30 MB, of which the answers 256 KB. 50 rows |
| One photo | 2 MB, though Gridlet sends 1 MB at most |
| Photos from one address | 300 MB an hour. More wait on the device and go later |
| A file you share | 30 MB. What a form needs of other sheets, 4 MB |
| One form | 100,000 entries, or 2 GB of them. Then new ones wait on people's devices until you make room: **Delete some…** takes out all that came between two times |
| From one address | 120 entries a minute, 120 times opening a form, 10 wrong keys a minute |
| Working out one entry | 5 seconds |

## Not there yet

- One key for everything: no accounts for several owners.
- Passing entries on to Google Sheets or Microsoft 365.
- Checks made by scripts are left out.
- The page of a form needs a connection to open. Once open, entries wait on the device until there is one.
- What it keeps isn't encrypted. Use an encrypted disk for anything personal.

## For developers

A form is also an ordinary service. `POST /f/<form>/entries` takes the messages of [SPEC 8.3](../docs/SPEC.md). For the owner, with `Authorization: Bearer <key>`:

| | |
|---|---|
| `GET /api/forms` | All forms |
| `POST /api/forms` | `{ book, sheet, title?, ends?, look? }`. With `look: true` it only tells what would go out |
| `POST /api/forms/<form>` | `{ closed?, ends? }`, `ends` in milliseconds or `null` |
| `DELETE /api/forms/<form>` | With all its entries |
| `GET /api/forms/<form>/entries?after=<n>` | Up to 1,000 at a time, fewer if they are big. Ask on, from the last `n`, until none come |
| `DELETE /api/forms/<form>/entries/<n>` | One entry |
| `GET /api/forms/<form>/entries/<n>/<photo>` | One photo |
| `DELETE /api/forms/<form>/entries?from=<ms>&to=<ms>` | All that came in this time |
| `GET /api/forms/<form>/csv` | |
| `GET`, `POST /api/sheets`, `POST`, `DELETE /api/sheets/<sheet>` | The same for sheets to read. `sheet: null` shares the whole file |
