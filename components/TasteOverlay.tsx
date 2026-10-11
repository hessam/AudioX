import React, { useMemo, useState } from 'react';
import { RosterBand, RosterIndex, buildCatalogue, influencePairs, searchRoster, tasteMatches } from '../services/rosterService';
import { BandLink, BandNode } from '../types';

const TASTE_STORAGE = 'audiox.taste';

const loadTaste = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(TASTE_STORAGE) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

interface TasteOverlayProps {
  nodes: BandNode[];
  links: BandLink[];
  roster: RosterIndex | null;
  onOpenBand: (name: string) => void;
  onClose: () => void;
}

// "My taste": pick bands you love, then see what they share with the rest of the catalogue
const TasteOverlay: React.FC<TasteOverlayProps> = ({ nodes, links, roster, onOpenBand, onClose }) => {
  const [seeds, setSeeds] = useState<string[]>(loadTaste);
  const [query, setQuery] = useState('');

  const updateSeeds = (next: string[]) => {
    setSeeds(next);
    try {
      localStorage.setItem(TASTE_STORAGE, JSON.stringify(next));
    } catch {
      // Storage unavailable (private mode): the list still works for this session
    }
  };

  const catalogue = useMemo(() => buildCatalogue(nodes, roster?.bands ?? []), [nodes, roster]);
  const pairs = useMemo(() => influencePairs(nodes, links, roster), [nodes, links, roster]);
  const matches = useMemo(() => (seeds.length ? tasteMatches(seeds, catalogue, pairs) : []), [seeds, catalogue, pairs]);
  const suggestions: RosterBand[] = useMemo(
    () => (query.trim().length >= 2 ? searchRoster(catalogue, query, 6).filter(b => !seeds.includes(b.name)) : []),
    [query, catalogue, seeds]
  );

  const addSeed = (name: string) => {
    if (!seeds.includes(name) && seeds.length < 10) updateSeeds([...seeds, name]);
    setQuery('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label="My taste">
      <div className="w-full max-w-lg max-h-[85vh] flex flex-col bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="p-5 border-b border-zinc-800">
          <div className="flex items-center justify-between">
            <h2 className="text-white font-bold text-lg">My taste</h2>
            <button onClick={onClose} className="text-gray-400 hover:text-white text-sm font-bold">Close</button>
          </div>
          <p className="text-xs text-gray-400 mt-1">Add the bands you love. We'll show what they share with others, starting with lesser-known bands.</p>

          <div className="flex flex-wrap gap-2 mt-3">
            {seeds.map(name => (
              <span key={name} className="inline-flex items-center gap-1.5 bg-indigo-600/20 border border-indigo-500/40 text-indigo-200 text-xs font-bold rounded-full pl-3 pr-1.5 py-1">
                {name}
                <button onClick={() => updateSeeds(seeds.filter(s => s !== name))} className="w-5 h-5 rounded-full hover:bg-indigo-500/30 text-indigo-200" aria-label={`Remove ${name}`}>×</button>
              </span>
            ))}
            {seeds.length === 0 && <span className="text-xs text-gray-500">No bands yet. Search below.</span>}
          </div>

          <div className="relative mt-3">
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Add a band you love..."
              className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
            />
            {suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-lg shadow-xl overflow-hidden z-10">
                {suggestions.map(b => (
                  <li key={b.id}>
                    <button onClick={() => addSeed(b.name)} className="w-full text-left px-3 py-2 hover:bg-zinc-700 flex justify-between gap-3">
                      <span className="text-sm text-white">{b.name}</span>
                      <span className="text-[11px] text-gray-400 truncate">{b.year || ''} {b.genres[0] ?? ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="p-5 overflow-y-auto">
          {seeds.length > 0 && matches.length === 0 && <p className="text-sm text-gray-400">No connections found yet. Try a band with known influences.</p>}
          <ul className="space-y-2">
            {matches.map(m => (
              <li key={m.name}>
                <button onClick={() => onOpenBand(m.name)} className="w-full text-left bg-zinc-800/60 hover:bg-zinc-800 border border-zinc-700/60 rounded-xl p-3 transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white">{m.name}</span>
                    {m.hiddenGem && <span className="text-[9px] font-black uppercase tracking-widest text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-1.5 py-0.5">Hidden gem</span>}
                  </div>
                  <div className="text-[11px] text-gray-400 mt-1">{m.reasons.join(' · ')}</div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};

export default TasteOverlay;
