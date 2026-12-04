import bluesky from '../data/bluesky.json';
import discord from '../data/discord.json';
import facebook from '../data/facebook.json';
import instagram from '../data/instagram.json';
import linkedin from '../data/linkedin.json';
import mastodon from '../data/mastodon.json';
import pinterest from '../data/pinterest.json';
import telegram from '../data/telegram.json';
import threads from '../data/threads.json';
import tiktok from '../data/tiktok.json';
import x from '../data/x.json';
import youtube from '../data/youtube.json';
import type { NetworkId, NetworkSpec } from './types';

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

const all = [x, bluesky, threads, mastodon, instagram, facebook, linkedin, tiktok, youtube, pinterest, telegram, discord];

export const specs: Readonly<Record<NetworkId, NetworkSpec>> = deepFreeze(
  Object.fromEntries(all.map((s) => [s.network, s as unknown as NetworkSpec])) as Record<NetworkId, NetworkSpec>,
);
