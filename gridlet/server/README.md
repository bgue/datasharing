# Gridlet's small server

Optional. Gridlet works without it.

It does two things:

| | |
|---|---|
| **Shares a form by link** | Anyone who has the link can fill it in. Nobody can see what others wrote. |
| **Keeps what is handed in** | You see it as a sheet, or download it as CSV. |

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

## What it promises

- **Every entry is checked again here**, by the same engine as in the page. What a rule works out is worked out again.
- **An entry is kept once**, even if a tablet sends it many times. The entry is on the disk before the tablet is told so.
- **A closed form takes nothing new**, except entries that say they were made before it ended by date, for two weeks after. A tablet may have been offline. Somebody who knows how could claim that; close the form by hand to stop everything at once.
- **CSV files are safe to open in Excel**: a text can't turn into a formula.

## Limits

| | |
|---|---|
| One entry | 256 KB, 50 rows |
| One form | 100,000 entries or 200 MB of them, a 4 MB file |
| From one address | 120 entries a minute, 120 times opening a form, 10 wrong keys a minute |
| Working out one entry | 5 seconds |

## Not there yet

- One key for everything: no accounts for several owners.
- Sharing a sheet as a link to read.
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
| `GET /api/forms/<form>/csv` | |
