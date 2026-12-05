export declare const STALE_AFTER_DAYS: number;
export declare function staleSources(
  specs: unknown[],
  now?: number,
  days?: number,
): Array<{ network: string; path: string; lastVerified: string; url: string }>;
