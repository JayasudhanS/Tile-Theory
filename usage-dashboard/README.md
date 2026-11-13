# Tile Theory — AI usage dashboard

A single static page showing how many images the Tile Theory AI has generated:
total, this year, this month, this week and today, the last 30 days and the
last 12 months. Mockups and 360° views are counted together, as one number.

It is deployed **separately** from Tile Theory, on its own host. It has no
login, no server code, no database and no API keys: it only reads the counts
Tile Theory publishes at `GET /api/public/generations` (numbers only — no
names, tiles, boards, users or keys).

## Files

| File | What it is |
|---|---|
| `index.html` | The dashboard (HTML, CSS and a little JavaScript; no build step) |
| `config.js` | The one setting: the Tile Theory server's counts address |
| `logo.png` | The Tile Theory logo |

## Deploy

1. In `config.js`, set `api` to the Tile Theory server, e.g.
   `https://showroom.yourcompany.com/api/public/generations`.
2. Upload the three files to any static host (Cloudflare Pages, Netlify,
   Vercel, an S3 bucket, or a plain web server). There is nothing to install.
3. On the **Tile Theory** server, set `USAGE_DASHBOARD_ORIGIN` in
   `backend/.env` to this dashboard's address (for example
   `https://usage.yourcompany.com`), so only it may read the numbers from a
   browser, and restart Tile Theory.

The page refreshes every minute (`refresh` in `config.js`) and says so when
the Tile Theory server cannot be reached. It asks search engines not to
index it; anyone given its link can see the counts.

## Where the numbers come from

The Tile Theory server writes one row to its `generation_log` table every
time the image AI returns a picture — a mockup, a 360° view, a 360° redrawn
after failing its quality checks, or a seam redraw: each is a real, paid
request, so each counts. Nothing in the app deletes these rows. Counting
started on 13 November 2026; earlier generations were not recorded.
Days, weeks (Monday to Sunday) and months are in the showroom's time zone,
`USAGE_TIMEZONE` (default `Asia/Kolkata`).
