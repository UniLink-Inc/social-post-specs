// Renders the README network table from data/*.json.
//   node scripts/table.mjs          print the table
//   node scripts/table.mjs --write  replace the table between the markers in README.md
// test/data.test.ts fails when README.md is out of sync.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const START = '<!-- table:start -->';
export const END = '<!-- table:end -->';

const UNIT = { chars: 'chars', weighted: 'weighted', graphemes: 'graphemes', utf16: 'UTF-16 units', bytes: 'bytes' };

function text(t) {
  if (!t) return '—';
  let s = `${t.max.toLocaleString('en-US')} ${UNIT[t.unit]}`;
  if (t.maxBytes) s += ` and ${t.maxBytes.toLocaleString('en-US')} bytes`;
  if (t.maxWithMedia) s += ` (${t.maxWithMedia.toLocaleString('en-US')} with media)`;
  if (t.urlWeight) s += `, URL = ${t.urlWeight}`;
  return s;
}

function media(m) {
  if (!m || m.maxItems === undefined) return m?.required ? 'required' : '—';
  const min = m.minItems ?? (m.required ? 1 : 0);
  const range = min === m.maxItems ? `${min}` : `${min}–${m.maxItems}`;
  const parts = [range];
  if (m.types?.length === 1) parts.push(`${m.types[0]} only`);
  else if (m.mixed === false) parts.push('no mixing');
  return parts.join(', ');
}

function video(v) {
  if (!v || (v.minSec === undefined && v.maxSec === undefined)) return '—';
  const fmt = (s) => (s >= 60 && s % 60 === 0 ? `${s / 60} min` : `${s} s`);
  if (v.minSec === undefined) return `up to ${fmt(v.maxSec)}`;
  return v.maxSec === undefined ? `from ${fmt(v.minSec)}` : `${fmt(v.minSec)}–${fmt(v.maxSec)}`;
}

function lowConfidence(spec, surface) {
  return Object.entries(spec.sources)
    .filter(([path, s]) => s.confidence === 'low' && path.startsWith(`surfaces.${surface}.`))
    .map(([path]) => `\`${path.slice(`surfaces.${surface}.`.length)}\``)
    .join(', ');
}

export function renderTable(specs) {
  const rows = ['| Network | Surface | Text | Media items | Video length | Low confidence |', '|---|---|---|---|---|---|'];
  for (const spec of specs) {
    for (const [name, s] of Object.entries(spec.surfaces)) {
      rows.push(`| ${spec.name} | ${name} | ${text(s.text)} | ${media(s.media)} | ${video(s.video)} | ${lowConfidence(spec, name)} |`);
    }
  }
  return rows.join('\n');
}

function loadSpecs(dataDir) {
  return readdirSync(dataDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(new URL(f, dataDir), 'utf8')));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = new URL('../', import.meta.url);
  const table = renderTable(loadSpecs(new URL('data/', root)));
  if (process.argv.includes('--write')) {
    const readmeUrl = new URL('README.md', root);
    const readme = readFileSync(readmeUrl, 'utf8');
    const start = readme.indexOf(START);
    const end = readme.indexOf(END);
    if (start < 0 || end < 0) throw new Error('README.md has no table markers');
    writeFileSync(readmeUrl, `${readme.slice(0, start + START.length)}\n${table}\n${readme.slice(end)}`);
  } else {
    console.log(table);
  }
}
