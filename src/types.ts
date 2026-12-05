export type NetworkId =
  | 'x'
  | 'bluesky'
  | 'threads'
  | 'mastodon'
  | 'instagram'
  | 'facebook'
  | 'linkedin'
  | 'tiktok'
  | 'youtube'
  | 'pinterest'
  | 'telegram'
  | 'discord';

/**
 * chars = Unicode code points, weighted = twitter-text v3 weighting,
 * graphemes = user-perceived characters, utf16 = UTF-16 code units, bytes = UTF-8 bytes.
 */
export type TextUnit = 'chars' | 'weighted' | 'graphemes' | 'utf16' | 'bytes';

export type MediaType = 'image' | 'video';

export interface AspectRange {
  /** Minimum width / height, inclusive. */
  min?: number;
  /** Maximum width / height, inclusive. */
  max?: number;
}

export interface TextLimit {
  max: number;
  unit: TextUnit;
  /** A second cap in UTF-8 bytes that applies together with `max` (Bluesky). */
  maxBytes?: number;
  /** Every URL counts as this many units regardless of its length. */
  urlWeight?: number;
  /** Cap that applies instead of `max` when the post has media (Telegram captions). */
  maxWithMedia?: number;
  /** utf8-bytes: each emoji counts as its UTF-8 byte length (Threads). */
  emoji?: 'utf8-bytes';
  /** `@user@domain` counts as `@user` (Mastodon). */
  remoteMentionsCountLocalPart?: boolean;
}

export interface FieldLimit {
  max: number;
  unit: TextUnit;
}

export interface MediaLimit {
  required?: boolean;
  minItems?: number;
  maxItems?: number;
  /** Whether images and videos may be combined in one post. */
  mixed?: boolean;
  types?: MediaType[];
  /** Per-kind caps. `gif` is an image item whose format is gif. */
  maxPerType?: Partial<Record<'image' | 'gif' | 'video', number>>;
}

export interface ImageLimit {
  formats?: string[];
  maxBytes?: number;
  maxBytesByFormat?: Record<string, number>;
  aspect?: AspectRange;
}

export interface VideoLimit {
  formats?: string[];
  minSec?: number;
  maxSec?: number;
  maxBytes?: number;
  aspect?: AspectRange;
}

export interface Limits {
  text?: TextLimit;
  fields?: Partial<Record<'title' | 'description' | 'altText' | 'link' | 'tags', FieldLimit>>;
  hashtags?: { max: number };
  mentions?: { max: number };
  links?: { max: number };
  media?: MediaLimit;
  image?: ImageLimit;
  video?: VideoLimit;
}

export interface TierOverride {
  text?: Partial<Pick<TextLimit, 'max' | 'maxBytes' | 'maxWithMedia'>>;
  image?: Pick<ImageLimit, 'maxBytes'>;
  video?: Partial<Pick<VideoLimit, 'minSec' | 'maxSec' | 'maxBytes'>>;
}

export interface SurfaceSpec extends Limits {
  /** Limits the server or account can change at runtime; pass them to validate(). */
  overridesFrom?: 'instance' | 'creator_info';
  tiers?: Record<string, TierOverride>;
  notes?: string;
}

export interface Source {
  url: string;
  /** YYYY-MM-DD */
  lastVerified: string;
  /** high: the official page states it. medium: official but indirect. low: not stated in official docs. */
  confidence: 'high' | 'medium' | 'low';
  note?: string;
}

/** Read-only view of the dataset, as returned by getSpec(). */
export type DeepReadonly<T> = T extends readonly (infer U)[]
  ? ReadonlyArray<DeepReadonly<U>>
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export interface NetworkSpec {
  network: NetworkId;
  name: string;
  defaultSurface: string;
  surfaces: Record<string, SurfaceSpec>;
  /** Keyed by JSON path inside this spec; a key covers every value below it. */
  sources: Record<string, Source>;
}

export interface MediaItem {
  type: MediaType;
  bytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  /** File extension or MIME type: 'jpg', 'png', 'gif', 'mp4', 'video/quicktime', ... */
  format?: string;
  /** Alt text, checked against `fields.altText` where the network has one. */
  altText?: string;
}

export interface Post {
  /** Body, caption or description. */
  text?: string;
  title?: string;
  /** Alias of `text` for networks that call the body a description; checked against the same limit. */
  description?: string;
  link?: string;
  /** Tags (YouTube), checked against `fields.tags`: each single space separating tags counts, a tag with a space counts 2 more (it is quoted). */
  tags?: string[];
  media?: MediaItem[];
}

/** The subset of a Mastodon `GET /api/v2/instance` response that validate() reads. */
export interface MastodonInstance {
  configuration?: {
    statuses?: {
      max_characters?: number;
      max_media_attachments?: number;
      characters_reserved_per_url?: number;
    };
    media_attachments?: {
      image_size_limit?: number;
      video_size_limit?: number;
    };
  };
}

/** The subset of a TikTok Query Creator Info response that validate() reads. */
export interface TikTokCreatorInfo {
  max_video_post_duration_sec?: number;
}

export interface ValidateOptions {
  surface?: string;
  tier?: string;
  /** Mastodon: the instance's /api/v2/instance response. */
  instance?: MastodonInstance;
  /** TikTok: the Query Creator Info response data. */
  creatorInfo?: TikTokCreatorInfo;
}

export type ErrorCode =
  | 'text_too_long'
  | 'text_too_many_bytes'
  | 'field_too_long'
  | 'too_many_hashtags'
  | 'too_many_mentions'
  | 'too_many_links'
  | 'media_required'
  | 'too_few_media'
  | 'too_many_media'
  | 'mixed_media'
  | 'media_type_not_allowed'
  | 'format_not_allowed'
  | 'file_too_large'
  | 'aspect_ratio_out_of_range'
  | 'video_too_short'
  | 'video_too_long';

export interface ValidationError {
  code: ErrorCode;
  /** Where in the post: 'text', 'title', 'media', 'media[2].bytes', ... */
  path: string;
  limit: number | string;
  actual: number | string;
  /** Official page the limit comes from. */
  sourceUrl: string;
  /**
   * Confidence of that source. 'low' means the official docs do not state the limit, so callers
   * may treat such a failure as a warning instead of blocking the post.
   */
  confidence: Source['confidence'];
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}
