import { BandNode, BandLink } from '../types';

const idOf = (v: string | BandNode) => (typeof v === 'string' ? v : v.id);

// Shortest chain of influence between two bands. Direction is ignored when
// searching, so a route can run forwards or backwards through lineage.
// Returns the bands in order, or null when the two are not connected.
export function findInfluencePath(
  nodes: BandNode[],
  links: BandLink[],
  fromId: string,
  toId: string
): BandNode[] | null {
  const byId = new Map(nodes.map(n => [n.id, n]));
  if (!byId.has(fromId) || !byId.has(toId)) return null;

  const adj = new Map<string, string[]>();
  const connect = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  links.forEach(l => {
    const s = idOf(l.source);
    const t = idOf(l.target);
    connect(s, t);
    connect(t, s);
  });

  const prev = new Map<string, string | null>([[fromId, null]]);
  const queue = [fromId];
  for (let i = 0; i < queue.length && !prev.has(toId); i++) {
    const cur = queue[i];
    for (const next of adj.get(cur) ?? []) {
      if (!prev.has(next)) {
        prev.set(next, cur);
        queue.push(next);
      }
    }
  }
  if (!prev.has(toId)) return null;

  const path: BandNode[] = [];
  for (let cur: string | null = toId; cur !== null; cur = prev.get(cur) ?? null) {
    path.unshift(byId.get(cur)!);
  }
  return path;
}
