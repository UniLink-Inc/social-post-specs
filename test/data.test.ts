import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import schema from '../schema/spec.schema.json';
import { STALE_AFTER_DAYS, staleSources } from '../scripts/fresh.mjs';
import { END, renderTable, START } from '../scripts/table.mjs';
import readme from '../README.md?raw';

const DAY_MS = 24 * 60 * 60 * 1000;

const files = import.meta.glob<Record<string, unknown>>('../data/*.json', { eager: true, import: 'default' });
const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));

interface Spec {
  network: string;
  surfaces: Record<string, unknown>;
  sources: Record<string, { url: string; lastVerified: string; confidence: string }>;
}

/** Paths of every limit value (leaf) under surfaces, skipping free-text notes. */
function leafPaths(value: unknown, path: string, out: string[] = []): string[] {
  if (Array.isArray(value) || value === null || typeof value !== 'object') {
    out.push(path);
    return out;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === 'notes') continue;
    leafPaths(v, `${path}.${k}`, out);
  }
  return out;
}

function exists(obj: unknown, path: string): boolean {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (!cur || typeof cur !== 'object' || !(key in cur)) return false;
    cur = (cur as Record<string, unknown>)[key];
  }
  return true;
}

describe('data files', () => {
  const ajv = new Ajv({ allErrors: true });
  const check = ajv.compile(schema);

  it('there is one file per network', () => {
    expect(entries.length).toBe(12);
  });

  it.each(entries)('%s matches schema/spec.schema.json', (file, data) => {
    const valid = check(data);
    expect(check.errors ?? [], file).toEqual([]);
    expect(valid).toBe(true);
    expect(file).toBe(`../data/${(data as unknown as Spec).network}.json`);
  });

  it.each(entries)('%s: every value has a source, every source points at a value', (_file, data) => {
    const spec = data as unknown as Spec;
    const keys = Object.keys(spec.sources);
    const covered = (path: string) => keys.some((k) => path === k || path.startsWith(`${k}.`));
    const uncovered = leafPaths(spec.surfaces, 'surfaces').filter((p) => !covered(p) && !p.endsWith('.overridesFrom'));
    expect(uncovered).toEqual([]);
    expect(keys.filter((k) => !exists(spec, k))).toEqual([]);
  });

  it.each(entries)('%s: defaultSurface exists', (_file, data) => {
    const spec = data as unknown as Spec & { defaultSurface: string };
    expect(Object.keys(spec.surfaces)).toContain(spec.defaultSurface);
  });

  it.each(entries)('%s: every lastVerified is a real date, not in the future', (_file, data) => {
    const now = Date.now();
    const bad = Object.entries((data as unknown as Spec).sources)
      .map(([path, s]) => ({ path, days: (now - Date.parse(`${s.lastVerified}T00:00:00Z`)) / DAY_MS }))
      .filter(({ days }) => days < -1 || Number.isNaN(days));
    expect(bad).toEqual([]);
  });
});

// The 180-day check itself runs on a schedule (.github/workflows/freshness.yml), not here, so
// a contributor's PR never fails because an unrelated value aged out. This tests the checker.
describe('freshness checker', () => {
  const spec = (lastVerified: string) => ({ network: 'x', sources: { 'surfaces.post': { url: 'https://a.example', lastVerified } } });

  it(`flags a value older than ${STALE_AFTER_DAYS} days`, () => {
    expect(staleSources([spec('2026-12-04')], Date.parse('2027-06-03T00:00:00Z'))).toEqual([
      { network: 'x', path: 'surfaces.post', lastVerified: '2026-12-04', url: 'https://a.example' },
    ]);
  });

  it(`passes a value exactly ${STALE_AFTER_DAYS} days old; an unreadable date is stale`, () => {
    expect(staleSources([spec('2026-12-05')], Date.parse('2027-06-03T00:00:00Z'))).toEqual([]);
    expect(staleSources([spec('soon')])).toHaveLength(1);
  });
});

describe('README', () => {
  it('network table is in sync with data/ (run `npm run table` to update)', () => {
    const start = readme.indexOf(START);
    const end = readme.indexOf(END);
    expect(start).toBeGreaterThan(-1);
    expect(readme.slice(start + START.length, end).trim()).toBe(renderTable(entries.map(([, d]) => d)));
  });
});
