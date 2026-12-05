import type { TextLimit, TextUnit } from './types';
import { findUrls } from './urls';

// Weight configuration from twitter-text config/v3.json (Apache-2.0, see NOTICE).
// Weights are in "scale" units where 100 = 1 character.
const X_SCALE = 100;
const X_DEFAULT_WEIGHT = 200;
const X_RANGES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 4351, 100],
  [8192, 8205, 100],
  [8208, 8223, 100],
  [8242, 8247, 100],
];

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const EMOJI_PART = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

const REMOTE_MENTION = /(?<![\p{L}\p{N}_])@([a-z0-9_]+(?:[a-z0-9_.-]*[a-z0-9_])?)@[a-z0-9-]+(?:\.[a-z0-9-]+)+/giu;

export { findUrls, type UrlMatch } from './urls';

export function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (s) => s.segment);
}

export function utf8Bytes(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

function isEmoji(grapheme: string): boolean {
  // A lone Latin-1 symbol keeps its range weight (a bare U+00A9 weighs 1, as in twitter-text).
  return EMOJI_PART.test(grapheme) && (codePoints(grapheme) > 1 || (grapheme.codePointAt(0) ?? 0) > 0xff);
}

function xWeight(cp: number): number {
  for (const [start, end, weight] of X_RANGES) if (cp >= start && cp <= end) return weight;
  return X_DEFAULT_WEIGHT;
}

function weighPlain(text: string): number {
  let total = 0;
  for (const g of graphemes(text)) {
    if (isEmoji(g)) {
      total += X_DEFAULT_WEIGHT;
    } else {
      for (const ch of g) total += xWeight(ch.codePointAt(0) ?? 0);
    }
  }
  return total;
}

/** X weighted length: NFC, URLs = urlWeight, emoji sequences = 2, ranges per twitter-text v3. */
export function weightedLength(text: string, urlWeight = 23): number {
  const t = text.normalize('NFC');
  let total = 0;
  let pos = 0;
  for (const u of findUrls(t, true)) {
    total += weighPlain(t.slice(pos, u.start)) + urlWeight * X_SCALE;
    pos = u.end;
  }
  total += weighPlain(t.slice(pos));
  return Math.ceil(total / X_SCALE);
}

/** Rewrites text the way the server does before counting: URLs to a fixed width, remote mentions to @local. */
function prepare(text: string, limit: TextLimit): string {
  let t = text;
  if (limit.remoteMentionsCountLocalPart) t = t.replace(REMOTE_MENTION, '@$1');
  if (limit.urlWeight !== undefined) {
    let out = '';
    let pos = 0;
    for (const u of findUrls(t, false)) {
      out += t.slice(pos, u.start) + 'x'.repeat(limit.urlWeight);
      pos = u.end;
    }
    t = out + t.slice(pos);
  }
  return t;
}

/** Length of `text` in `unit`, applying the URL, mention and emoji rules of `limit`. */
export function countText(text: string, limit: TextLimit): number {
  if (limit.unit === 'weighted') return weightedLength(text, limit.urlWeight);
  const t = prepare(text, limit);
  const unit: TextUnit = limit.unit;
  switch (unit) {
    case 'graphemes':
      return graphemes(t).length;
    case 'utf16':
      return t.length;
    case 'bytes':
      return utf8Bytes(t);
    case 'chars': {
      if (limit.emoji !== 'utf8-bytes') return codePoints(t);
      let n = 0;
      for (const g of graphemes(t)) n += isEmoji(g) ? utf8Bytes(g) : codePoints(g);
      return n;
    }
  }
}
