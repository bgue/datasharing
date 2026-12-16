# Sonic Suite server

One small Node process (no dependencies) that:

- serves the synths in `sonic_suite/`, so links work at `https://<app>.fly.dev` before you own a domain;
- stores tapes: short links for long loops, and full tapes with audio layers;
- opens trading-card QR links (`/c/<slug>`) in the right synth.

## Deploy to Fly (one machine)

From the repository root (where `fly.toml` and `Dockerfile` are):

```sh
fly auth login
# 1. Pick a free app name and the region nearest your players, then put both in fly.toml
fly apps create sonic-suite            # or: fly launch --no-deploy --copy-config
# 2. The 3 GB volume that holds tapes (same region as primary_region)
fly volumes create tapes --size 3 --region sjc
# 3. Build and start
fly deploy
# 4. Keep it to exactly one machine: tapes live on that machine's volume
fly scale count 1
# 5. Secrets: the admin key, and the pepper that scrambles stored card codes
fly secrets set ADMIN_TOKEN=$(openssl rand -base64 32) CODE_PEPPER=$(openssl rand -base64 32)
```

Save both values in a password manager. `CODE_PEPPER` must never change once cards are printed: the server could no longer recognise their codes.

Then open `https://<app>.fly.dev/`. Check `https://<app>.fly.dev/healthz`.

What it costs to run: a `shared-cpu-1x` machine with 256 MB that stops when idle, plus a 3 GB volume. The first visit after it has been idle takes about a second to wake it.

### Later: your own domain

```sh
fly certs add yourdomain.com
```

Point the DNS records Fly prints at the app. Nothing else changes: the server accepts uploads from whatever address the page was loaded from. To also accept uploads from the `fly.dev` address, set `ALLOWED_ORIGINS = "https://yourdomain.com,https://<app>.fly.dev"` in `fly.toml`.

Links already sent with the `fly.dev` address keep working as long as the app keeps that name.

### Backups

Fly takes daily snapshots of volumes (kept 5 days by default). `fly volumes snapshots list <volume id>` shows them.

## Sonic cards: who can upload

Anyone can open the suite and play a link someone sent them. Storing something on the server (short links for long loops, full tapes) needs a **Sonic card**: every printed trading card carries its own code, like `K7QM-3XPA`.

- The card's QR code is `https://<app>/c/<card>?k=<code>`. Scanning it activates the card on that phone and opens the card's synth. Kids can also type the code on the home page, or when a synth asks for it.
- Activating gives the phone a device token. Upload limits follow that token (10 per 10 minutes, 60 a day), so a whole class on one school Wi-Fi is fine.
- One code works on up to 3 phones (`MAX_DEVICES_PER_CARD`). A 4th phone takes the slot of one that has been idle for 14 days (`EVICT_IDLE_DAYS`), and is refused otherwise.
- Without a card, long loops are sent as long links, which still work.
- `REQUIRE_CARD=0` turns the card check off.

The server stores codes only as HMAC-SHA256 with `CODE_PEPPER`, so the printed codes exist only in the CSV you get when you make them.

### Making codes for printing

Run this on your own computer:

```sh
cd sonic_server
export SONIC_URL=https://<app>.fly.dev ADMIN_TOKEN=<your admin token>
node admin.js mint all 50 "first print run" > codes.csv      # 50 codes for each of the 25 cards
node admin.js mint tr808-work 200 "808 restock" > more.csv
```

Each row is `serial,card,code,url`. Print the `url` as the card's QR code, and the `code` and `serial` in small text. The serial (`tr808-work#0042`) lets you find a card later without its code. Keep the CSV private.

Codes for a card point at your current address. Before printing a big run, get your domain and set `PUBLIC_URL`, so the QR codes don't depend on the `fly.dev` name.

## Takedowns and reports

Every synth opened from a `/t/` link shows **Report this loop**. If reports come from 3 different networks (`AUTO_HIDE_REPORTS`), the tape is hidden until you look at it. Reports are logged to `/data/reports.jsonl`.

```sh
node admin.js reports                 # newest first: tape id, reason, how many reports
node admin.js tape <id>               # what it is, and which card made it (tr808-work#0042)
node admin.js delete <id>             # remove it
node admin.js restore <id>            # it was fine: show it again (further reports won't re-hide it)
node admin.js revoke-tape <id>        # switch off the phone that made it
node admin.js revoke-tape <id> --card # switch off the whole card
node admin.js revoke tr808-work#0042  # same, by serial or code
node admin.js reset tr808-work#0042   # kid got a new phone: free the card's slots
node admin.js stats
```

Without `ADMIN_TOKEN`, the admin API answers 404. Wrong admin tokens are rate-limited and logged.

On the home page, kids see which card the phone holds and a **Delete my short links** button. The delete tokens stay on the phone.

## API

| Call | What it does |
| --- | --- |
| `POST /api/tapes` | Needs a device token (`Authorization: Bearer`). Stores a tape. JSON body, or `multipart/form-data` with a `manifest` part and audio parts `layer0`, `layer1`, … Returns `{ id, url, deleteToken, expiresAt }`. |
| `GET /api/tapes/<id>` | The tape's manifest (JSON). |
| `GET /api/tapes/<id>/layers/<n>` | One layer's audio, as uploaded; supports byte ranges for Safari. |
| `DELETE /api/tapes/<id>` | Deletes it. Needs `Authorization: Bearer <deleteToken>`. |
| `GET /t/<id>` | The link people receive. Opens the tape's synth. |
| `GET /c/<slug>` | Trading-card QR codes. Opens the card's synth. With `?k=<code>`, it activates the card first. |
| `POST /api/redeem` | `{ code }` → `{ token, card, serial }`. 10 tries per 10 minutes per IP, plus a cap on wrong codes from everyone. |
| `GET /api/me` | Checks a device token (`Authorization: Bearer`). |
| `POST /api/tapes/<id>/report` | `{ reason }`. Anyone with the link. |
| `/api/admin/…` | `stats`, `codes`, `revoke`, `reset`, `reports`, `tapes/<id>` (GET, DELETE, `/restore`). Needs `Authorization: Bearer <ADMIN_TOKEN>`. Use `admin.js`. |

A short link's manifest is `{ "kind": "link", "synth": "say_it_again_synth.html", "hash": "v=1&…" }`. The synths make these themselves: when a loop's link is longer than 1,500 characters, Send loop stores it and shares `/t/<id>` instead.

### Rules

| Rule | Setting |
| --- | --- |
| Largest upload | 3 MB (`MAX_UPLOAD_BYTES`) |
| Who may upload | Phones with a Sonic card's device token (`REQUIRE_CARD`) |
| Uploads per card phone | 10 per 10 minutes, 60 per day |
| Uploads per IP | 60 per 10 minutes, 300 per day (a school's shared Wi-Fi) |
| Pages that may upload, delete or report | This app's own address (`ALLOWED_ORIGINS` to change) |
| Reported tapes | Hidden after reports from 3 networks (`AUTO_HIDE_REPORTS`) |
| Tape ids | 128-bit random; there is no list or search |
| Expiry | 30 days after a tape was last opened (`TTL_DAYS`); an hourly sweep removes them |
| Storage cap | Uploads stop at 2,500 MB in use (`MAX_TOTAL_MB`) |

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
| `vendor/mediapipe/` | Hand and face tracking, 41 MB | npm, built into the image by the Dockerfile; not in git |

`sonic_server/vendor/package-lock.json` pins and checksums every version.

After you add or change Tailwind classes in a page, run `node build-vendor.js --css-only` and commit `vendor/suite.css`. The Docker build regenerates it anyway.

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
  - The three MediaPipe pages also allow `unsafe-eval`, because iOS 15 Safari refuses WebAssembly without it.
- Per-IP limits count an IPv6 address by its /64, because one phone or home gets a whole /64.
- The server builds links from the `Host` header, never from `X-Forwarded-Host`, which clients can set.
- Tapes loaded into TrackDeck (from a friend's file) are shown as plain text, so a tape can't carry code.
- Rate limits live in memory. They reset when the machine stops.
- IP addresses appear only in Fly's logs. Reports store a one-way hash per tape and network.
- Redeploy now and then (`fly deploy`) to pick up Node security updates.
