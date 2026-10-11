import React, { useState } from 'react';
import { getAiSettings, saveAiSettings, DEFAULT_AI_MODEL } from '../services/geminiService';

interface AiSettingsModalProps {
  onClose: () => void;
}

// Lets the user add or remove an OpenRouter key later. The key stays in this browser only.
const AiSettingsModal: React.FC<AiSettingsModalProps> = ({ onClose }) => {
  const initial = getAiSettings();
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [model, setModel] = useState(initial.model);
  const [showKey, setShowKey] = useState(false);

  const save = () => {
    saveAiSettings({ apiKey, model });
    onClose();
  };

  const removeKey = () => {
    saveAiSettings({ apiKey: '', model: DEFAULT_AI_MODEL });
    setApiKey('');
    setModel(DEFAULT_AI_MODEL);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="AI settings"
    >
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
        <h2 className="text-white font-bold text-lg">AI settings</h2>
        <p className="text-xs text-gray-400 mt-1 leading-relaxed">
          Powers band summaries, lineage search, the Splicer and audio analysis through{' '}
          <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">OpenRouter</a>.
          The key is stored only in this browser. Set a spending limit on the key.
        </p>

        <label htmlFor="ai-key" className="block mt-5 text-[10px] font-bold uppercase tracking-widest text-gray-400">API key</label>
        <div className="flex gap-2 mt-1">
          <input
            id="ai-key"
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={e => setApiKey(e.target.value)}
            placeholder="sk-or-..."
            autoComplete="off"
            spellCheck={false}
            className="flex-1 min-w-0 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="button"
            onClick={() => setShowKey(!showKey)}
            className="px-3 rounded-lg bg-zinc-800 border border-zinc-700 text-xs font-bold text-gray-300 hover:text-white"
          >
            {showKey ? 'Hide' : 'Show'}
          </button>
        </div>

        <label htmlFor="ai-model" className="block mt-4 text-[10px] font-bold uppercase tracking-widest text-gray-400">Model</label>
        <input
          id="ai-model"
          value={model}
          onChange={e => setModel(e.target.value)}
          placeholder={DEFAULT_AI_MODEL}
          spellCheck={false}
          className="mt-1 w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
        />
        <p className="text-[11px] text-gray-500 mt-1">
          Default is a low-cost model. Any OpenRouter model ID works. Audio analysis needs a model that accepts audio.
        </p>

        <div className="flex items-center justify-between mt-6">
          <button type="button" onClick={removeKey} className="text-xs font-bold text-red-400 hover:text-red-300">Remove key</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-xs font-bold text-gray-300 hover:text-white">Cancel</button>
            <button type="button" onClick={save} className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white">Save</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AiSettingsModal;
