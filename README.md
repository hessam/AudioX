# AudioX: Musical DNA through History

An interactive genealogy of rock and metal that traces how bands inherit sound from one another.

## What it is

Every band sits on a 3D timeline, placed by the year it formed and its genre, and linked to the bands that shaped it. Each one carries a "musical DNA" profile of markers in layers that run from raw waveform features to harmony and historical era, and children inherit traits from their influences.

- A 3D timeline map with genre lanes, a year slider and animated influence paths (Three.js)
- Directions: find the chain of influence between two bands
- Band stories: where a band came from and which bands it led to
- My taste: pick bands you love and get matches with reasons
- A band panel with background, a genome view and an AI chat about the band
- A synth panel that blends traits such as heaviness, speed, groove and mood
- Search, guided tours, an "add band" flow, and a phone layout

## Tech

React 19, TypeScript, Vite, D3, Three.js, and OpenRouter for the AI features.

## Run locally

```bash
npm install
npm run dev
```

The map works without a key. For the AI features, open **More → AI settings** and paste an [OpenRouter](https://openrouter.ai) key. It is stored only in your browser, so set a spending limit on it.

Search covers the bands on the map. To add a larger band catalogue from Wikidata, run `node scripts/build-roster.mjs`.

## License

MIT
