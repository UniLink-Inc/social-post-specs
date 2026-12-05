import { countText, findUrls, utf8Bytes } from './count';
import { specs } from './data';
import type {
  AspectRange,
  ErrorCode,
  MediaItem,
  NetworkId,
  NetworkSpec,
  Post,
  Source,
  SurfaceSpec,
  TierOverride,
  ValidateOptions,
  ValidationError,
  ValidationResult,
} from './types';

const MASTODON_INSTANCE_DOCS = 'https://docs.joinmastodon.org/entities/Instance/';
const TIKTOK_CREATOR_INFO_DOCS = 'https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info';
const ASPECT_TOLERANCE = 0.01;

const HASHTAG = /(?<![\p{L}\p{N}_&#])#[\p{L}\p{N}_]+/gu;
const MENTION = /(?<![\p{L}\p{N}_@])@[\p{L}\p{N}_.]+/gu;
const LINK = /^(?:https?:\/\/|www\.)/iu;
const LINK_HOST = /^(?:https?:\/\/)?(?:www\.)?([^/?#]*)/iu;

type Add = (code: ErrorCode, path: string, limitPath: string, limit: number | string, actual: number | string, message: string) => void;

export function networkSpec(network: NetworkId): NetworkSpec {
  const spec = (specs as Record<string, NetworkSpec | undefined>)[network];
  if (!spec) throw new TypeError(`Unknown network "${network}". Known: ${Object.keys(specs).join(', ')}`);
  return spec;
}

export function surfaceName(spec: NetworkSpec, surface?: string): string {
  const name = surface ?? spec.defaultSurface;
  if (!spec.surfaces[name]) {
    throw new TypeError(`Unknown surface "${name}" for ${spec.network}. Known: ${Object.keys(spec.surfaces).join(', ')}`);
  }
  return name;
}

type SourceRef = Pick<Source, 'url' | 'confidence'>;

/** The most specific source whose key is the path or one of its ancestors. */
function sourceOf(spec: NetworkSpec, path: string): SourceRef {
  for (let p = path; p; p = p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : '') {
    const s = spec.sources[p];
    if (s) return s;
  }
  return Object.values(spec.sources)[0] ?? { url: '', confidence: 'low' };
}

function hasPath(obj: unknown, path: string): boolean {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (!cur || typeof cur !== 'object' || !(key in cur)) return false;
    cur = (cur as Record<string, unknown>)[key];
  }
  return true;
}

interface Resolved {
  limits: SurfaceSpec;
  /** Source of a limit path such as "text.max". */
  source: (limitPath: string) => SourceRef;
}

function resolve(spec: NetworkSpec, options: ValidateOptions): Resolved {
  const name = surfaceName(spec, options.surface);
  const surface = spec.surfaces[name] as SurfaceSpec;
  const base = `surfaces.${name}`;
  let limits: SurfaceSpec = {
    ...surface,
    text: surface.text && { ...surface.text },
    media: { ...surface.media },
    image: surface.image && { ...surface.image },
    video: surface.video && { ...surface.video },
  };

  let tier: TierOverride | undefined;
  if (options.tier !== undefined) {
    tier = surface.tiers?.[options.tier];
    if (!tier) {
      const known = Object.keys(surface.tiers ?? {}).join(', ') || 'none';
      throw new TypeError(`Unknown tier "${options.tier}" for ${spec.network}/${name}. Known: ${known}`);
    }
    if (tier.text && limits.text) Object.assign(limits.text, tier.text);
    if (tier.image) limits.image = { ...limits.image, ...tier.image };
    if (tier.video) limits.video = { ...limits.video, ...tier.video };
  }

  // A value read from the server or the account at runtime is authoritative for that account.
  const runtime = new Map<string, SourceRef>();
  const override = (path: string, value: number | undefined, docs: string, apply: (v: number) => void) => {
    if (value === undefined) return;
    apply(value);
    runtime.set(path, { url: docs, confidence: 'high' });
  };

  if (options.instance) {
    if (surface.overridesFrom !== 'instance') throw new TypeError(`options.instance does not apply to ${spec.network}/${name}`);
    const st = options.instance.configuration?.statuses ?? {};
    const ma = options.instance.configuration?.media_attachments ?? {};
    const docs = MASTODON_INSTANCE_DOCS;
    limits.image ??= {};
    limits.video ??= {};
    override('text.max', st.max_characters, docs, (v) => limits.text && (limits.text.max = v));
    override('text.urlWeight', st.characters_reserved_per_url, docs, (v) => limits.text && (limits.text.urlWeight = v));
    override('media.maxItems', st.max_media_attachments, docs, (v) => (limits.media!.maxItems = v));
    override('image.maxBytes', ma.image_size_limit, docs, (v) => (limits.image!.maxBytes = v));
    override('video.maxBytes', ma.video_size_limit, docs, (v) => (limits.video!.maxBytes = v));
  }

  if (options.creatorInfo) {
    if (surface.overridesFrom !== 'creator_info') throw new TypeError(`options.creatorInfo does not apply to ${spec.network}/${name}`);
    limits.video ??= {};
    override('video.maxSec', options.creatorInfo.max_video_post_duration_sec, TIKTOK_CREATOR_INFO_DOCS, (v) => (limits.video!.maxSec = v));
  }

  const source = (limitPath: string): SourceRef => {
    const fromRuntime = runtime.get(limitPath);
    if (fromRuntime) return fromRuntime;
    if (tier && hasPath(tier, limitPath)) return sourceOf(spec, `${base}.tiers.${options.tier}.${limitPath}`);
    return sourceOf(spec, `${base}.${limitPath}`);
  };
  return { limits, source };
}

function normalizeFormat(format: string): string {
  const f = format.toLowerCase().replace(/^\./, '').replace(/^(image|video)\//, '');
  if (f === 'quicktime') return 'mov';
  if (f === 'jpeg') return 'jpg';
  return f;
}

function checkAspect(item: MediaItem, aspect: AspectRange | undefined, path: string, add: Add): void {
  if (!aspect || !item.width || !item.height) return;
  const ratio = item.width / item.height;
  const actual = Math.round(ratio * 10000) / 10000;
  if (aspect.min !== undefined && ratio < aspect.min * (1 - ASPECT_TOLERANCE)) {
    add('aspect_ratio_out_of_range', path, `${item.type}.aspect.min`, aspect.min, actual, `Aspect ratio ${actual} is below ${aspect.min}`);
  }
  if (aspect.max !== undefined && ratio > aspect.max * (1 + ASPECT_TOLERANCE)) {
    add('aspect_ratio_out_of_range', path, `${item.type}.aspect.max`, aspect.max, actual, `Aspect ratio ${actual} is above ${aspect.max}`);
  }
}

/**
 * Distinct links a reader sees as links: http(s):// or www. ones. Bare domains such as README.md
 * or setup.py are left out; X counts those as URLs, but a link cap is about real links.
 */
function countLinks(text: string): number {
  const links = findUrls(text, true)
    .map((u) => u.url)
    .filter((u) => LINK.test(u))
    // Scheme and host are case-insensitive, the path is not: a.com/X and a.com/x are two links.
    .map((u) => u.replace(LINK_HOST, (_m, host: string) => host.toLowerCase()).replace(/\/$/, ''));
  return new Set(links).size;
}

function checkText(post: Post, limits: SurfaceSpec, add: Add): void {
  const text = limits.text;
  if (text) {
    const withMedia = (post.media?.length ?? 0) > 0 && text.maxWithMedia !== undefined;
    const max = withMedia ? (text.maxWithMedia as number) : text.max;
    for (const key of ['text', 'description'] as const) {
      const value = post[key];
      if (value === undefined) continue;
      const n = countText(value, text);
      if (n > max) add('text_too_long', key, withMedia ? 'text.maxWithMedia' : 'text.max', max, n, `${n} ${text.unit} exceeds ${max}`);
      if (text.maxBytes !== undefined) {
        const b = utf8Bytes(value);
        if (b > text.maxBytes) add('text_too_many_bytes', key, 'text.maxBytes', text.maxBytes, b, `${b} bytes exceeds ${text.maxBytes}`);
      }
    }
  }

  for (const key of ['title', 'link'] as const) {
    const value = post[key];
    const field = limits.fields?.[key];
    if (value === undefined || !field) continue;
    const n = countText(value, field);
    if (n > field.max) add('field_too_long', key, `fields.${key}.max`, field.max, n, `${key}: ${n} ${field.unit} exceeds ${field.max}`);
  }

  const tagsField = limits.fields?.tags;
  if (post.tags && post.tags.length > 0 && tagsField) {
    // YouTube: each single space separating tags counts, and a tag with a space is quoted (2 more).
    const n = post.tags.reduce((sum, tag) => sum + countText(tag, tagsField) + (tag.includes(' ') ? 2 : 0), post.tags.length - 1);
    if (n > tagsField.max) add('field_too_long', 'tags', 'fields.tags.max', tagsField.max, n, `tags: ${n} ${tagsField.unit} exceeds ${tagsField.max}`);
  }

  const altField = limits.fields?.altText;
  if (altField) {
    post.media?.forEach((item, i) => {
      if (item.altText === undefined) return;
      const n = countText(item.altText, altField);
      if (n > altField.max) {
        add('field_too_long', `media[${i}].altText`, 'fields.altText.max', altField.max, n, `altText: ${n} ${altField.unit} exceeds ${altField.max}`);
      }
    });
  }

  const body = [post.text, post.description].filter((v): v is string => v !== undefined).join('\n');
  const counts: Array<[ErrorCode, 'hashtags' | 'mentions' | 'links', () => number]> = [
    ['too_many_hashtags', 'hashtags', () => body.match(HASHTAG)?.length ?? 0],
    ['too_many_mentions', 'mentions', () => body.match(MENTION)?.length ?? 0],
    ['too_many_links', 'links', () => countLinks(body)],
  ];
  for (const [code, key, measure] of counts) {
    const cap = limits[key]?.max;
    if (cap === undefined) continue;
    const n = measure();
    if (n > cap) add(code, 'text', `${key}.max`, cap, n, `${n} ${key} exceeds ${cap}`);
  }
}

function checkMedia(media: MediaItem[], limits: SurfaceSpec, add: Add): void {
  const m = limits.media ?? {};
  if (m.required && media.length === 0) add('media_required', 'media', 'media.required', 1, 0, 'At least one media item is required');
  if (m.minItems !== undefined && media.length > 0 && media.length < m.minItems) {
    add('too_few_media', 'media', 'media.minItems', m.minItems, media.length, `${media.length} media items, minimum is ${m.minItems}`);
  }
  if (m.maxItems !== undefined && media.length > m.maxItems) {
    add('too_many_media', 'media', 'media.maxItems', m.maxItems, media.length, `${media.length} media items, maximum is ${m.maxItems}`);
  }

  const gifIsOwnKind = m.maxPerType?.gif !== undefined;
  const kinds = new Map<'image' | 'gif' | 'video', number>();
  media.forEach((item, i) => {
    if (m.types && !m.types.includes(item.type)) {
      add('media_type_not_allowed', `media[${i}].type`, 'media.types', m.types.join(','), item.type, `${item.type} is not allowed here`);
    }
    const isGif = item.type === 'image' && item.format !== undefined && normalizeFormat(item.format) === 'gif';
    const kind = gifIsOwnKind && isGif ? 'gif' : item.type;
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  });
  if (m.mixed === false && kinds.size > 1) {
    const found = [...kinds.keys()].join('+');
    add('mixed_media', 'media', 'media.mixed', 'one kind', found, `Cannot combine ${found} in one post`);
  }
  for (const [kind, n] of kinds) {
    const cap = m.maxPerType?.[kind];
    if (cap !== undefined && n > cap) add('too_many_media', 'media', 'media.maxPerType', cap, n, `${n} ${kind} items, maximum is ${cap}`);
  }

  media.forEach((item, i) => {
    const path = `media[${i}]`;
    const lim = item.type === 'image' ? limits.image : limits.video;
    if (!lim) return;
    const format = item.format ? normalizeFormat(item.format) : undefined;
    if (format && lim.formats && !lim.formats.map(normalizeFormat).includes(format)) {
      add('format_not_allowed', `${path}.format`, `${item.type}.formats`, lim.formats.join(','), format, `${format} is not an accepted ${item.type} format`);
    }
    const byFormat = item.type === 'image' && format ? limits.image?.maxBytesByFormat?.[format] : undefined;
    const maxBytes = byFormat ?? lim.maxBytes;
    if (maxBytes !== undefined && item.bytes !== undefined && item.bytes > maxBytes) {
      const limitPath = byFormat !== undefined ? 'image.maxBytesByFormat' : `${item.type}.maxBytes`;
      add('file_too_large', `${path}.bytes`, limitPath, maxBytes, item.bytes, `${item.bytes} bytes exceeds ${maxBytes}`);
    }
    if (item.type === 'video' && item.durationSec !== undefined && limits.video) {
      const { minSec, maxSec } = limits.video;
      if (minSec !== undefined && item.durationSec < minSec) {
        add('video_too_short', `${path}.durationSec`, 'video.minSec', minSec, item.durationSec, `${item.durationSec} s is shorter than ${minSec} s`);
      }
      if (maxSec !== undefined && item.durationSec > maxSec) {
        add('video_too_long', `${path}.durationSec`, 'video.maxSec', maxSec, item.durationSec, `${item.durationSec} s is longer than ${maxSec} s`);
      }
    }
    checkAspect(item, lim.aspect, path, add);
  });
}

export function validatePost(post: Post, network: NetworkId, options: ValidateOptions = {}): ValidationResult {
  const spec = networkSpec(network);
  const { limits, source } = resolve(spec, options);
  const errors: ValidationError[] = [];
  const add: Add = (code, path, limitPath, limit, actual, message) => {
    const { url, confidence } = source(limitPath);
    errors.push({ code, path, limit, actual, sourceUrl: url, confidence, message });
  };

  checkText(post, limits, add);
  checkMedia(post.media ?? [], limits, add);
  return { ok: errors.length === 0, errors };
}
