import type { TextLimit, TextUnit } from './types';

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

const GENERIC_TLDS =
  'com net org edu gov mil int info biz name pro mobi app dev page blog shop store online site tech xyz club live news art design studio agency link cloud media world today website email space ink social games music video photo life one top vip fun';
const COUNTRY_TLDS =
  'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw';
const TLDS = new Set(`${GENERIC_TLDS} ${COUNTRY_TLDS}`.split(' '));

const PROTOCOL_URL = /\bhttps?:\/\/[^\s<>"]+/giu;
const BARE_DOMAIN = /(?<![\p{L}\p{N}_@./-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24})(?::\d{1,5})?(?:\/[^\s<>"]*)?/giu;
const TRAILING_PUNCT = /[.,!?;:'"\]}>]+$/u;
const REMOTE_MENTION = /(?<![\p{L}\p{N}_])@([a-z0-9_]+(?:[a-z0-9_.-]*[a-z0-9_])?)@[a-z0-9-]+(?:\.[a-z0-9-]+)+/giu;

export interface UrlMatch {
  start: number;
  end: number;
  url: string;
}

function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING_PUNCT, '');
  // Drop an unbalanced closing parenthesis: "(see https://a.com/x)".
  while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
    url = url.slice(0, -1).replace(TRAILING_PUNCT, '');
  }
  return url;
}

/**
 * Finds URLs. With `bare`, also finds protocol-less domains on a known TLD (example.com, t.co/abc).
 * An approximation of twitter-text's extractor, written independently.
 */
export function findUrls(text: string, bare = true): UrlMatch[] {
  const found: UrlMatch[] = [];
  for (const m of text.matchAll(PROTOCOL_URL)) {
    const url = trimUrl(m[0]);
    found.push({ start: m.index, end: m.index + url.length, url });
  }
  if (bare) {
    for (const m of text.matchAll(BARE_DOMAIN)) {
      const tld = (m[1] ?? '').toLowerCase();
      if (!TLDS.has(tld)) continue;
      const start = m.index;
      if (found.some((f) => start >= f.start && start < f.end)) continue;
      const url = trimUrl(m[0]);
      found.push({ start, end: start + url.length, url });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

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
