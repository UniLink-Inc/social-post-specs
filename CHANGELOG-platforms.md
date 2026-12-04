# Platform changes

Dated changes the networks made to their limits, newest first. This is a log of the platforms, not of
this package. Add an entry when a value in `data/` changes because the network changed it, with the
source.

## 2026

- **2026-12-05** — Dataset created; every value checked against its source on this date
  (TikTok values come from a research pass the same day, see `data/tiktok.json`).
- **2026-08 (late)** — Bluesky: videos up to 10 minutes (from 3).
  [@bsky.app announcement](https://bsky.app/profile/bsky.app/post/3mtwf7gxkwc2r)
- **2026-06** — Bluesky: video upload limit raised from 100 MB to 300 MB; the `app.bsky.embed.video`
  lexicon now says `maxSize: 300000000`.
  [@bsky.app announcement](https://bsky.app/profile/bsky.app/post/3mni6hmaff22u)

## 2025

- **2025-12-22** — Threads: posts with more than 5 links fail with `THREADS_API__LINK_LIMIT_EXCEEDED`.
  [Threads posts docs](https://developers.facebook.com/docs/threads/posts)
