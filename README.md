# AudioX: Musical DNA through History

An interactive genealogy of rock and metal that traces how bands inherit sound from one another.

## What it is

Every band is a node in a force-directed graph, linked to the bands that shaped it. Each one carries a "musical DNA" profile of markers in layers that run from raw waveform features to harmony and historical era, and children inherit traits from their influences.

- 2D and 3D force graphs with animated influence paths (D3 and Three.js)
- A band panel with background, a genome view and an AI chat about the band
- A synth panel that blends traits such as heaviness, speed, groove and mood
- Search, guided tour, and an "add band" flow

## Tech

React 19, TypeScript, Vite, D3, Three.js and Google Gemini.

## Run locally

```bash
npm install
echo "GEMINI_API_KEY=your-key" > .env.local
npm run dev
```

The Gemini key powers the AI chat. The graph works without it.

## License

MIT
