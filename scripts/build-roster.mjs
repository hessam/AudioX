// Builds public/data/roster.json from Wikidata: rock and metal bands formed 1950–2015,
// with formation year, country, genres and "influenced by" links where Wikidata has them.
// Run: node scripts/build-roster.mjs   (needs network; takes a few minutes)
import { writeFile } from 'node:fs/promises';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const HEADERS = { Accept: 'application/sparql-results+json', 'User-Agent': 'AudioX-roster/0.1 (local dev; mousavi.hessam@gmail.com)' };
const PAGE = 2000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const BASE = `
  ?band wdt:P31 wd:Q215380 ; wdt:P136 ?g .
  ?g wdt:P279* wd:Q11399 .
  ?band wdt:P571 ?inc . FILTER(YEAR(?inc) >= 1950 && YEAR(?inc) <= 2015)
`;

async function query(sparql) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(ENDPOINT, { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ query: sparql }), signal: AbortSignal.timeout(180000) }).catch(err => ({ ok: false, status: err.name }));
    if (res.ok) return (await res.json()).results.bindings;
    console.warn(`attempt ${attempt} failed (${res.status}); retrying`);
    await sleep(3000 * attempt);
  }
  throw new Error('Wikidata query failed after retries');
}

const qid = uri => uri.split('/').pop();

// 1) Bands with label and formation year. Keyset paging (by band URI) stays fast on Wikidata.
const bands = new Map();
let last = 'http://www.wikidata.org/entity/Q0';
for (;;) {
  const rows = await query(`
    SELECT ?band ?bandLabel ?inc WHERE {
      ${BASE}
      ?band rdfs:label ?bandLabel . FILTER(LANG(?bandLabel) = "en")
      FILTER(STR(?band) > "${last}")
    } ORDER BY ?band LIMIT ${PAGE}`);
  for (const r of rows) {
    const id = qid(r.band.value);
    if (!bands.has(id)) bands.set(id, { id, name: r.bandLabel.value, year: new Date(r.inc?.value ?? '').getUTCFullYear() || null, country: null, genres: new Set() });
  }
  console.log(`bands: ${rows.length} rows, ${bands.size} so far`);
  if (rows.length === 0) break;
  last = rows[rows.length - 1].band.value;
  if (rows.length < PAGE) break;
  await sleep(1000);
}

// 2) Genres and country for those bands, in batches (cheap, targeted lookups)
const ids = [...bands.keys()];
for (let i = 0; i < ids.length; i += 150) {
  const values = ids.slice(i, i + 150).map(id => `wd:${id}`).join(' ');
  const rows = await query(`
    SELECT ?band ?genreLabel ?countryLabel WHERE {
      VALUES ?band { ${values} }
      ?band wdt:P136 ?g . ?g rdfs:label ?genreLabel . FILTER(LANG(?genreLabel) = "en")
      OPTIONAL { ?band wdt:P495 ?c . ?c rdfs:label ?countryLabel . FILTER(LANG(?countryLabel) = "en") }
    }`);
  for (const r of rows) {
    const b = bands.get(qid(r.band.value));
    if (!b) continue;
    b.genres.add(r.genreLabel.value);
    if (!b.country && r.countryLabel) b.country = r.countryLabel.value;
  }
  console.log(`genres: ${Math.min(i + 150, ids.length)}/${ids.length}`);
  await sleep(800);
}

// 3) Influence links ("influenced by", P737), keyset paged
const edges = [];
last = 'http://www.wikidata.org/entity/Q0';
for (;;) {
  const rows = await query(`
    SELECT ?band ?infl WHERE {
      ${BASE}
      ?band wdt:P737 ?infl . ?infl wdt:P31 wd:Q215380 .
      FILTER(STR(?band) > "${last}")
    } ORDER BY ?band LIMIT ${PAGE}`);
  for (const r of rows) edges.push({ from: qid(r.infl.value), to: qid(r.band.value) });
  console.log(`edges: ${rows.length} rows`);
  if (rows.length === 0) break;
  last = rows[rows.length - 1].band.value;
  if (rows.length < PAGE) break;
  await sleep(1000);
}

const inRoster = new Set(bands.keys());
const roster = [...bands.values()]
  .filter(b => b.name && b.year)
  .map(b => ({ id: b.id, name: b.name, year: b.year, country: b.country, genres: [...b.genres].sort().slice(0, 6) }))
  .sort((a, b) => a.name.localeCompare(b.name));
const links = edges.filter(e => inRoster.has(e.from) && inRoster.has(e.to));

await writeFile(new URL('../public/data/roster.json', import.meta.url), JSON.stringify({ source: 'Wikidata (CC0)', generated: new Date().toISOString(), bands: roster, influences: links }));
console.log(`wrote ${roster.length} bands and ${links.length} influence links`);
