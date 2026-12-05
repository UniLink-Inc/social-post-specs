import { COUNTRY_TLDS, GENERIC_TLDS } from './tlds';

// URL grammar of twitter-text's extractor (https://github.com/twitter/twitter-text, Apache-2.0,
// see NOTICE): which characters may form a domain, a path and a query, and where a URL may start.
// Re-expressed here independently. Mastodon builds its URL pattern from the same grammar.

const LATIN_ACCENTS =
  '\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff\\u0100-\\u024f\\u0253\\u0254\\u0256\\u0257\\u0259\\u025b' +
  '\\u0263\\u0268\\u026f\\u0272\\u0289\\u028b\\u02bb\\u0300-\\u036f\\u1e00-\\u1eff';
const CYRILLIC = '\\u0400-\\u04ff';
const DIRECTIONAL = '\\u202a-\\u202e\\u061c\\u200e\\u200f\\u2066-\\u2069';
const INVALID = '\\ufffe\\ufeff\\uffff';
const PUNCT = "!'#%&()*+,\\\\\\-./:;<=>?@\\[\\]\\^_{|}~$";

// Any character that is not punctuation, a space or a control mark: domains may be in any script.
// Labels are capped at 63 characters (the DNS limit), which also keeps the scan linear on long
// runs of unspaced text such as Japanese.
const DOMAIN_CHAR = `[^${PUNCT}\\s\\p{Z}\\u0085\\u180e${INVALID}${DIRECTIONAL}]`;
const SUBDOMAIN = `(?:(?:${DOMAIN_CHAR}(?:[_-]|${DOMAIN_CHAR}){0,61})?${DOMAIN_CHAR}\\.)`;
const DOMAIN_NAME = `(?:(?:${DOMAIN_CHAR}(?:-|${DOMAIN_CHAR}){0,61})?${DOMAIN_CHAR}\\.)`;
const TLD_END = '(?=[^0-9a-z@+-]|$)';
const alternation = (list: readonly string[]) => [...list].sort((a, b) => b.length - a.length).join('|');
const GTLD = `(?:(?:${alternation(GENERIC_TLDS)})${TLD_END})`;
const CCTLD = `(?:(?:${alternation(COUNTRY_TLDS)})${TLD_END})`;
const PUNYCODE = '(?:xn--[0-9a-z-]+)';
const ANY_TLD = `(?:${GTLD}|${CCTLD}|${PUNYCODE})`;
// At most 8 subdomains (a host of up to 10 labels). twitter-text allows any number, but an
// unbounded repetition backtracks quadratically on long unspaced text full of dots ("日本語の文."
// repeated took 16 s at 25,000 characters). Hosts with more labels are not detected.
const DOMAIN = `(?:${SUBDOMAIN}{0,8}${DOMAIN_NAME}${ANY_TLD})`;

const PATH_CHAR = `[a-z${CYRILLIC}0-9!*';:=+,.$/%#\\[\\]\\-\\u2013_~&|@${LATIN_ACCENTS}]`;
const BALANCED_PARENS = `\\((?:${PATH_CHAR}+|(?:${PATH_CHAR}*\\(${PATH_CHAR}+\\)${PATH_CHAR}*))\\)`;
const PATH_END = `(?:[+\\-a-z${CYRILLIC}0-9=_#/${LATIN_ACCENTS}]|${BALANCED_PARENS})`;
const PATH = `(?:(?:${PATH_CHAR}*(?:${BALANCED_PARENS}${PATH_CHAR}*)*${PATH_END})|(?:@${PATH_CHAR}+/))`;
const QUERY = "(?:\\?[a-z0-9!?*'@();:&=+$/%#\\[\\]\\-_.,~|]*[a-z0-9\\-_&=#/])";
const PRECEDING = `(?<=^|[^a-z0-9@\\uff20$#\\uff03${INVALID}])`;

/** Groups: 1 protocol, 2 domain, 3 path. */
const URL_PATTERN = new RegExp(`${PRECEDING}(https?:\\/\\/)?(${DOMAIN})(?::[0-9]+)?(\\/${PATH}*)?${QUERY}?`, 'giu');
const ASCII_DOMAIN = new RegExp(`(?:[a-z0-9\\-${LATIN_ACCENTS}]+\\.)+${ANY_TLD}`, 'giu');
const TCO_URL = new RegExp(`^https?:\\/\\/t\\.co\\/([a-z0-9]+)${QUERY}?`, 'iu');
const NO_PROTOCOL_BEFORE = /[-_./]/u;
const NON_ASCII = /[^\0-\x7f]/u;
const MAX_URL_LENGTH = 4096;
const MAX_TCO_SLUG_LENGTH = 40;
const MAX_LABEL_LENGTH = 63;

export interface UrlMatch {
  start: number;
  end: number;
  url: string;
}

function adaptBias(delta: number, points: number, first: boolean): number {
  let d = first ? Math.floor(delta / 700) : delta >> 1;
  d += Math.floor(d / points);
  let k = 0;
  for (; d > 455; k += 36) d = Math.floor(d / 35);
  return k + Math.floor((36 * d) / (d + 38));
}

/** Length of a domain label in its ASCII (punycode, RFC 3492) form. */
function asciiLabelLength(label: string): number {
  if (!NON_ASCII.test(label)) return label.length;
  const cps = Array.from(label, (c) => c.codePointAt(0) ?? 0);
  const basic = cps.filter((c) => c < 0x80).length;
  let length = 4 + basic + (basic > 0 ? 1 : 0);
  let n = 0x80;
  let delta = 0;
  let bias = 72;
  for (let h = basic; h < cps.length; n++, delta++) {
    const m = Math.min(...cps.filter((c) => c >= n));
    delta += (m - n) * (h + 1);
    n = m;
    for (const c of cps) {
      if (c < n) delta++;
      if (c !== n) continue;
      for (let q = delta, k = 36; ; k += 36) {
        const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
        if (q < t) break;
        length++;
        q = Math.floor((q - t) / (36 - t));
      }
      length++;
      bias = adaptBias(delta, h + 1, h === basic);
      delta = 0;
      h++;
    }
  }
  return length;
}

/** The domain survives IDNA ToASCII: no non-ASCII after an xn-- prefix, every label 1..63 long. */
function isValidUrl(url: string, protocol: string, domain: string): boolean {
  if (domain.toLowerCase().startsWith('xn--') && NON_ASCII.test(domain)) return false;
  let asciiLength = 0;
  for (const label of domain.split('.')) {
    const n = asciiLabelLength(label);
    if (n < 1 || n > MAX_LABEL_LENGTH) return false;
    asciiLength += n + 1;
  }
  return protocol.length + url.length + asciiLength - 1 - domain.length <= MAX_URL_LENGTH;
}

/**
 * Finds URLs the way twitter-text does. With `bare` (X), also protocol-less domains such as
 * example.com, café.com, t.co/abc or example.de/info. Without it (Mastodon), only http(s) links.
 */
export function findUrls(text: string, bare = true): UrlMatch[] {
  const found: UrlMatch[] = [];
  if (!text.includes(bare ? '.' : ':')) return found;
  URL_PATTERN.lastIndex = 0;
  for (let m = URL_PATTERN.exec(text); m; m = URL_PATTERN.exec(text)) {
    const [whole, protocol, domain = '', path] = m;
    const start = m.index;
    const end = start + whole.length;
    // twitter-text consumes the character before a URL, so the next URL cannot start right here.
    URL_PATTERN.lastIndex = end + 1;
    if (!isValidUrl(whole, protocol ?? 'https://', domain)) continue;
    if (protocol) {
      const tco = TCO_URL.exec(whole);
      if (tco && (tco[1]?.length ?? 0) > MAX_TCO_SLUG_LENGTH) continue;
      const url = tco?.[0] ?? whole;
      found.push({ start, end: start + url.length, url });
      continue;
    }
    if (!bare || NO_PROTOCOL_BEFORE.test(text.charAt(start - 1))) continue;
    let last: UrlMatch | undefined;
    for (const a of domain.matchAll(ASCII_DOMAIN)) {
      const aStart = start + a.index;
      last = { start: aStart, end: aStart + a[0].length, url: a[0] };
      found.push(last);
    }
    if (last && path) {
      last.end = end;
      last.url = text.slice(last.start, end);
    }
  }
  return found;
}
