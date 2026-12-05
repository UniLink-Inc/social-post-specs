import { countText } from './count';
import { specs } from './data';
import type { DeepReadonly, MastodonInstance, NetworkId, NetworkSpec, Post, SurfaceSpec, ValidateOptions, ValidationResult } from './types';
import { networkSpec, surfaceName, validatePost } from './validate';

export type * from './types';

/** Every network id in the dataset. */
export const networks = Object.keys(specs) as NetworkId[];

/** The full spec of a network (all surfaces and their sources), or one surface of it. */
export function getSpec(network: NetworkId): DeepReadonly<NetworkSpec>;
export function getSpec(network: NetworkId, surface: string): DeepReadonly<SurfaceSpec>;
export function getSpec(network: NetworkId, surface?: string): DeepReadonly<NetworkSpec> | DeepReadonly<SurfaceSpec> {
  const spec = networkSpec(network);
  if (surface === undefined) return spec;
  return spec.surfaces[surfaceName(spec, surface)] as SurfaceSpec;
}

export interface CountOptions {
  surface?: string;
  /** Mastodon: the instance's /api/v2/instance response (changes the URL weight). */
  instance?: MastodonInstance;
}

/**
 * Length of `text` the way the network counts it, in the surface's text unit
 * (weighted for X, graphemes for Bluesky and Mastodon, UTF-16 for TikTok and Telegram, ...).
 */
export function count(text: string, network: NetworkId, options: CountOptions = {}): number {
  const spec = networkSpec(network);
  const name = surfaceName(spec, options.surface);
  const surface = spec.surfaces[name] as SurfaceSpec;
  if (!surface.text) throw new TypeError(`${network}/${name} has no text`);
  if (options.instance && surface.overridesFrom !== 'instance') throw new TypeError(`options.instance does not apply to ${network}/${name}`);
  const urlWeight = options.instance?.configuration?.statuses?.characters_reserved_per_url;
  return countText(text, urlWeight === undefined ? surface.text : { ...surface.text, urlWeight });
}

/** Checks a post against a network's limits. Throws only for an unknown network, surface or tier. */
export function validate(post: Post, network: NetworkId, options: ValidateOptions = {}): ValidationResult {
  return validatePost(post, network, options);
}
