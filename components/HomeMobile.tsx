import React, { useMemo, useState } from 'react';
import { BandNode } from '../types';
import { RosterBand } from '../services/rosterService';
import { yearOf } from '../services/storyService';

interface HomeMobileProps {
  nodes: BandNode[];
  searchTerm: string;
  onSearchChange: (value: string) => void;
  mapMatches: BandNode[];       // search results already on the map
  catalogueMatches: RosterBand[]; // search results from the catalogue
  onOpenBand: (id: string) => void;
  onAddFromCatalogue: (band: RosterBand) => void;
  onOpenTaste: () => void;
  onOpenMap: () => void;
  onOpenSettings: () => void;
}

// Phone start screen: find a band, read its story. The 3D map is opt-in on small screens.
const HomeMobile: React.FC<HomeMobileProps> = ({
  nodes, searchTerm, onSearchChange, mapMatches, catalogueMatches, onOpenBand, onAddFromCatalogue, onOpenTaste, onOpenMap, onOpenSettings,
}) => {
  const [decade, setDecade] = useState<number | null>(null);

  const popular = useMemo(
    () => [...nodes].filter(n => n.tier === 'core').sort((a, b) => b.size - a.size).slice(0, 12),
    [nodes]
  );
  const decades = useMemo(() => {
    const set = new Set<number>();
    nodes.forEach(n => { const y = yearOf(n); if (y) set.add(Math.floor(y / 10) * 10); });
    return [...set].sort((a, b) => a - b);
  }, [nodes]);
  const inDecade = useMemo(
    () => (decade === null ? [] : nodes.filter(n => { const y = yearOf(n); return y && Math.floor(y / 10) * 10 === decade; }).sort((a, b) => b.size - a.size)),
    [nodes, decade]
  );
  const searching = searchTerm.trim().length > 0;

  return (
    <div className="fixed inset-0 z-30 overflow-y-auto bg-[#050505] px-4 pb-10 pt-8">
      <h1 className="text-4xl font-black text-white tracking-tighter leading-none">AUDIO<span className="text-indigo-500">X</span></h1>
      <p className="text-indigo-400 text-xs font-mono tracking-[0.2em] mt-2 uppercase">Map the DNA of rock &amp; metal</p>

      <div className="relative mt-6">
        <input
          type="search"
          inputMode="search"
          value={searchTerm}
          onChange={e => onSearchChange(e.target.value)}
          placeholder="Find a band you love..."
          aria-label="Find a band"
          className="w-full bg-zinc-900 border border-zinc-700 rounded-xl px-4 py-3.5 text-base text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
        />
      </div>

      {searching ? (
        <ul className="mt-3 space-y-2">
          {mapMatches.slice(0, 8).map(n => (
            <li key={n.id}>
              <button onClick={() => onOpenBand(n.id)} className="w-full text-left bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 active:bg-zinc-800">
                <div className="text-base font-bold text-white">{n.label}</div>
                <div className="text-xs text-gray-400">{n.title.split('|').slice(1, 3).map(p => p.trim()).join(' · ')}</div>
              </button>
            </li>
          ))}
          {catalogueMatches.map(b => (
            <li key={b.id}>
              <button onClick={() => onAddFromCatalogue(b)} className="w-full text-left bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 active:bg-zinc-800">
                <div className="text-base font-bold text-white">{b.name}</div>
                <div className="text-xs text-gray-400">{b.year || ''} {b.genres[0] ?? ''} · from the catalogue</div>
              </button>
            </li>
          ))}
          {mapMatches.length === 0 && catalogueMatches.length === 0 && (
            <li className="text-sm text-gray-400 px-1 py-3">No match yet. Try another spelling.</li>
          )}
        </ul>
      ) : (
        <>
          <h2 className="mt-8 text-[11px] font-bold uppercase tracking-widest text-gray-400">Start with a band</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {popular.map(n => (
              <button key={n.id} onClick={() => onOpenBand(n.id)} className="text-sm font-bold text-gray-100 bg-zinc-900 border border-zinc-700 rounded-full px-4 py-2.5 active:bg-zinc-800">
                {n.label}
              </button>
            ))}
          </div>

          <h2 className="mt-8 text-[11px] font-bold uppercase tracking-widest text-gray-400">Browse by era</h2>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
            {decades.map(d => (
              <button
                key={d}
                onClick={() => setDecade(decade === d ? null : d)}
                aria-pressed={decade === d}
                className={`shrink-0 text-sm font-bold rounded-full px-4 py-2.5 border ${decade === d ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-zinc-900 border-zinc-700 text-gray-200'}`}
              >
                {d}s
              </button>
            ))}
          </div>
          {decade !== null && (
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {inDecade.map(n => (
                <li key={n.id}>
                  <button onClick={() => onOpenBand(n.id)} className="w-full h-full text-left bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-3 active:bg-zinc-800">
                    <div className="text-sm font-bold text-white leading-tight">{n.label}</div>
                    <div className="text-[11px] text-gray-400 mt-0.5">{n.title.split('|')[2]?.trim()}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-8 grid grid-cols-2 gap-3">
            <button onClick={onOpenTaste} className="text-left bg-indigo-600/15 border border-indigo-500/40 rounded-xl p-4 active:bg-indigo-600/25">
              <div className="text-sm font-bold text-white">My taste</div>
              <div className="text-[11px] text-gray-300 mt-1">Bands you love, and what they share</div>
            </button>
            <button onClick={onOpenMap} className="text-left bg-zinc-900 border border-zinc-700 rounded-xl p-4 active:bg-zinc-800">
              <div className="text-sm font-bold text-white">Explore the map</div>
              <div className="text-[11px] text-gray-400 mt-1">Bands on a timeline</div>
            </button>
          </div>
          <button onClick={onOpenSettings} className="mt-6 text-xs font-bold text-gray-500 underline">AI settings</button>
        </>
      )}
    </div>
  );
};

export default HomeMobile;
