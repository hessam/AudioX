import { BandNode, BandLink } from '../types';
import { DNA_LAYERS } from '../dnaData';

// The "story" of a band: who it came from and who it led to, each with a reason.
export interface StoryItem {
  id: string;
  name: string;
  year: number | null;
  why: string;       // One sentence on the link, from the link's own context
  shared: string[];  // Sound traits both bands have (from the genome); may be empty
  strength: number;  // 1-5, from the link width
}
export interface Story {
  cameFrom: StoryItem[];
  ledTo: StoryItem[];
}

const markerNames = new Map<string, string>();
DNA_LAYERS.forEach(layer => layer.markers.forEach(m => markerNames.set(m.id, m.name)));

const endOf = (v: string | BandNode) => (typeof v === 'string' ? v : v.id);

// Formation year, falling back to the decade in a title like "USA | 1980s | Thrash | ..."
export const yearOf = (node: BandNode): number | null => {
  if (node.year) return node.year;
  const decade = parseInt(node.title?.split('|')[1] ?? '', 10);
  return Number.isFinite(decade) ? decade : null;
};

// Genome markers both bands show clearly (value 3 or more), strongest shared first
export const sharedTraits = (a: BandNode, b: BandNode, limit = 3): string[] => {
  if (!a.dnaProfile || !b.dnaProfile) return [];
  const values = (n: BandNode) => {
    const map = new Map<string, number>();
    Object.values(n.dnaProfile!).forEach(entries => entries.forEach(e => map.set(e.id, e.value)));
    return map;
  };
  const av = values(a);
  const bv = values(b);
  const shared: { id: string; score: number }[] = [];
  av.forEach((value, id) => {
    const other = bv.get(id);
    if (value >= 3 && other !== undefined && other >= 3) shared.push({ id, score: Math.min(value, other) });
  });
  return shared
    .sort((x, y) => y.score - x.score || x.id.localeCompare(y.id))
    .map(s => markerNames.get(s.id))
    .filter((name): name is string => !!name)
    .slice(0, limit);
};

const describe = (link: BandLink): string => {
  const text = link.influenceContext?.trim();
  if (text) return text;
  return link.influenceType === 'cover' ? 'Covered their music'
    : link.influenceType === 'member' ? 'Shared members'
    : 'A listed influence';
};

export const buildStory = (node: BandNode, nodes: BandNode[], links: BandLink[], limit = 6): Story => {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const make = (other: BandNode, link: BandLink): StoryItem => ({
    id: other.id,
    name: other.label,
    year: yearOf(other),
    why: describe(link),
    shared: sharedTraits(node, other),
    strength: Math.min(5, Math.max(1, link.width || 1)),
  });
  const seen = new Set<string>();
  const cameFrom: StoryItem[] = [];
  const ledTo: StoryItem[] = [];

  links.forEach(link => {
    const source = endOf(link.source);
    const target = endOf(link.target);
    if (target === node.id && source !== node.id) {
      const other = byId.get(source);
      if (other && !seen.has(`from:${other.id}`)) { seen.add(`from:${other.id}`); cameFrom.push(make(other, link)); }
    }
    if (source === node.id && target !== node.id) {
      const other = byId.get(target);
      if (other && !seen.has(`to:${other.id}`)) { seen.add(`to:${other.id}`); ledTo.push(make(other, link)); }
    }
  });

  // Strongest links first, kept to a readable few, then shown oldest to newest
  const pick = (items: StoryItem[]) =>
    items.sort((a, b) => b.strength - a.strength || (a.year ?? 0) - (b.year ?? 0)).slice(0, limit)
      .sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
  return { cameFrom: pick(cameFrom), ledTo: pick(ledTo) };
};
