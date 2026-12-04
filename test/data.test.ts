import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import schema from '../schema/spec.schema.json';
import { END, renderTable, START } from '../scripts/table.mjs';
import readme from '../README.md?raw';

const STALE_AFTER_DAYS = 180;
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

  it.each(entries)(`%s: no lastVerified is older than ${STALE_AFTER_DAYS} days`, (_file, data) => {
    const now = Date.now();
    const stale = Object.entries((data as unknown as Spec).sources)
      .map(([path, s]) => ({ path, days: Math.floor((now - Date.parse(`${s.lastVerified}T00:00:00Z`)) / DAY_MS) }))
      .filter(({ days }) => days > STALE_AFTER_DAYS || days < -1 || Number.isNaN(days));
    expect(stale, 'Re-check these values against their source and update lastVerified').toEqual([]);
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
