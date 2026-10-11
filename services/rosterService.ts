import { BandNode, BandLink } from '../types';

// Catalogue of rock and metal bands (public/data/roster.json, built by scripts/build-roster.mjs from Wikidata).
export interface RosterBand {
  id: string;
  name: string;
  year: number;
  country: string | null;
  genres: string[];
}
export interface RosterInfluence { from: string; to: string }
interface RosterFile { bands: RosterBand[]; influences: RosterInfluence[] }

// Canonical key so "Blue Öyster Cult", "blue oyster cult" and "Blue Oyster Cult" all match
export const normalizeName = (name: string) =>
  name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Lanes (the graph's vertical axis) from genre keywords. Order matters: first match wins.
const LANE_RULES: { group: number; words: string[] }[] = [
  { group: 5, words: ['thrash', 'groove metal', 'grunge', 'nu metal', 'alternative metal', 'death metal', 'black metal'] },
  { group: 4, words: ['heavy metal', 'speed metal', 'doom', 'nwobhm', 'proto-metal'] },
  { group: 3, words: ['progressive', 'art rock', 'glam', 'theatrical', 'symphonic'] },
  { group: 2, words: ['southern', 'hard rock', 'boogie', 'arena rock', 'country rock', 'blues rock'] },
  { group: 0, words: ['blues', 'rockabilly', 'rock and roll', 'rock n roll', 'rhythm and blues', 'jazz'] },
  { group: 1, words: ['psychedelic', 'British invasion', 'beat', 'garage', 'pop rock'] },
  { group: 6, words: ['alternative rock', 'post-', 'experimental', 'industrial', 'indie', 'nu-metal', 'metalcore'] },
];
export const laneForGenres = (genres: string[]): number => {
  const text = genres.join(' | ').toLowerCase();
  for (const rule of LANE_RULES) {
    if (rule.words.some(w => text.includes(w.toLowerCase()))) return rule.group;
  }
  return /metal/.test(text) ? 4 : 6;
};

// Served from public/data so the app builds without it. Missing file = empty catalogue,
// and search and taste fall back to the bands already on the map.
let cache: RosterFile | null = null;
const loadRoster = async (): Promise<RosterFile> => {
  if (cache) return cache;
  try {
    const res = await fetch('/data/roster.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cache = (await res.json()) as RosterFile;
  } catch (err) {
    console.warn('Band catalogue not loaded (run scripts/build-roster.mjs):', err);
    cache = { bands: [], influences: [] };
  }
  return cache;
};

// Lazy load so the catalogue is only fetched when someone searches or opens a band
let rosterIndex: { bands: RosterBand[]; byKey: Map<string, RosterBand>; influences: RosterInfluence[]; idToName: Map<string, string> } | null = null;
export const getRosterIndex = async () => {
  if (rosterIndex) return rosterIndex;
  const file = await loadRoster();
  const byKey = new Map(file.bands.map(b => [normalizeName(b.name), b]));
  const idToName = new Map(file.bands.map(b => [b.id, b.name]));
  rosterIndex = { bands: file.bands, byKey, influences: file.influences, idToName };
  return rosterIndex;
};

export const searchRoster = (bands: RosterBand[], query: string, limit = 8): RosterBand[] => {
  const q = normalizeName(query);
  if (!q) return [];
  const starts: RosterBand[] = [];
  const contains: RosterBand[] = [];
  for (const b of bands) {
    const key = normalizeName(b.name);
    if (key.startsWith(q)) starts.push(b);
    else if (key.includes(q)) contains.push(b);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
};

// Genres for a band on the map: curated bands keep genre in the title ("USA | 1980s | Thrash Metal | ...")
export const genresForNode = (node: BandNode): string[] => {
  if (node.title) {
    const parts = node.title.split('|').map(p => p.trim());
    if (parts[2]) return [parts[2]];
  }
  return [];
};

export const decadeOf = (year: number | undefined | null) => (year ? Math.floor(year / 10) * 10 : null);

export const LANE_COLORS = ['#ff4444', '#4444ff', '#ffaa00', '#aa00aa', '#666666', '#4444ff', '#ffffff', '#333333'];

// Map a catalogue band to a graph node, so it can be added to the 3D map
export const rosterBandToNode = (band: RosterBand, lane: number): BandNode => ({
  id: band.name,
  label: band.name,
  color: LANE_COLORS[lane] ?? '#ffffff',
  title: `${band.country ?? '?'} | ${decadeOf(band.year)}s | ${band.genres.slice(0, 2).join(', ') || 'Rock'}`,
  size: 20,
  group: lane,
  year: band.year,
  tier: 'branch',
} as BandNode);

// Relations for one band from the influence links already on the map
export const relationsFor = (nodeId: string, links: BandLink[]) => {
  const influencedBy: string[] = [];
  const influenced: string[] = [];
  for (const l of links) {
    const s = typeof l.source === 'string' ? l.source : (l.source as BandNode).id;
    const t = typeof l.target === 'string' ? l.target : (l.target as BandNode).id;
    if (t === nodeId && !influencedBy.includes(s)) influencedBy.push(s);
    if (s === nodeId && !influenced.includes(t)) influenced.push(t);
  }
  return { influencedBy, influenced };
};

// Taste: from bands the user loves, find others with shared lineage or sound.
// Score = lineage closeness (1 hop: strong, 2 hops: weak) + shared genre + same decade.
export interface TasteMatch { name: string; score: number; reasons: string[]; hiddenGem: boolean }

export const tasteMatches = (
  seedNames: string[],
  catalogue: RosterBand[],
  influences: { from: string; to: string }[],
  limit = 12
): TasteMatch[] => {
  const seeds = seedNames.map(n => ({ name: n, key: normalizeName(n) }));
  const seedKeys = new Set(seeds.map(s => s.key));
  const byKey = new Map(catalogue.map(b => [normalizeName(b.name), b]));

  // Undirected lineage graph keyed by normalized name
  const neighbours = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (!neighbours.has(a)) neighbours.set(a, new Set());
    neighbours.get(a)!.add(b);
  };
  for (const e of influences) {
    const a = normalizeName(e.from);
    const b = normalizeName(e.to);
    add(a, b);
    add(b, a);
  }

  const seedGenres = new Set<string>();
  const seedDecades = new Set<number>();
  for (const s of seeds) {
    const band = byKey.get(s.key);
    if (band) {
      band.genres.forEach(g => seedGenres.add(g.toLowerCase()));
      const d = decadeOf(band.year);
      if (d) seedDecades.add(d);
    }
  }

  const scores = new Map<string, { score: number; reasons: string[]; name: string }>();
  const consider = (key: string, name: string, points: number, reason: string) => {
    if (seedKeys.has(key)) return;
    const cur = scores.get(key) ?? { score: 0, reasons: [], name };
    cur.score += points;
    if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
    scores.set(key, cur);
  };

  for (const s of seeds) {
    const direct = neighbours.get(s.key) ?? new Set<string>();
    for (const n of direct) {
      const band = byKey.get(n);
      const display = band?.name ?? n;
      consider(n, display, 3, `Linked to ${s.name}`);
      for (const n2 of neighbours.get(n) ?? []) {
        if (seedKeys.has(n2) || n2 === s.key || direct.has(n2)) continue;
        const band2 = byKey.get(n2);
        consider(n2, band2?.name ?? n2, 1, `Two steps from ${s.name}`);
      }
    }
  }

  // Shared genre and era, for everyone in the catalogue who has the same genre or decade
  for (const band of catalogue) {
    const key = normalizeName(band.name);
    if (seedKeys.has(key)) continue;
    const shared = band.genres.filter(g => seedGenres.has(g.toLowerCase()));
    if (shared.length) consider(key, band.name, 1.5 * Math.min(shared.length, 2), `Shares ${shared.slice(0, 2).join(' & ')}`);
    const d = decadeOf(band.year);
    if (d && seedDecades.has(d) && shared.length) consider(key, band.name, 0.5, `Same era (${d}s)`);
  }

  const degree = (key: string) => neighbours.get(key)?.size ?? 0;
  return [...scores.entries()]
    .map(([key, v]) => ({ name: v.name, score: v.score, reasons: v.reasons.slice(0, 2), hiddenGem: degree(key) <= 2 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
};

export type RosterIndex = Awaited<ReturnType<typeof getRosterIndex>>;

const idOfLink = (v: string | BandNode) => (typeof v === 'string' ? v : v.id);

// Everything the user can search, taste-match or open: the catalogue plus bands already on the map
export const buildCatalogue = (nodes: BandNode[], roster: RosterBand[]): RosterBand[] => {
  const byKey = new Map<string, RosterBand>();
  roster.forEach(b => byKey.set(normalizeName(b.name), b));
  nodes.forEach(n => {
    const key = normalizeName(n.label);
    if (!byKey.has(key)) byKey.set(key, { id: n.id, name: n.label, year: n.year ?? 0, country: null, genres: genresForNode(n) });
  });
  return [...byKey.values()];
};

// Influence pairs by band name, from map links and the catalogue
export const influencePairs = (nodes: BandNode[], links: BandLink[], roster: RosterIndex | null) => {
  const label = new Map(nodes.map(n => [n.id, n.label]));
  const pairs: { from: string; to: string }[] = links.map(l => ({
    from: label.get(idOfLink(l.source)) ?? idOfLink(l.source),
    to: label.get(idOfLink(l.target)) ?? idOfLink(l.target),
  }));
  if (roster) {
    roster.influences.forEach(e => {
      const from = roster.idToName.get(e.from);
      const to = roster.idToName.get(e.to);
      if (from && to) pairs.push({ from, to });
    });
  }
  return pairs;
};

// Names related to one band (both directions), for the lineage section of the band panel
export const lineageNames = (bandName: string, pairs: { from: string; to: string }[]) => {
  const key = normalizeName(bandName);
  const influencedBy: string[] = [];
  const influenced: string[] = [];
  const add = (list: string[], name: string) => {
    if (normalizeName(name) !== key && !list.some(n => normalizeName(n) === normalizeName(name))) list.push(name);
  };
  pairs.forEach(p => {
    if (normalizeName(p.to) === key) add(influencedBy, p.from);
    if (normalizeName(p.from) === key) add(influenced, p.to);
  });
  return { influencedBy: influencedBy.slice(0, 12), influenced: influenced.slice(0, 12) };
};
