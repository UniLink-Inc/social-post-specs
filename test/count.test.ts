import { describe, expect, it } from 'vitest';
import { count } from '../src/index';

describe('X weighted count (twitter-text v3 rules)', () => {
  it('counts ASCII as 1 each', () => {
    expect(count('hello world', 'x')).toBe(11);
    expect(count('a'.repeat(280), 'x')).toBe(280);
  });

  it('counts any URL as 23', () => {
    expect(count('https://example.com/a/very/long/path?with=query&and=more', 'x')).toBe(23);
    expect(count('http://t.co', 'x')).toBe(23);
    expect(count('go https://example.com now', 'x')).toBe(3 + 23 + 4);
  });

  it('counts bare domains as URLs', () => {
    expect(count('example.com', 'x')).toBe(23);
    expect(count('see unil.ink/maria today', 'x')).toBe(4 + 23 + 6);
    expect(count('bit.ly/abc', 'x')).toBe(23);
  });

  it('does not treat file names, emails or abbreviations as URLs', () => {
    expect(count('Node.js', 'x')).toBe(7);
    expect(count('notes.txt', 'x')).toBe(9);
    expect(count('a@example.com', 'x')).toBe(13);
    expect(count('e.g. this', 'x')).toBe(9);
  });

  it('trims trailing punctuation and unbalanced parentheses from URLs', () => {
    expect(count('https://example.com.', 'x')).toBe(24);
    expect(count('(https://example.com/x)', 'x')).toBe(25);
  });

  it('counts each emoji sequence as 2', () => {
    expect(count('😀', 'x')).toBe(2);
    expect(count('👍🏽', 'x')).toBe(2); // skin tone modifier
    expect(count('👨‍👩‍👧‍👦', 'x')).toBe(2); // ZWJ family, 7 code points
    expect(count('🏳️‍🌈', 'x')).toBe(2); // flag with VS16 + ZWJ
    expect(count('🇺🇦', 'x')).toBe(2); // regional indicator pair
    expect(count('1️⃣', 'x')).toBe(2); // keycap
    expect(count('😀'.repeat(140), 'x')).toBe(280);
  });

  it('counts CJK as 2 each', () => {
    expect(count('日本語', 'x')).toBe(6);
    expect(count('한국어', 'x')).toBe(6);
    expect(count('日'.repeat(140), 'x')).toBe(280);
    expect(count('日'.repeat(141), 'x')).toBe(282);
  });

  it('weighs the twitter-text ranges as 1', () => {
    expect(count('é', 'x')).toBe(1); // U+00E9
    expect(count('Привіт', 'x')).toBe(6); // Cyrillic is below U+10FF
    expect(count('—', 'x')).toBe(1); // em dash, 8208-8223
    expect(count('′', 'x')).toBe(1); // prime, 8242-8247
    expect(count('‰', 'x')).toBe(2); // per mille, outside every range
    expect(count('©', 'x')).toBe(1); // lone Latin-1 symbol keeps its range weight
  });

  it('normalizes to NFC before counting', () => {
    expect(count('é', 'x')).toBe(1);
  });
});

describe('Bluesky graphemes', () => {
  it('counts user-perceived characters', () => {
    expect(count('👨‍👩‍👧‍👦', 'bluesky')).toBe(1);
    expect(count('🇺🇦🇺🇦', 'bluesky')).toBe(2);
    expect(count('é', 'bluesky')).toBe(1);
  });

  it('counts URLs in full', () => {
    expect(count('https://example.com', 'bluesky')).toBe(19);
  });
});

describe('Mastodon', () => {
  it('counts protocol URLs as 23 and bare domains literally', () => {
    expect(count(`https://example.com/${'a'.repeat(100)}`, 'mastodon')).toBe(23);
    expect(count('example.com', 'mastodon')).toBe(11);
  });

  it('counts a remote mention by its local part', () => {
    expect(count('@alice@mastodon.social', 'mastodon')).toBe(6);
    expect(count('@bob', 'mastodon')).toBe(4);
  });

  it('uses the instance URL weight when given', () => {
    const instance = { configuration: { statuses: { characters_reserved_per_url: 30 } } };
    expect(count('https://example.com', 'mastodon', { instance })).toBe(30);
  });
});

describe('other units', () => {
  it('Threads counts emoji as UTF-8 bytes', () => {
    expect(count('hi', 'threads')).toBe(2);
    expect(count('😀', 'threads')).toBe(4);
    expect(count('👨‍👩‍👧‍👦', 'threads')).toBe(25);
    expect(count('é', 'threads')).toBe(1);
  });

  it('TikTok and Telegram count UTF-16 code units', () => {
    expect(count('😀', 'tiktok')).toBe(2);
    expect(count('😀a', 'telegram')).toBe(3);
    expect(count('日本', 'tiktok', { surface: 'photo' })).toBe(2);
  });

  it('code-point networks count an astral emoji once', () => {
    expect(count('😀', 'instagram')).toBe(1);
    expect(count('😀', 'linkedin')).toBe(1);
  });

  it('YouTube counts the description in characters, not bytes', () => {
    const text = 'ü'.repeat(5000);
    expect(count(text, 'youtube')).toBe(5000);
  });

  it('rejects unknown networks and surfaces, and surfaces without text', () => {
    // @ts-expect-error unknown network
    expect(() => count('a', 'myspace')).toThrow(/Unknown network/);
    expect(() => count('a', 'x', { surface: 'story' })).toThrow(/Unknown surface/);
    expect(() => count('a', 'instagram', { surface: 'story' })).toThrow(/has no text/);
  });
});

// Expected numbers come from twitter-text (parseTweet weightedLength / extractUrlsWithIndices);
// twitter-text itself is not a dependency.
describe('X URL boundaries match twitter-text', () => {
  it.each([
    ['詳細はこちらhttps://example.com/a日本語です', 45], // URL ends where CJK starts
    ['https://example.com/a、次', 27],
    ['https://example.com/a。', 25],
    ['https://example.com/a」', 25],
    ['https://example.com/a…', 25],
    ['https://example.com/a🚀', 25],
    ['https://example.com/a.', 24],
    ['https://example.com,https://example.org', 47], // a path must start with "/"
    ['これは日本語です。example.com中国語', 47], // bare domain glued to CJK
    ['Hello http://xn--はじめよう.com/index.html', 42], // invalid punycode: not a URL
    ['http://t.co/abcdefghijklmnopqrstuvwxyz012345678901234', 53], // t.co slug over 40
  ])('%s = %i', (text, expected) => {
    expect(count(text, 'x')).toBe(expected);
  });

  it('knows the full TLD list, including new gTLDs and IDN TLDs', () => {
    expect(count('mybrand.company', 'x')).toBe(23);
    expect(count('our.photography/work', 'x')).toBe(23);
    expect(count('foo.jp', 'x')).toBe(23);
    expect(count('example.de', 'x')).toBe(23);
    expect(count('https://twitter.한국', 'x')).toBe(23);
  });

  it('accepts accented bare domains and Unicode domains with a protocol', () => {
    expect(count('café.com', 'x')).toBe(23);
    expect(count('münchen.de/info', 'x')).toBe(23);
    expect(count('http://ああ.com', 'x')).toBe(23);
  });
});

describe('count() options', () => {
  it('applies a Mastodon instance only to surfaces that take one', () => {
    const instance = { configuration: { statuses: { characters_reserved_per_url: 10 } } };
    expect(count('https://example.com/long/path', 'mastodon', { instance })).toBe(10);
    expect(() => count('https://example.com', 'x', { instance })).toThrow(/does not apply/);
  });
});

describe('performance', () => {
  // Unspaced text with many dots used to backtrack quadratically in the domain pattern
  // (16 s for this input before the subdomain repetition was bounded).
  it('counts 25,000 characters of dotted CJK sentences in under a second', () => {
    const text = '日本語の文.'.repeat(5000).slice(0, 25000);
    const start = Date.now();
    expect(count(text, 'x')).toBe(4166 * 11 + 8); // 5 CJK (2 each) + "." per sentence, then 4 CJK
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('counts 40,000 characters of "日." in under a second', () => {
    const start = Date.now();
    expect(count('日.'.repeat(20000), 'x')).toBe(60000);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
