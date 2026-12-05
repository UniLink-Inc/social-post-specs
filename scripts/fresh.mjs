// Freshness check: lists every source whose lastVerified is older than 180 days.
//   node scripts/fresh.mjs   prints the stale entries and exits 1 when there are any
// Runs on a schedule in .github/workflows/freshness.yml (which opens an issue), not in npm test,
// so a contributor's PR never fails because an unrelated value aged out.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const STALE_AFTER_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sources older than `days` (or with an unreadable date) as { network, path, lastVerified, url }. */
export function staleSources(specs, now = Date.now(), days = STALE_AFTER_DAYS) {
  return specs.flatMap((spec) =>
    Object.entries(spec.sources)
      .filter(([, s]) => {
        const age = (now - Date.parse(`${s.lastVerified}T00:00:00Z`)) / DAY_MS;
        return Number.isNaN(age) || age > days;
      })
      .map(([path, s]) => ({ network: spec.network, path, lastVerified: s.lastVerified, url: s.url })),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dataDir = new URL('../data/', import.meta.url);
  const specs = readdirSync(dataDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(new URL(f, dataDir), 'utf8')));
  const stale = staleSources(specs);
  if (stale.length === 0) {
    console.log(`All sources were verified within ${STALE_AFTER_DAYS} days.`);
  } else {
    console.log(`Sources not verified in the last ${STALE_AFTER_DAYS} days:\n`);
    for (const s of stale) console.log(`- ${s.network}: \`${s.path}\` (last verified ${s.lastVerified}) ${s.url}`);
    process.exitCode = 1;
  }
}
