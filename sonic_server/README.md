# Sonic Suite server

One small Node process (no dependencies) that:

- serves the synths in `sonic_suite/`, so links work at `https://<app>.fly.dev` before you own a domain;
- stores tapes: short links for set-ups, and tape-deck tapes as notes plus synth settings (a few KB each, no sound);
- opens trading-card QR links (`/c/<slug>`) in the right synth.

## Deploy once

This is built to be deployed once and left alone. Do these steps in order, from the repository root (where `fly.toml` and `Dockerfile` are).

**1. Name and place it.** In `fly.toml`, set `app` to a free name (it becomes `https://<app>.fly.dev`) and `primary_region` to the region nearest your players.

**2. If you'll have a domain, decide it now.** Printed card QR codes carry the address forever. In `fly.toml`, under `[env]`, add `PUBLIC_URL = "https://yourdomain.com"`. Without a domain, cards use `https://<app>.fly.dev`, which keeps working as long as the app exists.

**3. Create the app, its disk and its secrets:**

```sh
fly auth login
fly apps create <app>
fly volumes create tapes --size 3 --region <primary_region>
openssl rand -base64 32    # run twice: one value for ADMIN_TOKEN, one for CODE_PEPPER
fly secrets set --stage ADMIN_TOKEN=<first value> CODE_PEPPER=<second value>
```

Save both values in a password manager before you set them: Fly won't show them again. You need `ADMIN_TOKEN` to make card codes and take things down. `CODE_PEPPER` must never change, or printed cards stop working.

**4. Deploy, as exactly one machine** (tapes live on that machine's disk):

```sh
fly deploy --ha=false
```

**5. Domain (if any):** `fly certs add yourdomain.com`, then add the DNS records it prints. Fly renews the certificate by itself.

**6. Check it:** open `https://<your address>/healthz` (it says `"ok": true` and the free disk), then the suite itself.

**7. Make the card codes and print them** (see "Making codes for printing" below). Make all you'll ever need now. You can add more later with the same command.

That's it.

### What looks after itself

| | |
| --- | --- |
| Expiry | Tapes go 90 days after they were last opened; an hourly sweep removes them. |
| Disk | The volume grows 1 GB at a time when 80% full, up to 10 GB. Below 400 MB free, the tapes opened longest ago are removed, so uploads never stay blocked. |
| Abuse | Uploads need a card; limits per card and per network; 3 reports hide a tape. |
| Certificates | Fly renews HTTPS certificates. |
| Cost | The machine sleeps when idle and wakes on the next visit (about a second). Expect around $1–3 a month: the disk, plus the machine while in use. |
| Software | Node 24, which gets security fixes until April 2028. Nothing needs updating before then. After that it still runs, unpatched; to update, change `node:24-alpine` in the Dockerfile to the current LTS and `fly deploy --ha=false`. |

Only if you want to: `node admin.js reports` shows what was reported, and the commands under "Takedowns and reports" deal with it.

### Backups

Fly takes daily snapshots of volumes (kept 5 days by default). `fly volumes snapshots list <volume id>` shows them.

For a copy of your own, run this on your computer after minting codes, and now and then after that:

```sh
node admin.js backup backup.json
```

It holds the card codes (scrambled), the scores and any loops being passed around. Tapes and short links are not in it. The codes only work with the same `CODE_PEPPER`, so keep that somewhere safe as well. If the server is ever lost: deploy again, set the old `CODE_PEPPER`, then `node admin.js restore-backup backup.json`. It refuses to write over a server that already has codes or scores.

## Sonic cards: who can upload

**Codes are switched off at the moment.** `fly.toml` sets `REQUIRE_CARD = "0"`, because the first cards were printed without codes. Anyone who opens the site can make links, pass loops and get on the leaderboard, and each phone quietly gets its own token (`POST /api/pass`, 30 per 10 minutes per IP) so limits, turns and initials still belong to a phone. To ask for codes again, set it to `"1"` and deploy: codes already made still work, and phones that never used one are asked for it. The rest of this section is how it works with codes on.

Anyone can open the suite and play a link someone sent them. Storing something on the server (short links and tapes) needs a **Sonic card**: every printed trading card carries its own code, like `K7QM-3XPA`.

- The card's QR code is `https://<app>/c/<card>?k=<code>`. Scanning it activates the card on that phone and opens the card's synth. Kids can also type the code on the home page, or when a synth asks for it.
- Activating gives the phone a device token. Upload limits follow that token (10 per 10 minutes, 60 a day), so a whole class on one school Wi-Fi is fine.
- One code works on up to 3 phones (`MAX_DEVICES_PER_CARD`). A 4th phone takes the slot of one that has been idle for 14 days (`EVICT_IDLE_DAYS`), and is refused otherwise.
- Without a card, set-ups are sent as long links, which still work.

The server stores codes only as HMAC-SHA256 with `CODE_PEPPER`, so the printed codes exist only in the CSV you get when you make them.

### Making codes for printing

Run this on your own computer:

```sh
cd sonic_server
export SONIC_URL=https://<app>.fly.dev ADMIN_TOKEN=<your admin token>
node admin.js mint all 50 "first print run" > codes.csv      # 50 codes for every card
node admin.js mint tr808-work 200 "808 restock" > more.csv
```

Each row is `serial,card,code,url`. Print the `url` as the card's QR code, and the `code` and `serial` in small text. The serial (`tr808-work#0042`) lets you find a card later without its code. Keep the CSV private.

Codes for a card point at your current address. Before printing a big run, get your domain and set `PUBLIC_URL`, so the QR codes don't depend on the `fly.dev` name.

## The fix list

**Get a fix from Brian** is at the top of every page and in the ⋯ menu of every synth. What people write goes on the fix list on the main page, where anybody can read it, with the synth's name and their initials if they gave them. The tape on the page goes with it, or the page's loop and settings if there is no tape, unless they untick the box. The list has a button that plays it for as long as the tape is kept. `admin.js` also shows you the kind of phone:

```bash
node admin.js fixes                   # newest first
node admin.js fixed 12                # number 12 is done: it shows as Fixed
node admin.js delete-fix 12           # take it off the list
```

It holds 500, up to 8 an hour from one network, and is part of `node admin.js backup`.

## My tapes, and where a tape has been

Every phone keeps its own list of up to 50 tapes in the browser (`sonic_suite/sonic-shelf.js`). `/my_tapes.html` shows them as pictures. A tape somebody sends only plays. It joins the list when the phone records a layer on it or sends it on.

The server keeps a copy of each list (`shelves.js`, in `DATA/shelves`), and `sonic-sync.js` keeps the two the same. The phone is known by a random cookie that page scripts can't read, and only its hash is stored. So:

- A phone that loses its tapes but still has the cookie gets them back. Safari can drop a site's saved data after a week without a visit, but keeps this kind of cookie.
- Clearing all of Safari's history and website data removes the cookie too. Then the tapes only come back from a second phone that shares the list.
- A list is kept 372 days (a year and a week, `SHELF_DAYS`) after the last visit, and is never removed to make room for links.
- "Use these tapes on another phone" makes a code that works once, for 10 minutes. After that both phones share one list. If both change the same tape at once, both versions are kept.
- The lists are not in the admin backup file. Fly's own daily volume snapshots have them.

A tape's Info screen reads `GET /api/tapes/<id>/travels`: who made it, who changed it, who sent it on, and when. People show as the initials they typed. Nobody is listed for only opening a tape. Anyone who has a tape's link can see its travels. The answer never holds tape ids. Earlier steps are copied into each new tape, so they outlive the older links.

## Brian's desk, prizes and locked liner notes

`/desk.html` (linked at the bottom of the main page) asks for `ADMIN_TOKEN`, then shows:

- **Morning feed**: one entry a day, made at 10:00 in Alberta (`morning.js`): liner notes unlocked, totals, who did what, points. Everybody gets the same news, without who did what, over the first synth they open. A synth gets a Liner notes button on its own page after 5 shares or 10 recordings. `/data/mornings.json` keeps the counts, and it is in the admin backup. The machine may be asleep at 10, so the first visit after that makes the entry, counting up to 10. New things to announce go in `sonic_suite/whats-new.json`: each title goes out once, up to five a morning, not before its `from` day if it has one.
- **The register**: pages opened, layers recorded, tapes and set-ups sent, tapes opened, sound files, loops, prizes, fixes and best bird game runs. Each line has the time, the initials on that phone if it has any, the kind of phone, and a four-letter tag for the phone. No IP addresses. It is `/data/register.jsonl`; past 5 MB the older half goes. It is not in the backup.
- **Liner notes**: lock a card's page and list the initials that can still read it. The server takes the words out of `liner-notes.js` for everyone else. Initials are not a password, and the full text is in this repository.

The same from a terminal:

```sh
node admin.js events 100 ABC     # the last 100 lines for ABC (leave ABC off for everybody)
node admin.js notes              # what is locked
node admin.js lock 12 ABC DEF    # card 12 is for ABC and DEF
node admin.js lock all           # lock the rest too; the ones already locked keep their initials
node admin.js unlock 12
```

Prizes are 100 points each, once for each set of initials on all their machines together: first share, first remix (someone else's tape with a new layer, sent on) and 10 synths opened. They are in the `PRIZES` list in `register.js`. The server checks tapes and remixes itself. It takes the phone's word for set-up links and synths opened.

Magpie Run (`bird_game.html`) opens on a phone that has sent 3 things. That count lives on the phone.

## Takedowns and reports

The pages no longer have a report button (see the fix list above), but the server still takes reports at `POST /api/tapes/<id>/report`. If reports come from 3 different networks (`AUTO_HIDE_REPORTS`), the tape is hidden until you look at it. Reports are logged to `/data/reports.jsonl`.

```sh
node admin.js reports                 # newest first: tape id, reason, how many reports
node admin.js tape <id>               # what it is, and which card made it (tr808-work#0042)
node admin.js delete <id>             # remove it
node admin.js restore <id>            # it was fine: show it again (further reports won't re-hide it)
node admin.js revoke-tape <id>        # switch off the phone that made it
node admin.js revoke-tape <id> --card # switch off the whole card
node admin.js revoke tr808-work#0042  # same, by serial or code
node admin.js reset tr808-work#0042   # kid got a new phone: free the card's slots
node admin.js scores                  # the Ear Gym leaderboard, with entry ids and the card behind each name
node admin.js unscore <entry-id>      # take a name off it
node admin.js stats
```

Without `ADMIN_TOKEN`, the admin API answers 404. Wrong admin tokens are rate-limited and logged.

On the home page, kids see which card the phone holds and a **Delete my short links** button. The delete tokens stay on the phone.

## API

| Call | What it does |
| --- | --- |
| `POST /api/tapes` | Needs a device token (`Authorization: Bearer`). Stores a tape. JSON body: `{ kind: 'link', synth, hash }` or `{ kind: 'notes', synth, tape }` (the tape format is at the top of `sonic_suite/sonic-tape.js`). With `AUDIO_UPLOADS=1` it also takes `multipart/form-data` with a `manifest` part and audio parts `layer0`, `layer1`, … Returns `{ id, url, deleteToken, expiresAt }`. |
| `GET /api/tapes/<id>` | The tape's manifest (JSON). |
| `GET /api/tapes/<id>/layers/<n>` | One layer's audio, for tapes stored with sound; supports byte ranges for Safari. |
| `DELETE /api/tapes/<id>` | Deletes it. Needs `Authorization: Bearer <deleteToken>`. |
| `GET /api/tapes/<id>/travels` | `{ steps: [{ by, name, at, layers, add, chg }] }` |
| `POST /api/shelf`, `/move`, `/join` | A phone's own list of tapes: match it up, make a code for another phone, use that code |
| `GET /t/<id>` | The link people receive. Opens the tape's synth. |
| `GET /c/<slug>` | Trading-card QR codes. Opens the card's synth. With `?k=<code>`, it activates the card first. |
| `GET, POST /api/fixes` | The fix list. POST `{ synth, text, who, tape }`. |
| `POST /api/pass` | A token without a code. 403 while codes are required. |
| `POST /api/redeem` | `{ code }` → `{ token, card, serial }`. 10 tries per 10 minutes per IP, plus a cap on wrong codes from everyone. |
| `GET /api/me` | Checks a device token (`Authorization: Bearer`). |
| `GET /api/scores` | The Ear Gym leaderboard, one list per level, most questions answered first. Needs a device token. |
| `POST /api/scores` | `{ name, level, fielded, right }` adds to the count for those initials. `POST /api/scores/rename` takes `{ from, to }`. `DELETE /api/scores` takes `{ name }` and only works on your own. |
| `POST /api/tapes/<id>/report` | `{ reason }`. Anyone with the link. |
| `/api/admin/…` | `stats`, `codes`, `revoke`, `reset`, `reports`, `scores`, `scores/<id>` (DELETE), `tapes/<id>` (GET, DELETE, `/restore`). Needs `Authorization: Bearer <ADMIN_TOKEN>`. Use `admin.js`. |

A short link's manifest is `{ "kind": "link", "synth": "say_it_again_synth.html", "hash": "v=1&…" }`. `hash` can also be `patch=…`, a saved sound from one of the older synths. The Send sheet makes these: when a link is longer than 300 characters and the phone has used a Sonic card, it stores the link and shares `/t/<id>` instead, which also makes the QR code easier to scan. Without a card it offers a "short link" button that asks for the code.

### The leaderboard

**Tapes** counts tapes sent with initials on them. The phone asks for initials when somebody taps Send, keeps them, and shows them to check next time. The server counts a tape when its link is made (`by` in `POST /api/tapes`). The same tape twice in a row counts once. **Pass the Loop** counts bars in finished loops. The rest is the Ear Gym:

`scores.json` in the data folder holds initials (one to three letters), counts per level and which phone they came from. Each phone keeps its own row in the file, and the boards add up every row with the same initials (`people()` in `server.js`), so somebody who plays on a phone and a tablet is on there once. Two cousins with the same initials would be added together too, so one of them needs a third letter. Taking your initials off, or changing them, only touches the scores made on that phone. A short list of rude ones is refused (`RUDE` in `server.js`). Nicknames from before still work. A phone can have four names, and only people with a card can see the board. The game runs in the browser, so someone determined could send made-up answers. The server limits that: a phone earns room for one more question every 1.5 seconds, with 200 saved up at most and 1,000 a day.

### Rules

| Rule | Setting |
| --- | --- |
| Largest upload | 256 KB, or 3 MB with `AUDIO_UPLOADS=1` (`MAX_UPLOAD_BYTES` to change) |
| Sound files | Refused, so they can't fill the disk. `AUDIO_UPLOADS=1` allows them |
| Who may upload | Anyone on the site, while `REQUIRE_CARD=0`. Otherwise phones with a Sonic card's device token |
| Uploads per card phone | 10 per 10 minutes, 60 per day |
| Uploads per IP | 60 per 10 minutes, 300 per day (a school's shared Wi-Fi) |
| Pages that may upload, delete or report | This app's own address (`ALLOWED_ORIGINS` to change) |
| Reported tapes | Hidden after reports from 3 networks (`AUTO_HIDE_REPORTS`) |
| Tape ids | 128-bit random; there is no list or search |
| Expiry | 90 days after a tape was last opened (`TTL_DAYS`); an hourly sweep removes them |
| Disk | Below 400 MB free (`MIN_FREE_MB`), the least recently opened tapes are removed; `MAX_TOTAL_MB` adds a fixed cap if you want one |

Rate limits are kept in memory, so they reset when the machine stops.

## Run and test locally

```sh
cd sonic_server
(cd vendor && npm ci --ignore-scripts) && node build-vendor.js   # once: MediaPipe for the camera synths
node server.js        # http://localhost:8080, tapes in sonic_server/data/
node --test           # 25 tests: cards, limits, reports, admin, CSP, origin lock, expiry, layers
```

Build the image the way Fly will:

```sh
docker build -t sonic-suite .
docker run -p 8080:8080 -v sonic-tapes:/data sonic-suite
```

## Libraries are served from this app, not CDNs

Every page loads its styles, fonts and scripts from `sonic_suite/vendor/`. Nothing comes from a CDN. A hacked CDN therefore can't run code on pages that have camera and microphone access.

| File | What it is | Where it comes from |
| --- | --- | --- |
| `vendor/suite.css` | Tailwind 3.4.17, only the classes the pages use | `node build-vendor.js --css-only` (committed) |
| `vendor/fonts.css`, `vendor/fonts/` | Inter, JetBrains Mono | @fontsource (committed) |
| `vendor/qrcode.js`, `vendor/three.min.js` | QR codes, the 3D sculpture | npm (committed) |
| `vendor/mediapipe/` | Hand, face and body tracking, 60 MB | npm, built into the image by the Dockerfile; not in git |

`sonic_server/vendor/package-lock.json` pins and checksums every version.

The Docker build regenerates all of these, so a deploy always matches the pages. If you edit a page's Tailwind classes and want the committed `vendor/suite.css` (used when a page is opened straight from a file) to match, run `node build-vendor.js --css-only`.

## Security notes

- Security headers on every response:
  - HSTS over HTTPS.
  - nosniff and no-referrer, so card codes never leak in a Referer.
  - Camera, mic and motion are allowed for this site only.
- The pages the server writes itself (tape landing, card activation) allow only their own script.
- The synth pages run under a Content-Security-Policy:
  - scripts, styles, fonts and models load only from this app;
  - recordings and camera frames can only be sent back to this app (`connect-src 'self'`);
  - the pages can't be framed by other sites.
  - Inline scripts stay allowed, because each synth is one HTML file.
  - The four MediaPipe pages also allow `unsafe-eval`, because iOS 15 Safari refuses WebAssembly without it.
- Per-IP limits count an IPv6 address by its /64, because one phone or home gets a whole /64.
- The server builds links from the `Host` header, never from `X-Forwarded-Host`, which clients can set.
- A tape can only call the sound functions listed in `sonic_suite/sonic-tape-synths.js`, with plain numbers and short text. Names and colours come from our own list.
- Rate limits live in memory. They reset when the machine stops.
- IP addresses appear only in Fly's logs. Reports store a one-way hash per tape and network.
