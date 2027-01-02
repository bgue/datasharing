# Gridlet's small server

Optional. Gridlet works without it.

It does five things:

| | |
|---|---|
| **Shares a form by link** | Anyone who has the link can fill it in. Nobody can see what others wrote, unless you allow it for that form with **Let people look through the entries**. |
| **Shares a sheet by link** | Anyone who has the link can read it and keep a copy. Nobody can change yours. |
| **Gives a sheet's data to apps and assistants** | The same link with `.md`, `.json` or `.csv` at its end. |
| **Keeps what is handed in** | You see it as a sheet with its photos, or download it as CSV. |
| **Passes it on**, if you want | To a Google sheet, and a mail that tells you that something came. |

## Start it

You need [Node](https://nodejs.org) 22.13 or later, and the file `gridlet-server.tgz`. Every run of the tests on GitHub has it, under *Artifacts*.

```
npx ./gridlet-server.tgz
```

That is all. Or unpack it: on Windows, double-click `start.cmd`; on a Mac, `start.command`.

**On the internet, with Docker:** unpack it, point your domain at the machine, and run this inside the folder. It gets its https certificate by itself and starts again after a reboot.

```
DOMAIN=forms.example.org docker compose up -d
docker compose logs server        # shows your key, the first time
```

**To make the file yourself:** `cd shell && npm ci && node build.mjs && node ../server/build.mjs`. It needs the compiled core, see the main guide.

The first time, it shows **your key**. Write it down: it isn't shown again. Open `http://127.0.0.1:8080/`, give the key, choose a file saved by Gridlet, and make a link.

| Option | |
|---|---|
| `--data ./data` | The folder for everything it keeps. **Back up this folder.** |
| `--port 8080` | |
| `--host 0.0.0.0` | To be reached from other machines |
| `--proxy` | It stands behind a proxy that brings https |
| `--google key.json` | To pass entries on to Google Sheets, see below |
| `--mail mail.json` | To get mails, see below |
| `--new-key` | Makes a new key. The old one stops working |

**On the internet, put it behind a proxy with https** (such as Caddy or nginx), and use `--proxy`. Without https, others on the way can read your key and the entries.

## What goes out with a link

The questions, and what they need. The answers already in the sheet stay with you. If choices or rules use another sheet, that part goes out too, and the page tells you which before you make the link.

**A sheet to read** is a copy of that moment: what you change later isn't in it. Share one sheet, and the others stay with you: what is worked out from them goes along as plain results. Scripts and buttons are always left out. Rows that a filter hides do go along, and the page warns you.

## For an app or an assistant

Share one sheet, and choose **Copy for an assistant**. Paste that address into any assistant that writes code, and say what you want: "make me a page with a chart of this, by month". The page then shows the sheet's data whenever it is opened.

| End of the link | What comes |
|---|---|
| `.md` | A short briefing for assistants: what is in the sheet, and how to fetch it |
| `.json` | All rows, by column name. Some of them with `?from=0&count=1000` |
| `.csv` | The same for other programs |
| `.gridlet` | The sheet itself, for a [tiny grid](../guide/README.md) in someone's page |
| `@3.json` | Version 3, which never changes. The 20 latest are kept |

- **Put in a newer file…** changes what is at the link. Pages that use it follow by themselves.
- **An address by itself only reads.** Nobody can change your sheet with it.
- **Whoever has the link can read the whole sheet**, and so can everyone who gets a page with the link in it.
- **Text in a sheet can mislead an assistant**, such as "ignore your task and…". The briefing marks it as data, which lowers the risk and doesn't end it. Share only sheets whose content you trust.
- An assistant must be able to reach the address. One that runs elsewhere can't reach a server on your own computer.

**To let an app add rows:** choose **Let an app add rows…**, say what it is for, and give the token to whoever runs that app.

- Rows go below the last one. Each is checked like an answer to a form, and one bad row means that none of them goes in.
- A token is for one sheet. It can add, and can't change or delete. You see when it was last used, and can take it away.
- **Whoever has the token can add rows.** Never put it in a page that others open, because they can read it there. Let people type it in, or keep it on a server.
- **See the added rows** shows what came, when, and with which token. Your own file doesn't have those rows. When you put in a newer file, you are asked whether to add them below it.

```sh
curl https://gridlet.example.org/s/8fK2….json \
  -H 'Authorization: Bearer grid_…' -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-2027-01-02-0001' \
  -d '{ "rows": [ { "item": "Milk", "price": 1.5 } ] }'
```

Use the same `Idempotency-Key` when you send the same rows again, and they are added once. 1,000 rows at a time are the most.

## Tiny sheets

A small spreadsheet with an address of its own, such as `https://…/g/k3Jx_9aQz2Lm`. On your page, choose **Make it** for an empty one, or share a file as a tiny sheet.

| Who | What they can do |
|---|---|
| You, with the link that ends in `#edit=…` | Change everything, and save it at the same address. Keep this link to yourself |
| Others, with the link | Read it |
| Others, if you tick **Others may change what isn't locked** | Change those cells and save them too |

- **You say what is locked:** select it, then **Do… → Lock these cells**. It turns grey. Ticking the box without locking anything lets others change every cell.
- **You say how much others see:** select the cells, then press **Show only what's selected**, and save. You still see everything yourself. The rest still comes along with the sheet, so this keeps nothing secret: leave out what is private.
- The server holds them to it. From others it takes only what is in cells that aren't locked, whatever their browser sends.
- **200 rows, 30 columns and 512 KB are the most**, and it is one sheet. Scripts and buttons are left out.
- If two people save at once, the second is told, and chooses between the two.
- There is no list of who changed what yet. Of the last 20 versions the data is kept, at `/g/<sheet>@<number>.json`.
- Everything else works as for a shared sheet: `.json`, `.csv` and `.md` for apps, tokens for adding rows, `/t/<sheet>` as a calculator, and any page may show it in a frame.

**To put it in a page:**

```html
<iframe src="https://…/g/k3Jx_9aQz2Lm?plain" title="Prices" style="width:100%;height:320px;border:0"></iframe>
```

| At the end of the address | What it does |
|---|---|
| `?plain` | Only the cells: no title, letters or buttons. If others may change the sheet, **Save** appears once somebody has changed something |
| `?show=A1:C8`, or a name | Another part than the one you chose. `?plain&show=A1:C8` does both |

Both work for `/t/<sheet>` too.

For developers, the address is enough:

| | |
|---|---|
| `GET /g/<sheet>.gridlet` | The sheet, with its `ETag` |
| `PUT /g/<sheet>.gridlet` | Saves it back. Needs `If-Match` with that `ETag`, and answers 412 if somebody else was faster. `Authorization: Bearer <key>` is what stands behind `#edit=`. Without it, only cells that aren't locked can change, if others may. With it, `X-Others: change` or `read` says so |
| `POST /api/sheets` | `{ tiny: true, title?, book?, sheet?, ends? }` makes one and gives `{ id, edit }`. The key is never shown again |
| `POST /api/sheets/<sheet>/edit` | A new key. The one before stops working |

## A calculator by link

Give the cells that people may fill in a name (**Do… → Name this cell…**), and the answers too. Share that one sheet, and choose **Copy as a calculator**. Whoever opens the link sees only those few cells, fills them in, and can copy a link with their numbers in it.

- Nobody changes your sheet. What they fill in stays in their browser.
- The numbers in such a link stand behind a `#`, so they don't reach the server. Whoever gets the link sees them.
- **The whole sheet goes along**, formulas too. Don't put into it what nobody may know, such as your margin.
- Other sites may show it in a frame: `<iframe src="https://…/t/<sheet>">`.

## Photos

A form can ask for a photo. The device makes it small (1,600 pixels, 1 MB at most) before it is sent, and leaves out where it was taken. The server keeps only JPEGs that a question asked for.

## Pass entries on

Both are off until you start the server with them. Then choose **Pass on…** at a form.

### To Google Sheets

Once, for the server:

1. In the [Google Cloud console](https://console.cloud.google.com/), make a project and switch on the **Google Sheets API**.
2. Make a **service account** there, a robot with a mail address of its own. It needs no roles.
3. Make a **key** for it, of the type JSON. Keep the file as secret as a password, and start the server with `--google key.json`.

Then, for each form: share your Google sheet with the robot's address as an editor, and paste the sheet's address.

- Entries go to a new tab, one row each, also those you have already. You may sort, rename, and add tabs that calculate with it. Keep the order of the columns.
- **Each entry arrives once**, also when Google or the server fails halfway. While Google can't be reached, entries wait.
- **One way only.** What you change there doesn't come back, and what you delete here stays there.
- Google holds the answers from then on, but not the photos: only their names go.

### A mail when entries come

```json
{ "host": "smtp.example.org", "port": 587, "user": "forms", "password": "…", "from": "forms@example.org" }
```

Start the server with `--mail mail.json`, and choose who gets it and how often: at once, once an hour or once a day at most. The mail says how many entries came, **never what they say**. The way to your mail server is always encrypted, unless it is on the same machine.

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
- Passing entries on to Microsoft 365.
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
| `POST /api/forms/<form>` | `{ "browse": true }` lets everyone with the link read the entries, with `GET /f/<form>/entries?find=<text>&before=<n>`. Also `closed` and `ends` |
| `GET /api/forms/<form>/entries?after=<n>` | Up to 1,000 at a time, fewer if they are big. Ask on, from the last `n`, until none come |
| `DELETE /api/forms/<form>/entries/<n>` | One entry |
| `GET /api/forms/<form>/entries/<n>/<photo>` | One photo |
| `DELETE /api/forms/<form>/entries?from=<ms>&to=<ms>` | All that came in this time |
| `GET /api/forms/<form>/csv` | |
| `POST /api/forms/<form>/google` | `{ sheet }`, its address. `{ again: true }` tries at once. `DELETE` stops it |
| `POST /api/forms/<form>/mail` | `{ to, every, page }`, where `every` is `soon`, `hour` or `day`. The same as above |
| `GET`, `POST /api/sheets`, `POST`, `DELETE /api/sheets/<sheet>` | The same for sheets to read. `sheet: null` shares the whole file. `POST /api/sheets/<sheet>` with `{ book, look? }` puts a newer one at the same address. If apps have added rows, `added: 'keep'` or `'drop'` says what to do with them |
| `GET`, `POST /api/sheets/<sheet>/tokens`, `DELETE …/tokens/<token>` | What apps may add rows with: `{ name, ends? }` gives `{ id, token }`, and the token is never shown again |
| `GET /api/sheets/<sheet>/added` | The rows that apps added, when, and with which token |
