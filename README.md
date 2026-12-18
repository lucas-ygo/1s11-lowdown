# LS11 Lowdown

Unofficial Leeds United fan app. A static web app (installable on Android and iPhone) hosted on GitHub Pages.
Club crests belong to their clubs and are used only to identify teams.

## How it updates
`.github/workflows/refresh.yml` runs every 3 hours. It runs `scripts/refresh.mjs`, which pulls the Premier League table,
Leeds fixtures and results and top scorers from football-data.org, and Leeds news from public RSS feeds. It commits `data.json` and redeploys the site.

* Needs a repository secret `FOOTBALL_DATA_KEY` (free key from football-data.org).
* Without the key only news refreshes.

## Updated by hand (edit `data.json`)
Injuries and team news, next-match preview (`match`), travel info (`matchday`), per-player minutes, women's and U21 fixtures, history, podcasts and social links.
Goal and red-card events for new league results are fetched automatically from ESPN's public match feed (no key). For cup games, or if ESPN is missing one, add them by hand as `ev: [["L","g","Player","79"], ...]` (L = Leeds, O = opponent; types g, pen, og, red).

## Local preview
`python3 -m http.server` then open http://localhost:8000

## YouTube videos
The News tab has a Videos view fed by `youtube-channels.json` (channel name and channel id). To add a channel, add an entry with its id (it starts with UC and is in the channel's page source) and the next refresh picks it up. Shorts are skipped.
