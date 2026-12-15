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
```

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

## API

| Call | What it does |
| --- | --- |
| `POST /api/tapes` | Stores a tape. JSON body, or `multipart/form-data` with a `manifest` part and audio parts `layer0`, `layer1`, … Returns `{ id, url, deleteToken, expiresAt }`. |
| `GET /api/tapes/<id>` | The tape's manifest (JSON). |
| `GET /api/tapes/<id>/layers/<n>` | One layer's audio, as uploaded; supports byte ranges for Safari. |
| `DELETE /api/tapes/<id>` | Deletes it. Needs `Authorization: Bearer <deleteToken>`. |
| `GET /t/<id>` | The link people receive. Opens the tape's synth. |
| `GET /c/<slug>` | Trading-card QR codes. Opens the card's synth. |

A short link's manifest is `{ "kind": "link", "synth": "say_it_again_synth.html", "hash": "v=1&…" }`. The synths make these themselves: when a loop's link is longer than 1,500 characters, Send loop stores it and shares `/t/<id>` instead.

### Rules

| Rule | Setting |
| --- | --- |
| Largest upload | 3 MB (`MAX_UPLOAD_BYTES`) |
| Uploads per device | 10 per 10 minutes, 60 per day |
| Who may upload or delete | Pages served from this app's own address (`ALLOWED_ORIGINS` to change) |
| Tape ids | 128-bit random; there is no list or search |
| Expiry | 30 days after a tape was last opened (`TTL_DAYS`); an hourly sweep removes them |
| Storage cap | Uploads stop at 2,500 MB in use (`MAX_TOTAL_MB`) |

Rate limits are kept in memory, so they reset when the machine stops.

## Run and test locally

```sh
cd sonic_server
node server.js        # http://localhost:8080, tapes in sonic_server/data/
node --test           # 10 tests: limits, origin lock, expiry, layers, landing pages
```

Build the image the way Fly will:

```sh
docker build -t sonic-suite .
docker run -p 8080:8080 -v sonic-tapes:/data sonic-suite
```
