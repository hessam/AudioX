import { DNA_LAYERS } from "../dnaData";

// AI calls go through OpenRouter (OpenAI-compatible chat API).
// The key is entered in the app (More -> AI settings) and kept in this browser only.
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_AI_MODEL = "google/gemini-2.5-flash-lite"; // Low cost; accepts audio input

const KEY_STORAGE = "audiox.openrouterKey";
const MODEL_STORAGE = "audiox.openrouterModel";

export interface AiSettings {
  apiKey: string;
  model: string;
}

export const getAiSettings = (): AiSettings => {
  try {
    return {
      apiKey: localStorage.getItem(KEY_STORAGE) ?? "",
      model: localStorage.getItem(MODEL_STORAGE) || DEFAULT_AI_MODEL,
    };
  } catch {
    return { apiKey: "", model: DEFAULT_AI_MODEL }; // Storage can be blocked (private mode)
  }
};

export const saveAiSettings = ({ apiKey, model }: AiSettings) => {
  try {
    localStorage.setItem(KEY_STORAGE, apiKey.trim());
    localStorage.setItem(MODEL_STORAGE, model.trim() || DEFAULT_AI_MODEL);
  } catch {
    console.warn("Could not save AI settings; browser storage is unavailable.");
  }
};

export const hasAiKey = () => getAiSettings().apiKey.length > 0;

const OFF_MESSAGE = "AI insights are off. Add an OpenRouter key in More → AI settings.";

type ChatContent = string | Array<
  { type: "text"; text: string } | { type: "input_audio"; input_audio: { data: string; format: "wav" } }
>;

// One chat request. Throws on HTTP errors so callers can show their own fallback text.
async function chat(
  content: ChatContent,
  options: { json?: boolean; system?: string; temperature?: number } = {}
): Promise<string> {
  const { apiKey, model } = getAiSettings();
  if (!apiKey) throw new Error("AI service unavailable");

  const messages: Array<{ role: string; content: ChatContent }> = [];
  if (options.system) messages.push({ role: "system", content: options.system });
  messages.push({ role: "user", content });

  const body: Record<string, unknown> = { model, messages };
  if (options.json) body.response_format = { type: "json_object" };
  if (options.temperature !== undefined) body.temperature = options.temperature;

  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "X-Title": "AudioX",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter request failed (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

// Decode a recording (webm/mp4/wav), resample to 16 kHz mono and return base64 WAV.
// Mono 16 kHz keeps the upload small and is enough for genre and texture analysis.
async function toWavBase64(base64: string): Promise<string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  const decodeCtx = new AudioContext();
  const decoded = await decodeCtx.decodeAudioData(bytes.buffer);
  await decodeCtx.close();

  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();

  const wav = encodeWav(rendered.getChannelData(0), rate);
  let out = "";
  for (let i = 0; i < wav.length; i += 0x8000) {
    out += String.fromCharCode(...wav.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataLength, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

export const getBandInsights = async (bandName: string): Promise<string> => {
  if (!hasAiKey()) return OFF_MESSAGE;

  try {
    const prompt = `
      Provide a concise but fascinating summary about the band "${bandName}".
      Include:
      1. Their origin and key genre.
      2. One "Did you know?" trivia fact that isn't widely known.
      3. Three bands that are similar in style or influence.

      Keep it under 150 words. Format with simple markdown.
    `;

    const text = await chat(prompt);
    return text || "No details found.";
  } catch (error) {
    console.error("Error fetching band insights:", error);
    return "Failed to retrieve insights. Please try again later.";
  }
};

export const getRelationshipInsights = async (sourceBand: string, targetBand: string): Promise<string> => {
  if (!hasAiKey()) return OFF_MESSAGE;

  try {
    const prompt = `
      Analyze the directional "Musical DNA" connection between the Influencer **${sourceBand}** and the Influenced **${targetBand}**.

      Explain:
      1. How specifically did ${sourceBand} influence ${targetBand}? (e.g. riffs, attitude, song structure, specific songs).
      2. What specific "gene" was passed down?
      3. Are there any famous quotes or anecdotes where ${targetBand} acknowledges this influence?

      Keep it concise (under 150 words) and engaging.
    `;

    const text = await chat(prompt);
    return text || "Connection unclear.";
  } catch (error) {
    return "Could not analyze this relationship.";
  }
};

export const chatWithMusicExpert = async (message: string, context?: string): Promise<string> => {
  if (!hasAiKey()) return OFF_MESSAGE;

  try {
    let systemInstruction = "You are a world-class music historian and rock/metal expert. You are witty, knowledgeable, and passionate about music history.";
    if (context) {
        systemInstruction += ` Context: ${context}`;
    }

    const text = await chat(message, { system: systemInstruction });
    return text || "I'm speechless!";
  } catch (error) {
    console.error("Chat error:", error);
    return "I seem to have lost my train of thought. Try again?";
  }
};

// New function for adding bands
export const analyzeBandForGraph = async (newBandName: string, existingNodes: string[]) => {
    if (!hasAiKey()) throw new Error("AI service unavailable");

    const prompt = `
    I am building a force-directed graph of Rock & Metal history.
    The user wants to add the band: "${newBandName}".

    Existing nodes in the graph: ${JSON.stringify(existingNodes)}.

    Please provide a JSON object with the following details for "${newBandName}":
    1. "group": integer (1=60s Roots, 2=70s Southern/Heartland, 3=70s Prog/Pomp, 4=70s/80s Metal, 5=80s Thrash/Modern, 6=90s+ Modern/Alt/Nu-Metal, 7=Branches/Cross-Genre, 0=Ancestors).
    2. "color": hex string (Red #ff4444 for Rock/Roots, Blue #4444ff for USA/Modern, Purple #aa00aa for Prog, Grey #666666 for Heavy Metal, Orange #ffaa00 for Southern, White #ffffff for Unique/Other).
    3. "title": string format "Origin | Decade | Genre | Short 3-word vibe".
    4. "size": integer (popularity/impact score between 20 and 40).
    5. "tier": 'core' (default).
    6. "connections": Array of up to 3 objects representing connections to THE EXISTING NODES provided above.
       Format: { "target": "Exact Name from Existing List", "direction": "from" or "to", "width": 1-5 }.
       "direction": "to" means NewBand influenced ExistingNode.
       "direction": "from" means ExistingNode influenced NewBand.
       IMPORTANT: Only connect to bands in the provided list. If none fit perfectly, pick the closest genre match.

    Return ONLY raw JSON. No markdown formatting.
    `;

    try {
        const text = await chat(prompt, { json: true });
        if (!text) throw new Error("No response from AI");
        return JSON.parse(text);
    } catch (e) {
        console.error("Error analyzing band", e);
        throw e;
    }
}

// Explore Lineage (Roots & Branches)
export const exploreLineage = async (targetBand: string, type: 'root' | 'branch', existingNodes: string[]) => {
    if (!hasAiKey()) throw new Error("AI service unavailable");

    const isRoot = type === 'root';
    const directionPrompt = isRoot
        ? `Find 3 distinct bands that are major INFLUENCES (Roots/Ancestors) on "${targetBand}".`
        : `Find 3 distinct bands that were heavily INFLUENCED BY (Branches/Descendants) "${targetBand}".`;

    const prompt = `
    I am building a music genealogy graph.
    ${directionPrompt}

    Existing nodes in graph: ${JSON.stringify(existingNodes)}.

    For EACH found band, return a JSON object in a list.

    If the band ALREADY EXISTS in the "Existing nodes" list provided above:
      - strict name matching.
      - just return the name and the connection details.

    If the band is NEW (not in existing list):
      - Provide full metadata (group, color, title, size, year).
      - "year": the year the band formed, as an integer (e.g. 1968).
      - "tier" should be "root" if type is root, or "branch" if type is branch.
      - "group": 0=Ancestors, 1=60s, 2=70s, 3=Prog, 4=Metal, 5=Thrash, 6=Modern, 7=Cross-Genre.

    Return format:
    {
      "results": [
        {
          "name": "Band Name",
          "isNew": boolean,
          "details": { ...only if isNew... group, color, title, size, year, tier },
          "connection": {
             "influenceType": "direct" | "stylistic" | "cover" | "member",
             "influenceContext": "Short description of the link",
             "width": 1-5
          }
        }
      ]
    }

    Return ONLY raw JSON.
    `;

    try {
        const text = await chat(prompt, { json: true });
        if (!text) throw new Error("No response from AI");
        return JSON.parse(text);
    } catch (e) {
        console.error("Error exploring lineage", e);
        throw e;
    }
}

// Generate Musical DNA based on provided Layers
export const sequenceBandDna = async (bandName: string) => {
    // 1. Check Cache
    const cacheKey = `dna_v4_${bandName}`;
    const cachedData = sessionStorage.getItem(cacheKey);
    if (cachedData) {
        console.log(`[Cache Hit] Using cached DNA for ${bandName}`);
        return JSON.parse(cachedData);
    }

    if (!hasAiKey()) throw new Error("AI service unavailable");

    // We condense the prompt to avoid token overflow but still give context
    const layersPrompt = DNA_LAYERS.map(l =>
      `${l.id} (${l.name}): ${l.markers.map(m => `${m.id}="${m.name}"`).join(', ')}`
    ).join('\n');

    const prompt = `
    Analyze the musical style of the band: "${bandName}".

    Using the specific DNA markers defined below, identify the top 2-4 most characteristic markers for EACH layer that define this band's sound.

    For each marker, assign a "Dominance Value" from 1 to 5:
    1 = Subtle / Occasional
    3 = Regular / Noticeable
    5 = Defining Characteristic / Dominant

    DNA Definitions:
    ${layersPrompt}

    Return a JSON object where keys are Layer IDs (e.g. "L1", "L2") and values are Arrays of Objects.
    Example format:
    {
      "L1": [{ "id": "R1", "value": 5 }, { "id": "R18", "value": 3 }]
    }

    Only return markers that apply (value >= 1).
    `;

    try {
        const text = await chat(prompt, { json: true });
        if (!text) throw new Error("No response from AI");

        const result = JSON.parse(text);

        // 2. Save to Cache
        try {
            sessionStorage.setItem(cacheKey, JSON.stringify(result));
        } catch (e) {
            console.warn("Session storage full, could not cache DNA");
        }

        return result;
    } catch (e) {
        console.error("Error sequencing DNA", e);
        throw e;
    }
}

// --- NEW: COSMIC SPLICER (FUSION) ---
export const findFusionBand = async (bandA: string, bandB: string, existingNodes: string[]) => {
    if (!hasAiKey()) throw new Error("AI service unavailable");

    const prompt = `
    I am building a music discovery graph.
    The user wants to find the "Missing Link" or a "Fusion" band that represents the intersection of:
    Band A: "${bandA}"
    Band B: "${bandB}"

    Please identify ONE REAL, HISTORICALLY VERIFIABLE BAND that perfectly bridges the style of these two artists.
    CRITICAL: The band must actually exist on major platforms (Spotify/Discogs). DO NOT invent a fictional band name.

    The band should ideally NOT be in this list: ${JSON.stringify(existingNodes)}.

    If no perfect obscure match exists, choose a well-known bridge.

    Return a JSON object:
    {
      "name": "Band Name",
      "rationale": "Why this band fits the fusion (max 20 words).",
      "details": {
         "group": integer (see standard groups),
         "color": "#ffffff",
         "title": "Origin | Decade | Genre | Short Vibe",
         "size": 30
      }
    }
    `;

    try {
        const text = await chat(prompt, { json: true });
        if (!text) throw new Error("No response");
        return JSON.parse(text);
    } catch (e) {
        console.error("Error finding fusion", e);
        throw e;
    }
}

// --- NEW: SONIC POSITIONING SYSTEM (AUDIO ANALYSIS) ---
export const analyzeAudioContent = async (base64Audio: string, mimeType: string, existingNodes: string[]) => {
    if (!hasAiKey()) throw new Error("AI service unavailable");

    // 1. Analyze Audio
    const prompt = `
    Listen to this audio clip closely.
    1. Analyze the genre, instrumentation, tempo, and specific production textures (lo-fi, reverb, distortion type).
    2. Identify 3 EXISTING bands from this list that sound most similar: ${JSON.stringify(existingNodes)}.
    3. Identify 1 REAL, VERIFIABLE, OBSCURE band (NOT in the list) that matches this sound. Do NOT invent a name.

    Return JSON with this structure:
    {
       "analysis": {
           "genre": "string",
           "mood": "string",
           "reasoning": "Describe the EXACT sonic qualities you hear in this specific clip (e.g. 'heavy fuzz bass', 'gated snare', 'falsetto vocals'). Do NOT use generic phrases like 'fast tempo'. Prove you listened to it."
       },
       "matches": [
           { "name": "Existing Band Name", "similarity": 0-100 }
       ],
       "discovery": {
           "name": "Obscure Band Name",
           "details": { "group": int, "color": "#fbbf24", "title": "Details", "size": 30 }
       }
    }
    `;

    try {
        const wavBase64 = await toWavBase64(base64Audio);
        const text = await chat(
          [
            { type: "input_audio", input_audio: { data: wavBase64, format: "wav" } },
            { type: "text", text: prompt },
          ],
          { json: true, temperature: 1.2 } // Higher temperature for varied descriptions
        );
        if (!text) throw new Error("No response");
        return JSON.parse(text);
    } catch (e) {
        console.error("Audio analysis failed", e);
        throw e;
    }
}
