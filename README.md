# social-post-specs

[![Maintained by UniLink Social Planner](https://img.shields.io/badge/maintained%20by-UniLink%20Social%20Planner-5b4bff)](https://unil.ink/?utm_source=github&utm_medium=oss&utm_campaign=social-post-specs)
[![npm](https://img.shields.io/npm/v/social-post-specs)](https://www.npmjs.com/package/social-post-specs)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Post limits for 12 social networks as a JSON dataset, plus a small TypeScript library that counts
text the way each network does and validates a post before you send it.

To publish the validated post to all those networks from code, an AI agent or n8n, see
[unilink-social](https://github.com/UniLink-Inc/unilink-social).

- **Sourced.** Every value carries the URL of the official page it comes from, the date it was last
  checked and a confidence level. Values the official docs do not state are marked `low`.
- **Counted correctly.** X weighs CJK and emoji as 2 and every URL as 23, Bluesky counts graphemes
  *and* bytes, Mastodon shortens URLs and remote mentions, Threads counts emoji as UTF-8 bytes,
  TikTok and Telegram count UTF-16 units.
- **Zero runtime dependencies.** ESM and CommonJS, Node 20+, works in browsers.

## Install

```sh
npm install social-post-specs
```

## Example

```ts
import { count, validate, getSpec } from 'social-post-specs';

count('Launch day 🚀 https://example.com/a/very/long/link', 'x'); // 37 (URL = 23, emoji = 2)
count('👨‍👩‍👧‍👦', 'bluesky'); // 1 grapheme

const result = validate(
  { text: 'New drop #shop', media: [{ type: 'image', format: 'jpg', bytes: 2_400_000, width: 1080, height: 1350 }] },
  'instagram',
  { surface: 'feed' },
);
// { ok: true, errors: [] }

getSpec('tiktok', 'photo').fields?.title; // { max: 90, unit: 'utf16' }
```

A failed check returns one error per broken limit:

```ts
validate({ text: 'a'.repeat(281) }, 'x');
// { ok: false, errors: [{ code: 'text_too_long', path: 'text', limit: 280, actual: 281,
//   sourceUrl: 'https://docs.x.com/fundamentals/counting-characters', confidence: 'high',
//   message: '281 weighted exceeds 280' }] }
```

Each error carries the `confidence` of the source behind the limit it broke. `low` means the
official docs do not state that limit (LinkedIn's 3,000 characters, Facebook's 63,206, Instagram
carousel video), so you may treat those failures as warnings instead of blocking the post.

## API

| Function | Returns |
|---|---|
| `getSpec(network)` | The whole network spec: `surfaces` and `sources`. |
| `getSpec(network, surface)` | One surface's limits (`text`, `fields`, `hashtags`, `mentions`, `links`, `media`, `image`, `video`, `tiers`). |
| `count(text, network, { surface?, instance? })` | Length in the surface's text unit. |
| `validate(post, network, { surface?, tier?, instance?, creatorInfo? })` | `{ ok, errors: [{ code, path, limit, actual, sourceUrl, confidence, message }] }` |
| `networks` | All network ids. |

`post` is `{ text?, title?, description?, link?, tags?, media?: [{ type: 'image' | 'video', bytes?, width?, height?, durationSec?, format?, altText? }] }`.
`text` is the body, caption or description; `description` is accepted as an alias and checked against
the same limit. Fields a surface does not have are ignored, and so are media properties you leave out.

Runtime limits:

- **X premium**: `validate(post, 'x', { tier: 'premium' })`.
- **Mastodon**: every server has its own limits. Pass its `GET /api/v2/instance` response:
  `validate(post, 'mastodon', { instance })`.
- **TikTok**: the maximum video length is per creator. Pass the Query Creator Info response:
  `validate(post, 'tiktok', { creatorInfo })`.

The raw data is also importable: `social-post-specs/data/x.json`, schema at
`social-post-specs/schema/spec.schema.json`.

## Networks

<!-- table:start -->
| Network | Surface | Text | Media items | Video length | Low confidence |
|---|---|---|---|---|---|
| Bluesky | post | 300 graphemes and 3,000 bytes | 0–4, no mixing | up to 10 min |  |
| Discord | message | 2,000 chars | 0–10 | — | `media` |
| Facebook Pages | post | 63,206 chars | — | — | `text` |
| Facebook Pages | reel | 63,206 chars | 1, video only | 3 s–90 s | `text` |
| Instagram | feed | 2,200 chars | 1, image only | — |  |
| Instagram | carousel | 2,200 chars | 2–20 | 3 s–1 min | `media.minItems`, `video` |
| Instagram | reel | 2,200 chars | 1, video only | 3 s–15 min |  |
| Instagram | story | — | 1 | 3 s–1 min |  |
| LinkedIn | post | 3,000 chars | 0–20, no mixing | 3 s–30 min | `text` |
| Mastodon | post | 500 graphemes, URL = 23 | 0–4, no mixing | — |  |
| Pinterest | pin | 800 chars | 1 | — |  |
| Pinterest | carousel | 800 chars | 2–5, image only | — |  |
| Telegram (Bot API) | message | 4,096 UTF-16 units (1,024 with media) | 0–10 | — |  |
| Threads | post | 500 chars | 0–1 | up to 5 min |  |
| Threads | carousel | 500 chars | 2–20 | up to 5 min |  |
| TikTok | video | 2,200 UTF-16 units | 1, video only | up to 10 min |  |
| TikTok | photo | 4,000 UTF-16 units | 1–35, image only | — |  |
| X (Twitter) | post | 280 weighted, URL = 23 | 0–4, no mixing | 0.5 s–20 min | `tiers.premium.text.max` |
| YouTube | video | 5,000 chars | 1, video only | — |  |
| YouTube | short | 5,000 chars | 1, video only | up to 3 min |  |
<!-- table:end -->

Units: *chars* are Unicode code points (used where a network does not define "character"),
*weighted* follows twitter-text v3, *graphemes* are user-perceived characters (`Intl.Segmenter`),
*UTF-16 units* are JavaScript string length. MB and GB in the docs are read as 2^20 and 2^30 bytes
unless the source gives an exact byte count.

## How accurate is it

- Each value is only as good as its source. `confidence: "low"` means the official docs do not state
  the number (for example LinkedIn's 3,000-character commentary limit); treat it as a guide.
- URL detection re-implements twitter-text's URL grammar with its full TLD list, so bare domains
  (`example.com`, `café.com`, `README.md`) count as links on X exactly as X counts them, and a URL
  stops where twitter-text stops it (`https://example.com/a、次` is a 23-character URL plus 2 characters).
  It passes every URL, TLD and weighted-length case in twitter-text's conformance suite.
- Emoji are detected per grapheme cluster with Unicode properties, so the result depends on the
  Unicode version of your JavaScript engine for very new emoji.
- Networks change limits without notice. A weekly workflow opens an issue when any `lastVerified` date
  is older than 180 days (`npm run fresh` runs the same check locally).

### Known differences from twitter-text

- **Hosts with more than 10 labels** (`a.b.c.d.e.f.g.h.i.j.example.com`) are not detected as URLs.
  The number of subdomains is capped at 8 so that long unspaced text full of dots is counted in
  linear time; twitter-text has no cap.
- **An emoji glued between a URL ending in `/` and another domain**: `a test.ai/😀test.ai` counts 34
  here and 50 in twitter-text.
- **A bare domain starting with an accented letter** (`über.com`) counts as a URL here, as
  twitter-text's documented grammar says. twitter-text 3.1.0 itself misses it.

## Contributing a value

1. Find the official page that states the limit (API reference, developer docs, help center, or the
   network's own source code). Third-party blogs are not a source.
2. Edit `data/<network>.json` and add or update the entry in `sources`, keyed by the JSON path of the
   value (`surfaces.post.text.max`), with `url`, `lastVerified` (today, `YYYY-MM-DD`), `confidence`
   (`high` when the page states it, `medium` when it is official but indirect, `low` when it is not
   stated) and a short `note` quoting the page.
3. Add a line to [CHANGELOG-platforms.md](CHANGELOG-platforms.md) when the network changed the limit.
4. Run `npm run table` to refresh the table above, then `npm test`. The tests check the schema, that
   every value has a source and that every source points at a value.

**Maintainers:** GitHub disables scheduled workflows in a public repository after 60 days without
activity. If the weekly *Freshness* workflow shows as disabled under the Actions tab, re-enable it
there (or run it once with *Run workflow*).

## License

MIT for the code and the data. The X weight configuration is derived from
[twitter-text](https://github.com/twitter/twitter-text) (Apache-2.0); see [NOTICE](NOTICE).

---

Maintained by [UniLink Social Planner](https://unil.ink/?utm_source=github&utm_medium=oss&utm_campaign=social-post-specs).
