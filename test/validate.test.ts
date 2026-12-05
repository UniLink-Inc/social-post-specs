import { describe, expect, it } from 'vitest';
import { getSpec, networks, validate } from '../src/index';
import type { DeepReadonly, MediaItem, NetworkId, Post, SurfaceSpec as MutableSurfaceSpec } from '../src/index';

type SurfaceSpec = DeepReadonly<MutableSurfaceSpec>;

const codes = (post: Post, network: NetworkId, options = {}) => validate(post, network, options).errors.map((e) => e.code);

// Pinned values: a change to the dataset must update this table on purpose.
const pinned: Array<[NetworkId, string, (s: SurfaceSpec) => unknown, unknown]> = [
  ['x', 'post', (s) => [s.text?.max, s.text?.unit, s.text?.urlWeight], [280, 'weighted', 23]],
  ['x', 'post', (s) => [s.media?.maxPerType, s.image?.maxBytes, s.video?.maxSec], [{ image: 4, gif: 1, video: 1 }, 5242880, 1200]],
  ['x', 'post', (s) => s.tiers?.premium?.text?.max, 25000],
  ['bluesky', 'post', (s) => [s.text?.max, s.text?.unit, s.text?.maxBytes], [300, 'graphemes', 3000]],
  ['bluesky', 'post', (s) => [s.media?.maxPerType, s.image?.maxBytes, s.video?.maxBytes, s.video?.maxSec], [{ image: 4, video: 1 }, 2000000, 300000000, 600]],
  ['threads', 'post', (s) => [s.text?.max, s.links?.max, s.video?.maxSec], [500, 5, 300]],
  ['threads', 'carousel', (s) => [s.media?.minItems, s.media?.maxItems], [2, 20]],
  ['mastodon', 'post', (s) => [s.text?.max, s.text?.urlWeight, s.media?.maxItems, s.overridesFrom], [500, 23, 4, 'instance']],
  ['instagram', 'feed', (s) => [s.text?.max, s.hashtags?.max, s.mentions?.max, s.image?.aspect], [2200, 30, 20, { min: 0.8, max: 1.91 }]],
  ['instagram', 'carousel', (s) => s.media?.maxItems, 20],
  ['instagram', 'reel', (s) => [s.video?.minSec, s.video?.maxSec, s.video?.maxBytes], [3, 900, 314572800]],
  ['instagram', 'story', (s) => [s.video?.maxSec, s.text], [60, undefined]],
  ['facebook', 'reel', (s) => [s.video?.minSec, s.video?.maxSec], [3, 90]],
  ['linkedin', 'post', (s) => [s.text?.max, s.media?.maxPerType?.image, s.video?.maxSec, s.video?.maxBytes], [3000, 20, 1800, 524288000]],
  ['tiktok', 'video', (s) => [s.text?.max, s.text?.unit, s.video?.maxSec, s.overridesFrom], [2200, 'utf16', 600, 'creator_info']],
  ['tiktok', 'photo', (s) => [s.text?.max, s.fields?.title?.max, s.media?.maxItems], [4000, 90, 35]],
  ['youtube', 'video', (s) => [s.fields?.title?.max, s.text?.max, s.fields?.tags?.max], [100, 5000, 500]],
  ['youtube', 'short', (s) => s.video?.maxSec, 180],
  ['pinterest', 'pin', (s) => [s.fields?.title?.max, s.text?.max, s.fields?.altText?.max, s.fields?.link?.max], [100, 800, 500, 2048]],
  ['pinterest', 'carousel', (s) => [s.media?.minItems, s.media?.maxItems], [2, 5]],
  ['telegram', 'message', (s) => [s.text?.max, s.text?.maxWithMedia, s.media?.maxItems], [4096, 1024, 10]],
  ['discord', 'message', (s) => [s.text?.max, s.image?.maxBytes], [2000, 20971520]],
];

describe('pinned values', () => {
  it.each(pinned)('%s/%s', (network, surface, pick, expected) => {
    expect(pick(getSpec(network, surface))).toEqual(expected);
  });

  it('covers all 12 networks', () => {
    expect([...networks].sort()).toEqual(
      ['bluesky', 'discord', 'facebook', 'instagram', 'linkedin', 'mastodon', 'pinterest', 'telegram', 'threads', 'tiktok', 'x', 'youtube'],
    );
    expect(new Set(pinned.map(([n]) => n)).size).toBe(12);
  });
});

// Boundary tests generated for every surface of every network.
const cases = networks.flatMap((network) =>
  Object.entries(getSpec(network).surfaces).map(([surface, spec]) => ({ network, surface, spec })),
);

function validMedia(spec: SurfaceSpec): MediaItem[] {
  const type = spec.media?.types?.[0] ?? 'image';
  const n = spec.media?.required ? Math.max(1, spec.media.minItems ?? 1) : 0;
  return Array.from({ length: n }, () => ({ type }));
}

describe.each(cases)('$network/$surface boundaries', ({ network, surface, spec }) => {
  const opts = { surface };
  const base: Post = { media: validMedia(spec) };

  it('accepts a minimal valid post', () => {
    expect(validate({ ...base, text: spec.text ? 'ok' : undefined }, network, opts)).toEqual({ ok: true, errors: [] });
  });

  if (spec.text) {
    const text = spec.text;
    const max = base.media!.length > 0 && text.maxWithMedia !== undefined ? text.maxWithMedia : text.max;
    it(`text: ${max} passes, ${max + 1} fails`, () => {
      expect(codes({ ...base, text: 'a'.repeat(max) }, network, opts)).toEqual([]);
      const res = validate({ ...base, text: 'a'.repeat(max + 1) }, network, opts);
      expect(res.ok).toBe(false);
      expect(res.errors[0]).toMatchObject({ code: 'text_too_long', path: 'text', limit: max, actual: max + 1 });
      expect(res.errors[0]?.sourceUrl).toMatch(/^https:\/\//);
    });
  }

  for (const key of ['title', 'link'] as const) {
    const field = spec.fields?.[key];
    if (!field) continue;
    it(`${key}: ${field.max} passes, ${field.max + 1} fails`, () => {
      expect(codes({ ...base, [key]: 'a'.repeat(field.max) }, network, opts)).toEqual([]);
      expect(codes({ ...base, [key]: 'a'.repeat(field.max + 1) }, network, opts)).toEqual(['field_too_long']);
    });
  }

  const media = spec.media;
  if (media?.maxItems !== undefined) {
    const type = media.types?.[0] ?? 'image';
    const capPerType = media.maxPerType?.[type];
    it(`media: more than ${media.maxItems} items fails`, () => {
      const items = Array.from({ length: media.maxItems! + 1 }, () => ({ type }));
      expect(codes({ text: 'a', media: items }, network, opts)).toContain('too_many_media');
      if (capPerType === undefined || capPerType >= media.maxItems!) {
        const ok = Array.from({ length: media.maxItems! }, () => ({ type }));
        expect(codes({ text: 'a', media: ok }, network, opts)).toEqual([]);
      }
    });
  }
  if (media?.required) {
    it('media: empty fails', () => {
      expect(codes({ text: 'a' }, network, opts)).toContain('media_required');
    });
  }

  for (const kind of ['image', 'video'] as const) {
    const lim = spec[kind];
    if (!lim?.maxBytes || (media?.types && !media.types.includes(kind))) continue;
    it(`${kind}: ${lim.maxBytes} bytes passes, one more fails`, () => {
      const item = (bytes: number): Post => ({ media: [{ type: kind, bytes }] });
      expect(codes(item(lim.maxBytes!), network, opts)).not.toContain('file_too_large');
      expect(codes(item(lim.maxBytes! + 1), network, opts)).toContain('file_too_large');
    });
  }

  const video = spec.video;
  if (video && (!media?.types || media.types.includes('video'))) {
    if (video.maxSec !== undefined) {
      it(`video: ${video.maxSec} s passes, longer fails`, () => {
        expect(codes({ media: [{ type: 'video', durationSec: video.maxSec }] }, network, opts)).not.toContain('video_too_long');
        expect(codes({ media: [{ type: 'video', durationSec: video.maxSec! + 0.1 }] }, network, opts)).toContain('video_too_long');
      });
    }
    if (video.minSec !== undefined) {
      it(`video: shorter than ${video.minSec} s fails`, () => {
        expect(codes({ media: [{ type: 'video', durationSec: video.minSec! - 0.1 }] }, network, opts)).toContain('video_too_short');
      });
    }
  }
});

describe('network-specific rules', () => {
  it('X: 4 photos OR 1 GIF OR 1 video', () => {
    const img = { type: 'image' as const, format: 'png' };
    const gif = { type: 'image' as const, format: 'gif' };
    const vid = { type: 'video' as const };
    expect(codes({ media: [img, img, img, img] }, 'x')).toEqual([]);
    expect(codes({ media: [img, gif] }, 'x')).toEqual(['mixed_media']);
    expect(codes({ media: [img, vid] }, 'x')).toEqual(['mixed_media']);
    expect(codes({ media: [gif, gif] }, 'x')).toEqual(['too_many_media']);
    expect(codes({ media: [vid, vid] }, 'x')).toEqual(['too_many_media']);
  });

  it('X: GIFs may be 15 MB, other images 5 MB', () => {
    expect(codes({ media: [{ type: 'image', format: 'gif', bytes: 10_000_000 }] }, 'x')).toEqual([]);
    expect(codes({ media: [{ type: 'image', format: 'png', bytes: 10_000_000 }] }, 'x')).toEqual(['file_too_large']);
  });

  it('X premium tier raises the text limit and cites its own source', () => {
    const post = { text: 'a'.repeat(1000) };
    expect(validate(post, 'x').errors[0]?.sourceUrl).toBe('https://docs.x.com/fundamentals/counting-characters');
    expect(validate(post, 'x', { tier: 'premium' }).ok).toBe(true);
    const tooLong = validate({ text: 'a'.repeat(25001) }, 'x', { tier: 'premium' }).errors[0];
    expect(tooLong).toMatchObject({ code: 'text_too_long', limit: 25000, sourceUrl: 'https://help.x.com/en/using-x/x-premium-how-to' });
    expect(() => validate(post, 'x', { tier: 'gold' })).toThrow(/Unknown tier/);
  });

  it('X: 280 weighted with a long URL and emoji', () => {
    const text = `${'a'.repeat(250)} https://example.com/${'p'.repeat(200)} 😀`; // 250 + 1 + 23 + 1 + 2 = 277
    expect(validate({ text }, 'x').ok).toBe(true);
  });

  it('Bluesky: both the grapheme and the byte limit apply', () => {
    expect(codes({ text: '👨‍👩‍👧‍👦'.repeat(120) }, 'bluesky')).toEqual([]); // 120 graphemes, 3000 bytes
    expect(codes({ text: '👨‍👩‍👧‍👦'.repeat(121) }, 'bluesky')).toEqual(['text_too_many_bytes']);
    expect(codes({ text: '😀'.repeat(301) }, 'bluesky')).toEqual(['text_too_long']);
    expect(codes({ media: [{ type: 'image' }, { type: 'video' }] }, 'bluesky')).toEqual(['mixed_media']);
  });

  it('Mastodon: instance configuration overrides the defaults', () => {
    const instance = {
      configuration: {
        statuses: { max_characters: 5000, max_media_attachments: 6 },
        media_attachments: { image_size_limit: 1000 },
      },
    };
    const long = { text: 'a'.repeat(4000) };
    expect(validate(long, 'mastodon').ok).toBe(false);
    expect(validate(long, 'mastodon', { instance }).ok).toBe(true);
    const tooBig = validate({ media: [{ type: 'image', bytes: 1001 }] }, 'mastodon', { instance }).errors[0];
    expect(tooBig).toMatchObject({ code: 'file_too_large', limit: 1000, sourceUrl: 'https://docs.joinmastodon.org/entities/Instance/' });
    expect(() => validate(long, 'x', { instance })).toThrow(/does not apply/);
  });

  it('Mastodon: a video must be the only attachment', () => {
    expect(codes({ media: [{ type: 'image' }, { type: 'video' }] }, 'mastodon')).toEqual(['mixed_media']);
    expect(codes({ media: [{ type: 'image' }, { type: 'image' }, { type: 'image' }] }, 'mastodon')).toEqual([]);
  });

  it('TikTok: creator_info caps the video duration', () => {
    const post: Post = { text: 'hi', media: [{ type: 'video', durationSec: 300 }] };
    expect(validate(post, 'tiktok').ok).toBe(true);
    const err = validate(post, 'tiktok', { creatorInfo: { max_video_post_duration_sec: 180 } }).errors[0];
    expect(err).toMatchObject({ code: 'video_too_long', limit: 180 });
    expect(err?.sourceUrl).toContain('query-creator-info');
  });

  it('TikTok: caption length is measured in UTF-16 units', () => {
    const media: MediaItem[] = [{ type: 'video' }];
    expect(codes({ text: '😀'.repeat(1100), media }, 'tiktok')).toEqual([]);
    expect(codes({ text: '😀'.repeat(1101), media }, 'tiktok')).toEqual(['text_too_long']);
  });

  it('Instagram: hashtags, mentions, aspect ratio, format, media type', () => {
    const media: MediaItem[] = [{ type: 'image', format: 'image/jpeg', width: 1080, height: 1350 }];
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    expect(codes({ text: tags, media }, 'instagram')).toEqual(['too_many_hashtags']);
    const mentions = Array.from({ length: 21 }, (_, i) => `@user${i}`).join(' ');
    expect(codes({ text: mentions, media }, 'instagram')).toEqual(['too_many_mentions']);
    expect(codes({ media: [{ type: 'image', width: 1080, height: 1920 }] }, 'instagram')).toEqual(['aspect_ratio_out_of_range']);
    expect(codes({ media: [{ type: 'image', format: 'png' }] }, 'instagram')).toEqual(['format_not_allowed']);
    expect(codes({ media: [{ type: 'video' }] }, 'instagram')).toEqual(['media_type_not_allowed']);
    expect(codes({ media: [{ type: 'image' }] }, 'instagram', { surface: 'carousel' })).toEqual(['too_few_media']);
  });

  it('Threads: more than 5 links fails', () => {
    const links = Array.from({ length: 6 }, (_, i) => `https://example.com/${i}`).join(' ');
    expect(codes({ text: links }, 'threads')).toEqual(['too_many_links']);
  });

  it('Threads: file names are not links, and a repeated link counts once', () => {
    expect(codes({ text: 'see README.md setup.py main.rs deploy.sh app.py run.sh' }, 'threads')).toEqual([]);
    const repeated = Array.from({ length: 6 }, () => 'https://example.com/a').join(' ');
    expect(codes({ text: repeated }, 'threads')).toEqual([]);
    const five = 'https://a.com https://b.com https://c.com https://d.com www.e.com';
    expect(codes({ text: five }, 'threads')).toEqual([]);
    expect(codes({ text: `${five} www.f.com` }, 'threads')).toEqual(['too_many_links']);
    // Scheme and host are case-insensitive, the path is not.
    expect(codes({ text: `${five} HTTPS://WWW.A.COM` }, 'threads')).toEqual([]);
    const paths = ['A', 'a', 'B', 'b', 'C', 'c'].map((p) => `https://example.com/${p}`).join(' ');
    expect(codes({ text: paths }, 'threads')).toEqual(['too_many_links']);
  });

  it('each error carries the confidence of its source', () => {
    expect(validate({ text: 'a'.repeat(3001) }, 'linkedin').errors).toMatchObject([{ code: 'text_too_long', confidence: 'low' }]);
    expect(validate({ text: 'a'.repeat(281) }, 'x').errors).toMatchObject([{ confidence: 'high' }]);
    const carousel = validate({ media: [{ type: 'image' }, { type: 'video', durationSec: 61 }] }, 'instagram', { surface: 'carousel' });
    expect(carousel.errors).toMatchObject([{ code: 'video_too_long', confidence: 'low' }]);
    const instance = { configuration: { statuses: { max_characters: 10 } } };
    expect(validate({ text: 'a'.repeat(11) }, 'mastodon', { instance }).errors).toMatchObject([{ confidence: 'high' }]);
  });

  it('TikTok video: the caption may be passed as title (post_info.title)', () => {
    const media: MediaItem[] = [{ type: 'video' }];
    expect(codes({ title: 'a'.repeat(2200), media }, 'tiktok')).toEqual([]);
    expect(validate({ title: 'a'.repeat(2201), media }, 'tiktok').errors).toMatchObject([
      { code: 'field_too_long', path: 'title', limit: 2200, sourceUrl: 'https://developers.tiktok.com/doc/content-posting-api-reference-direct-post' },
    ]);
    const big = validate({ media: [{ type: 'video', bytes: 4294967297 }] }, 'tiktok').errors[0];
    expect(big?.sourceUrl).toBe('https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide');
  });

  it('Instagram carousel: videos are checked', () => {
    const image: MediaItem = { type: 'image', format: 'jpg' };
    const ok = validate({ media: [image, { type: 'video', format: 'mp4', durationSec: 60 }] }, 'instagram', { surface: 'carousel' });
    expect(ok.errors).toEqual([]);
    const bad = validate({ media: [image, { type: 'video', format: 'avi', durationSec: 61 }] }, 'instagram', { surface: 'carousel' });
    expect(bad.errors.map((e) => e.code)).toEqual(['format_not_allowed', 'video_too_long']);
  });

  it('alt text is checked per media item', () => {
    const media = (altText: string): MediaItem[] => [{ type: 'image', format: 'jpg', altText }];
    expect(codes({ media: media('a'.repeat(1000)) }, 'instagram')).toEqual([]);
    expect(validate({ media: media('a'.repeat(1001)) }, 'instagram').errors).toMatchObject([
      { code: 'field_too_long', path: 'media[0].altText', limit: 1000, actual: 1001 },
    ]);
  });

  it('YouTube tags: each separating space counts, a tag with a space counts 2 more', () => {
    const media: MediaItem[] = [{ type: 'video' }];
    const tags = Array.from({ length: 50 }, () => 'abcdefghi'); // 50 * 9 + 49 separators = 499
    expect(codes({ tags, media }, 'youtube')).toEqual([]);
    expect(validate({ tags: [...tags.slice(1), 'abcd fghi'], media }, 'youtube').errors).toMatchObject([
      { code: 'field_too_long', path: 'tags', limit: 500, actual: 501 },
    ]);
  });

  it('getSpec returns read-only data', () => {
    const spec = getSpec('x', 'post');
    // @ts-expect-error the dataset is read-only
    expect(() => (spec.text!.max = 1)).toThrow();
  });

  it('Telegram: the caption limit applies when media is attached', () => {
    const text = 'a'.repeat(2000);
    expect(validate({ text }, 'telegram').ok).toBe(true);
    const err = validate({ text, media: [{ type: 'image' }] }, 'telegram').errors[0];
    expect(err).toMatchObject({ code: 'text_too_long', limit: 1024, sourceUrl: 'https://core.telegram.org/bots/api#sendphoto' });
  });

  it('Facebook reels must be 9:16 (with 1% tolerance)', () => {
    const reel = (width: number, height: number): Post => ({ media: [{ type: 'video', width, height, durationSec: 30 }] });
    expect(codes(reel(1080, 1920), 'facebook', { surface: 'reel' })).toEqual([]);
    expect(codes(reel(1080, 1080), 'facebook', { surface: 'reel' })).toEqual(['aspect_ratio_out_of_range']);
  });

  it('YouTube: description is an alias of text and is checked against the same limit', () => {
    const media: MediaItem[] = [{ type: 'video' }];
    const res = validate({ title: 'Title', description: 'a'.repeat(5001), media }, 'youtube');
    expect(res.errors).toMatchObject([{ code: 'text_too_long', path: 'description', limit: 5000 }]);
  });

  it('error objects carry code, path, limit, actual, sourceUrl, confidence', () => {
    const [err] = validate({ text: 'a'.repeat(281) }, 'x').errors;
    expect(err).toEqual({
      code: 'text_too_long',
      path: 'text',
      limit: 280,
      actual: 281,
      sourceUrl: 'https://docs.x.com/fundamentals/counting-characters',
      confidence: 'high',
      message: expect.any(String),
    });
  });

  it('getSpec returns frozen data', () => {
    const spec = getSpec('x', 'post');
    expect(Object.isFrozen(spec.text)).toBe(true);
  });
});
