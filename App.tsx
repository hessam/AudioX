
import React, { useState, useMemo, useEffect, useRef } from 'react';
import ForceGraph3D, { yearToX, laneToY, depthFor } from './components/ForceGraph3D'; // Using the new 3D component
import BandPanel from './components/BandPanel';
import SynthPanel from './components/SynthPanel';
import TourOverlay from './components/TourOverlay';
import { NODES as INITIAL_NODES, LINKS as INITIAL_LINKS, TOURS } from './constants';
import { BandNode, BandLink, SelectionType, TracedMarker, Tour } from './types';
import { analyzeBandForGraph, exploreLineage, findFusionBand, analyzeAudioContent, hasAiKey } from './services/geminiService';
import { SynthParams, DEFAULT_SYNTH_PARAMS, calculateSynthScore } from './services/synthService';
import { findInfluencePath } from './services/pathService';
import { buildStory } from './services/storyService';
import AiSettingsModal from './components/AiSettingsModal';
import TasteOverlay from './components/TasteOverlay';
import HomeMobile from './components/HomeMobile';
import { RosterBand, RosterIndex, LANE_COLORS, getRosterIndex, searchRoster, laneForGenres, rosterBandToNode, lineageNames, influencePairs, normalizeName } from './services/rosterService';

const linkEnd = (v: string | BandNode) => (typeof v === 'string' ? v : v.id);
const INFLUENCE_TYPES = ['direct', 'stylistic', 'compositional', 'member', 'cover'] as const;

// Build a graph node from an AI answer, tolerating missing or malformed fields
const nodeFromAi = (name: string, d: any): BandNode => {
  const group = Number.isInteger(d?.group) && d.group >= 0 && d.group <= 7 ? d.group : 6;
  const titleYear = parseInt(String(d?.title ?? '').split('|')[1] ?? '', 10);
  const year = [Number(d?.year), titleYear].find(y => y >= 1900 && y <= 2030) ?? 1970;
  const color = typeof d?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(d.color) ? d.color : LANE_COLORS[group];
  const size = Math.min(40, Math.max(15, Number(d?.size) || 25));
  const title = typeof d?.title === 'string' && d.title ? d.title : `? | ${Math.floor(year / 10) * 10}s | Rock`;
  return { id: name, label: name, group, color, title, size, year, tier: 'core' } as BandNode;
};

// True on phone-sized screens; the layout switches to a story-first mobile experience
const useIsMobile = () => {
  const query = '(max-width: 639px)';
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return mobile;
};

const App: React.FC = () => {
  const graphRef = useRef<any>(null); // Ref to access ForceGraph3D methods
  
  const [nodes, setNodes] = useState<BandNode[]>(INITIAL_NODES);
  const [links, setLinks] = useState<BandLink[]>(INITIAL_LINKS);
  
  const [selection, setSelection] = useState<SelectionType>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchTargetId, setSearchTargetId] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [tracedMarker, setTracedMarker] = useState<TracedMarker | null>(null);
  
  // Highlight State for Discovery
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<Set<string>>(new Set());

  // Tour State
  const [activeTour, setActiveTour] = useState<Tour | null>(null);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [isTourPlaying, setIsTourPlaying] = useState(false);
  const [showToursMenu, setShowToursMenu] = useState(false);

  // Add Band State
  const [showAddModal, setShowAddModal] = useState(false);
  const [newBandName, setNewBandName] = useState('');
  const [isAddingBand, setIsAddingBand] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Synth State
  const [synthParams, setSynthParams] = useState<SynthParams>(DEFAULT_SYNTH_PARAMS);
  const [isSynthOpen, setIsSynthOpen] = useState(false);

  // --- NEW: SPLICER STATE ---
  const [isSplicerActive, setIsSplicerActive] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);
  const [isTasteOpen, setIsTasteOpen] = useState(false);
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState<'home' | 'map'>('home');
  const showMap = !isMobile || mobileView === 'map'; // On phones the WebGL map only loads when opened
  const [roster, setRoster] = useState<RosterIndex | null>(null);
  const [rosterHits, setRosterHits] = useState<RosterBand[]>([]);
  const [timelineYear, setTimelineYear] = useState<number | null>(null);
  const [isDirectionsActive, setIsDirectionsActive] = useState(false);
  const [routeFrom, setRouteFrom] = useState<BandNode | null>(null);
  const [routeTo, setRouteTo] = useState<BandNode | null>(null);
  const route = useMemo(
    () => (routeFrom && routeTo ? findInfluencePath(nodes, links, routeFrom.id, routeTo.id) : null),
    [routeFrom, routeTo, nodes, links]
  );
  const [spliceSource, setSpliceSource] = useState<BandNode | null>(null);
  const [spliceTarget, setSpliceTarget] = useState<BandNode | null>(null);
  const [isSplicing, setIsSplicing] = useState(false);

  // --- NEW: AUDIO SPS STATE ---
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTimeLeft, setRecordingTimeLeft] = useState(8); // Start at 8 seconds
  const [isAnalyzingAudio, setIsAnalyzingAudio] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- GLOBAL RESET ---
  const handleReset = () => {
      setSelection(null);
      setSearchTerm('');
      setSearchTargetId(null);
      setTracedMarker(null);
      setSynthParams(DEFAULT_SYNTH_PARAMS);
      setIsSynthOpen(false);
      setActiveTour(null);
      setHighlightedNodeIds(new Set());
      setSpliceSource(null);
      setSpliceTarget(null);
      setIsSplicerActive(false);
      
      // Reset Camera to initial position
      if (graphRef.current) {
          graphRef.current.cameraPosition(
              { x: 0, y: 0, z: 400 }, // Eye
              { x: 0, y: 0, z: 0 },   // LookAt
              1500                    // Transition Duration
          );
      }
  };

  // --- TOUR LOGIC ---
  useEffect(() => {
      let timer: ReturnType<typeof setTimeout>;
      
      if (activeTour && isTourPlaying) {
          const currentStep = activeTour.steps[tourStepIndex];
          const duration = currentStep.duration || 5000;
          
          timer = setTimeout(() => {
              if (tourStepIndex < activeTour.steps.length - 1) {
                  setTourStepIndex(prev => prev + 1);
              } else {
                  setIsTourPlaying(false); // End of tour
              }
          }, duration);
      }

      return () => clearTimeout(timer);
  }, [activeTour, isTourPlaying, tourStepIndex]);

  const startTour = (tour: Tour) => {
      handleReset(); // Clear clutter before tour
      setActiveTour(tour);
      setTourStepIndex(0);
      setIsTourPlaying(true);
      setShowToursMenu(false);
  };

  const endTour = () => {
      setActiveTour(null);
      setIsTourPlaying(false);
      handleReset();
  };

  const handleNextStep = () => {
      if (activeTour && tourStepIndex < activeTour.steps.length - 1) {
          setTourStepIndex(prev => prev + 1);
      }
  };

  const handlePrevStep = () => {
      if (activeTour && tourStepIndex > 0) {
          setTourStepIndex(prev => prev - 1);
      }
  };


  // Calculate Synth Matches
  const synthResults = useMemo(() => {
      const isSynthActive = Object.values(synthParams).some((v: number) => v > 0);
      if (!isSynthActive) return null;

      const results = new Map<string, number>(); // NodeId -> Score (0-1)
      nodes.forEach(node => {
          const score = calculateSynthScore(node, synthParams);
          if (score > 0.4) { // Threshold for matching
              results.set(node.id, score);
          }
      });
      return results;
  }, [nodes, synthParams]);

  const resetRoute = () => {
    setRouteFrom(null);
    setRouteTo(null);
    setHighlightedNodeIds(new Set());
  };

  const exitDirections = () => {
    resetRoute();
    setIsDirectionsActive(false);
  };

  const pickRouteBand = (node: BandNode) => {
    if (!routeFrom || routeTo) {
      setRouteFrom(node);
      setRouteTo(null);
      setHighlightedNodeIds(new Set([node.id]));
    } else if (node.id !== routeFrom.id) {
      setRouteTo(node);
      const path = findInfluencePath(nodes, links, routeFrom.id, node.id);
      setHighlightedNodeIds(new Set(path ? path.map(b => b.id) : []));
    }
  };

  const handleNodeClick = (node: BandNode) => {
    if (activeTour) return; // Disable clicks during tour

    // DIRECTIONS LOGIC: first pick is the start, second pick the destination
    if (isDirectionsActive) {
        pickRouteBand(node);
        return;
    }

    // SPLICER LOGIC
    if (isSplicerActive) {
        if (!spliceSource) {
            setSpliceSource(node);
        } else if (!spliceTarget && node.id !== spliceSource.id) {
            setSpliceTarget(node);
            executeSplice(spliceSource, node);
        }
        return;
    }

    setSelection({ type: 'node', data: node });
    setSearchTargetId(null);
    // Show the band with its ancestors and descendants, not a close-up of one sphere
    const related = new Set<string>();
    links.forEach(l => {
        const s = linkEnd(l.source);
        const t = linkEnd(l.target);
        if (s === node.id) related.add(t);
        if (t === node.id) related.add(s);
    });
    frameNodes([node, ...nodes.filter(n => related.has(n.id))]);
  };

  const handleLinkClick = (link: BandLink, sourceLabel: string, targetLabel: string) => {
    if (activeTour) return;
    setSelection({ type: 'link', data: link, sourceLabel, targetLabel });
    setSearchTargetId(null);
  };

  const handleClosePanel = () => {
    if (!activeTour) {
        setSelection(null);
    }
  };

  const handleTraceMarker = (marker: TracedMarker | null) => {
      setTracedMarker(marker);
      // Disable Synth if tracing starts to avoid confusion
      if (marker) setIsSynthOpen(false);
  };

  // Update a node (e.g., adding DNA profile)
  const handleUpdateNode = (updatedNode: BandNode) => {
      // 1. Update the main Nodes state
      setNodes(prevNodes => prevNodes.map(n => n.id === updatedNode.id ? updatedNode : n));

      // 2. Update the Selection state if the updated node is currently selected or part of a selected link
      setSelection(prevSelection => {
          if (!prevSelection) return null;

          // Case A: A Node is selected
          if (prevSelection.type === 'node' && prevSelection.data.id === updatedNode.id) {
              return { ...prevSelection, data: updatedNode };
          }

          // Case B: A Link is selected
          if (prevSelection.type === 'link') {
              const source = prevSelection.data.source as BandNode;
              const target = prevSelection.data.target as BandNode;
              
              if (source.id === updatedNode.id || target.id === updatedNode.id) {
                  return {
                      ...prevSelection,
                      data: {
                          ...prevSelection.data,
                          source: source.id === updatedNode.id ? updatedNode : source,
                          target: target.id === updatedNode.id ? updatedNode : target
                      }
                  };
              }
          }
          return prevSelection;
      });
  };

  // Bring a set of bands into view, leaving room for the band panel on the right
  const frameNodes = (list: BandNode[]) => {
      if (!list.length || !graphRef.current) return;
      const xs = list.map(n => yearToX(n.year ?? 1970));
      const ys = list.map(n => laneToY(n.group));
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const spanX = Math.max(...xs) - Math.min(...xs) + 400;
      const spanY = Math.max(...ys) - Math.min(...ys) + 400;
      const aspect = window.innerWidth / window.innerHeight;
      const tan = Math.tan(((graphRef.current.cameraFov?.() ?? 50) / 2) * Math.PI / 180);
      const dist = Math.max(500, spanY / (2 * tan), spanX / (2 * tan * aspect));
      const visibleWidth = 2 * tan * dist * aspect;
      const shift = window.innerWidth >= 640 ? (480 / window.innerWidth) * visibleWidth / 2 : 0;
      graphRef.current.cameraPosition({ x: cx + shift, y: cy, z: dist }, { x: cx + shift, y: cy, z: 0 }, 1200);
  };

  // Find Ancestors / Find Descendants. Known links come first and need no AI key;
  // the AI adds more bands when a key is set. Always returns a message for the panel.
  const handleExploreLineage = async (nodeId: string, type: 'root' | 'branch'): Promise<{ message: string }> => {
      const parent = nodes.find(n => n.id === nodeId);
      if (!parent) return { message: 'This band is no longer on the map.' };
      const parentKey = normalizeName(parent.label);
      const noun = type === 'root' ? 'ancestor' : 'descendant';

      const known = lineageNames(parent.label, influencePairs(nodes, links, roster))[type === 'root' ? 'influencedBy' : 'influenced'];
      const candidates: { name: string; details?: any; connection?: any }[] = known.map(name => ({ name }));

      let note = '';
      if (hasAiKey()) {
          try {
              const data = await exploreLineage(nodeId, type, nodes.map(n => n.id));
              (Array.isArray(data?.results) ? data.results : []).forEach((r: any) => {
                  if (typeof r?.name === 'string' && r.name.trim()) {
                      candidates.push({ name: r.name.trim(), details: r.details, connection: r.connection });
                  }
              });
          } catch (e) {
              console.error('Lineage exploration failed', e);
              note = "The AI couldn't be reached, so this shows known links only.";
          }
      } else {
          note = 'Add an OpenRouter key in More → AI settings to discover more bands.';
      }

      const byKey = new Map(nodes.map(n => [normalizeName(n.label), n]));
      const seen = new Set<string>([parentKey]);
      const newNodes: BandNode[] = [];
      const newLinks: BandLink[] = [];
      const found: BandNode[] = [];

      for (const c of candidates) {
          const key = normalizeName(c.name);
          if (seen.has(key)) continue;
          seen.add(key);
          if (found.length >= 8) break;

          let node = byKey.get(key);
          if (!node) {
              const catalogueBand = roster?.byKey.get(key);
              if (catalogueBand) node = rosterBandToNode(catalogueBand, laneForGenres(catalogueBand.genres));
              else if (c.details) node = nodeFromAi(c.name, c.details);
          }
          if (!node) continue; // Nothing to place it with: skip rather than add a broken node

          if (!byKey.has(key)) {
              newNodes.push(node);
              byKey.set(key, node);
          }
          found.push(node);

          // Ancestors point at the band, descendants point away from it
          const source = type === 'root' ? node.id : parent.id;
          const target = type === 'root' ? parent.id : node.id;
          const exists = [...links, ...newLinks].some(l => linkEnd(l.source) === source && linkEnd(l.target) === target);
          if (!exists) {
              const kind = INFLUENCE_TYPES.find(t => t === c.connection?.influenceType) ?? 'stylistic';
              newLinks.push({
                  source,
                  target,
                  width: Math.min(5, Math.max(1, Number(c.connection?.width) || 2)),
                  influenceType: kind,
                  influenceContext: typeof c.connection?.influenceContext === 'string' && c.connection.influenceContext
                      ? c.connection.influenceContext
                      : 'Known link',
              });
          }
      }

      if (newNodes.length) setNodes(prev => [...prev, ...newNodes]);
      if (newLinks.length) setLinks(prev => [...prev, ...newLinks]);
      setHighlightedNodeIds(new Set(found.map(n => n.id)));
      frameNodes([parent, ...found]);

      if (!found.length) return { message: `No ${noun}s found yet. ${note}`.trim() };
      const names = found.map(n => n.label).join(', ');
      return { message: `${found.length} ${noun}${found.length === 1 ? '' : 's'}: ${names}. ${note}`.trim() };
  };

  // Filter nodes for search autocomplete
  useEffect(() => {
    if (!roster && (searchTerm || selection?.type === 'node' || isTasteOpen)) {
      getRosterIndex().then(setRoster).catch(err => console.error('Catalogue failed to load', err));
    }
  }, [roster, searchTerm, selection, isTasteOpen]);

  // Catalogue matches that are not on the map yet (picked from the search list)
  useEffect(() => {
    if (!roster || searchTerm.trim().length < 2) {
      setRosterHits([]);
      return;
    }
    const onMap = new Set(nodes.map(n => normalizeName(n.label)));
    setRosterHits(searchRoster(roster.bands, searchTerm, 8).filter(b => !onMap.has(normalizeName(b.name))).slice(0, 6));
  }, [roster, searchTerm, nodes]);

  // Adds a catalogue band to the map with its influence links to bands already there
  const addRosterBand = (band: RosterBand) => {
    const node = rosterBandToNode(band, laneForGenres(band.genres));
    const newLinks: BandLink[] = [];
    roster?.influences.forEach(e => {
      if (e.from !== band.id && e.to !== band.id) return;
      const otherName = roster.idToName.get(e.from === band.id ? e.to : e.from);
      const other = nodes.find(n => normalizeName(n.label) === normalizeName(otherName ?? ''));
      if (!other) return;
      const context = { width: 2, influenceType: 'stylistic' as const, influenceContext: 'Listed as an influence on Wikidata' };
      newLinks.push(e.from === band.id
        ? { source: node.id, target: other.id, ...context }
        : { source: other.id, target: node.id, ...context });
    });
    setNodes(prev => [...prev, node]);
    if (newLinks.length) setLinks(prev => [...prev, ...newLinks]);
    setSearchTargetId(node.id);
    if (!graphRef.current) setSelection({ type: 'node', data: node }); // No map mounted (phone home): open the story directly
  };

  const openMapBand = (id: string) => {
    const band = nodes.find(n => n.id === id);
    if (!band) return;
    setSearchTerm('');
    handleNodeClick(band);
  };

  // Phone: leave the story and see the band with its relations on the map
  const showOnMap = () => {
    if (selection?.type !== 'node') return;
    const band = selection.data;
    const related = new Set<string>([band.id]);
    links.forEach(l => {
      if (linkEnd(l.source) === band.id) related.add(linkEnd(l.target));
      if (linkEnd(l.target) === band.id) related.add(linkEnd(l.source));
    });
    setHighlightedNodeIds(related);
    setSelection(null);
    setMobileView('map');
    // The map mounts first; frame it once it exists
    window.setTimeout(() => frameNodes(nodes.filter(n => related.has(n.id))), 800);
  };

  // Open a band by name: select it if it is on the map, otherwise add it from the catalogue
  const openBandByName = (name: string) => {
    const key = normalizeName(name);
    const onMap = nodes.find(n => normalizeName(n.label) === key);
    if (onMap) {
      handleNodeClick(onMap);
      return;
    }
    const band = roster?.byKey.get(key);
    if (band) addRosterBand(band);
  };

  const story = useMemo(() => {
    if (selection?.type !== 'node') return undefined;
    return { ...buildStory(selection.data, nodes, links), onOpen: openBandByName };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, links, nodes]);

  const lineage = useMemo(() => {
    if (selection?.type !== 'node') return undefined;
    const names = lineageNames(selection.data.label, influencePairs(nodes, links, roster));
    // The story already covers bands on the map; keep only the catalogue-only names here
    const inStory = new Set([...(story?.cameFrom ?? []), ...(story?.ledTo ?? [])].map(i => normalizeName(i.name)));
    names.influencedBy = names.influencedBy.filter(n => !inStory.has(normalizeName(n)));
    names.influenced = names.influenced.filter(n => !inStory.has(normalizeName(n)));
    return { ...names, onOpen: openBandByName };
    // openBandByName reads the latest map and catalogue, which the deps below cover
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, links, nodes, roster, story]);

  const filteredNodes = searchTerm 
    ? nodes.filter(n => n.label.toLowerCase().includes(searchTerm.toLowerCase()))
    : [];

  const executeSearch = (id: string) => {
      setSearchTerm('');
      if (isDirectionsActive) {
          const band = nodes.find(n => n.id === id);
          if (band) pickRouteBand(band);
          return;
      }
      setSearchTargetId(id);
  };

  // --- NEW: SPLICER EXECUTION ---
  const executeSplice = async (nodeA: BandNode, nodeB: BandNode) => {
      setIsSplicing(true);
      try {
          const existingIds = nodes.map(n => n.id);
          const data = await findFusionBand(nodeA.label, nodeB.label, existingIds);
          
          if (!data) throw new Error("No fusion data");
          
          const newNodeId = data.name;
          
          // Add Middle Node
          const newNode: BandNode = {
              id: newNodeId,
              label: newNodeId,
              group: data.details.group,
              color: '#ffffff', // White for fusion
              title: data.details.title,
              size: data.details.size + 5,
              tier: 'core',
              // Position exactly between
              x: ((nodeA.x || 0) + (nodeB.x || 0)) / 2,
              y: ((nodeA.y || 0) + (nodeB.y || 0)) / 2,
              z: ((nodeA.z || 0) + (nodeB.z || 0)) / 2
          };

          const newLinks = [
              { source: nodeA.id, target: newNodeId, width: 2, influenceType: 'stylistic', influenceContext: 'Parent A of Fusion' },
              { source: nodeB.id, target: newNodeId, width: 2, influenceType: 'stylistic', influenceContext: 'Parent B of Fusion' }
          ];

          setNodes(prev => [...prev, newNode]);
          setLinks(prev => [...prev, ...newLinks] as BandLink[]);
          setHighlightedNodeIds(new Set([newNodeId]));
          
          setSelection({ type: 'node', data: newNode });

      } catch (e) {
          console.error("Splice failed", e);
      } finally {
          setIsSplicing(false);
          setSpliceSource(null);
          setSpliceTarget(null);
          setIsSplicerActive(false);
      }
  };

  // --- NEW: AUDIO SPS LOGIC ---
  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
        setIsRecording(false);
        setRecordingTimeLeft(8); // Reset timer
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    }
  };

  const toggleRecording = async () => {
    if (isRecording) {
        stopRecording();
    } else {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mediaRecorder = new MediaRecorder(stream);
            mediaRecorderRef.current = mediaRecorder;
            audioChunksRef.current = [];

            mediaRecorder.ondataavailable = (event) => {
                audioChunksRef.current.push(event.data);
            };

            mediaRecorder.onstop = async () => {
                const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
                handleAudioAnalysis(audioBlob);
                stream.getTracks().forEach(track => track.stop());
            };

            mediaRecorder.start();
            setIsRecording(true);
            setRecordingTimeLeft(8);

            // Start Countdown
            recordingTimerRef.current = setInterval(() => {
                setRecordingTimeLeft((prev) => {
                    if (prev <= 1) {
                        stopRecording(); // Auto-stop
                        return 0;
                    }
                    return prev - 1;
                });
            }, 1000);

        } catch (err) {
            console.error("Error accessing microphone", err);
            alert("Could not access microphone. Please enable permissions.");
        }
    }
  };

  const handleAudioAnalysis = async (blob: Blob) => {
      setIsAnalyzingAudio(true);
      try {
          const reader = new FileReader();
          reader.readAsDataURL(blob);
          reader.onloadend = async () => {
             const base64data = reader.result as string;
             const base64Audio = base64data.split(',')[1];
             const mimeType = base64data.split(',')[0].split(':')[1].split(';')[0];
             
             const existingIds = nodes.map(n => n.id);
             const result = await analyzeAudioContent(base64Audio, mimeType, existingIds);
             
             // 1. Plot the "Discovery"
             const disc = result.discovery;
             const discNode: BandNode = {
                 id: disc.name,
                 label: disc.name,
                 group: disc.details.group,
                 color: '#fbbf24', // Gold
                 title: disc.details.title,
                 size: 40,
                 tier: 'core',
                 // Add the Analysis Report
                 audioAnalysis: result.analysis, 
                 // Random pos near center for dramatic entry
                 x: (Math.random() - 0.5) * 100,
                 y: (Math.random() - 0.5) * 100,
                 z: 100 
             };

             const newLinks: BandLink[] = [];
             
             // 2. Connect to matches
             result.matches.forEach((m: any) => {
                 if (nodes.some(n => n.id === m.name)) {
                    newLinks.push({
                        source: disc.name,
                        target: m.name,
                        width: 3,
                        influenceType: 'stylistic',
                        influenceContext: `Sonic Match (${m.similarity}%)`
                    });
                 }
             });

             setNodes(prev => [...prev, discNode]);
             setLinks(prev => [...prev, ...newLinks]);
             setHighlightedNodeIds(new Set([disc.name]));
             
             // Fly to it
             if (graphRef.current) {
                 graphRef.current.cameraPosition(
                     { x: discNode.x, y: discNode.y + 20, z: discNode.z + 100 },
                     { x: discNode.x, y: discNode.y, z: discNode.z },
                     2000
                 );
             }
             
             setTimeout(() => {
                 setSelection({ type: 'node', data: discNode });
             }, 2000);
          };
      } catch (e) {
          console.error("Audio analysis failed", e);
      } finally {
          setIsAnalyzingAudio(false);
      }
  };


  const handleAddBand = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newBandName.trim()) return;

      const name = newBandName.trim();
      // Check if exists
      if (nodes.some(n => n.label.toLowerCase() === name.toLowerCase())) {
          setAddError("Band already exists in the graph!");
          return;
      }

      setIsAddingBand(true);
      setAddError(null);

      try {
          const existingNames = nodes.map(n => n.id);
          const data = await analyzeBandForGraph(name, existingNames);

          const newNode: BandNode = {
              id: name,
              label: name,
              group: data.group,
              color: data.color,
              title: data.title,
              size: data.size,
              // Initial position: center based on group
              x: 0, 
              y: 0 
          };

          const newLinks: BandLink[] = [];
          if (data.connections && Array.isArray(data.connections)) {
              data.connections.forEach((conn: any) => {
                  if (conn.direction === 'from') {
                      newLinks.push({ source: conn.target, target: name, width: conn.width });
                  } else {
                      newLinks.push({ source: name, target: conn.target, width: conn.width });
                  }
              });
          }

          setNodes(prev => [...prev, newNode]);
          setLinks(prev => [...prev, ...newLinks]);
          
          setShowAddModal(false);
          setNewBandName('');
          
          setTimeout(() => {
              setSearchTargetId(name);
              setSelection({ type: 'node', data: newNode });
          }, 500);

      } catch (err) {
          setAddError("Failed to analyze band. Please try again.");
          console.error(err);
      } finally {
          setIsAddingBand(false);
      }
  };

  // More: advanced tools (Splicer, Synth Engine, My taste, AI settings); also holds the phone-only tools
  const moreMenu = (
            <div className="relative">
                {isMoreOpen && <div className="fixed inset-0 z-30" onClick={() => setIsMoreOpen(false)} />}
                <button
                    onClick={() => setIsMoreOpen(!isMoreOpen)}
                    className="relative z-40 p-2 rounded-lg shadow-lg transition-all flex items-center gap-2 border bg-zinc-800/80 text-gray-300 border-zinc-600 hover:bg-zinc-700"
                    title="More tools"
                    aria-expanded={isMoreOpen}
                >
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
                    <span className="text-[10px] md:text-xs font-bold uppercase">More</span>
                    {(isSplicerActive || isSynthOpen || isDirectionsActive) && <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />}
                </button>
                {isMoreOpen && (
                    <div className="absolute right-0 top-full mt-2 w-64 z-40 bg-zinc-900/95 backdrop-blur-xl border border-zinc-700 rounded-xl shadow-2xl p-1.5">
                    {/* Phone only: the tools that are hidden from the top bar */}
                    <div className="sm:hidden mb-1 pb-1 border-b border-zinc-800">
                        <button onClick={() => { handleReset(); setIsMoreOpen(false); }} className="w-full text-left p-3 rounded-lg hover:bg-zinc-800"><div className="text-sm font-bold text-white">Reset view</div></button>
                        <button onClick={() => { setShowAddModal(true); setIsMoreOpen(false); }} className="w-full text-left p-3 rounded-lg hover:bg-zinc-800"><div className="text-sm font-bold text-white">Add a band</div></button>
                        <button onClick={() => { toggleRecording(); setIsMoreOpen(false); }} className="w-full text-left p-3 rounded-lg hover:bg-zinc-800"><div className="text-sm font-bold text-white">{isRecording ? 'Stop listening' : 'Listen to identify a song'}</div></button>
                        {TOURS.map(tour => (
                            <button key={tour.id} onClick={() => { startTour(tour); setIsMoreOpen(false); }} className="w-full text-left p-3 rounded-lg hover:bg-zinc-800">
                                <div className="text-sm font-bold text-white">Tour: {tour.title}</div>
                            </button>
                        ))}
                        <button onClick={() => { setShowHelp(true); setIsMoreOpen(false); }} className="w-full text-left p-3 rounded-lg hover:bg-zinc-800"><div className="text-sm font-bold text-white">Help</div></button>
                    </div>
                        <button
                            onClick={() => { setIsTasteOpen(true); setIsMoreOpen(false); }}
                            className="w-full text-left p-3 rounded-lg hover:bg-zinc-800 transition-colors"
                        >
                            <div className="text-sm font-bold text-white">My taste</div>
                            <div className="text-[11px] text-gray-400">Bands you love, and what they share with others</div>
                        </button>
                        <button
                            onClick={() => { setIsAiSettingsOpen(true); setIsMoreOpen(false); }}
                            className="w-full text-left p-3 rounded-lg hover:bg-zinc-800 transition-colors"
                        >
                            <div className="text-sm font-bold text-white">AI settings</div>
                            <div className="text-[11px] text-gray-400">{hasAiKey() ? 'OpenRouter key set' : 'Add an OpenRouter key to turn on AI'}</div>
                        </button>
                        <button
                            onClick={() => { setIsSplicerActive(false); setIsDirectionsActive(true); setIsMoreOpen(false); }}
                            className="w-full text-left p-3 rounded-lg hover:bg-zinc-800 transition-colors"
                        >
                            <div className="text-sm font-bold text-white">Directions</div>
                            <div className="text-[11px] text-gray-400">Find the influence route between two bands</div>
                        </button>
                        <button
                            onClick={() => { exitDirections(); setIsSplicerActive(!isSplicerActive); setIsMoreOpen(false); }}
                            className="w-full text-left p-3 rounded-lg hover:bg-zinc-800 transition-colors"
                        >
                            <div className="text-sm font-bold text-white">{isSplicerActive ? 'Close Cosmic Splicer' : 'Cosmic Splicer'}</div>
                            <div className="text-[11px] text-gray-400">Fuse two bands into a new one</div>
                        </button>
                        <button
                            onClick={() => { setIsSynthOpen(true); setIsMoreOpen(false); }}
                            className="w-full text-left p-3 rounded-lg hover:bg-zinc-800 transition-colors"
                        >
                            <div className="text-sm font-bold text-white">Synth Engine</div>
                            <div className="text-[11px] text-gray-400">Filter bands by sound</div>
                        </button>
                    </div>
                )}
            </div>
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#050505] font-sans selection:bg-indigo-500 selection:text-white">
      
      {/* Responsive Controls Area */}
      <div className={`absolute top-16 sm:top-4 right-4 left-4 sm:left-auto ${isMobile && mobileView === 'home' ? 'hidden' : ''} ${selection ? 'sm:right-[496px] sm:flex-col sm:items-end' : 'sm:flex-row sm:items-start'} z-40 flex flex-col gap-3 pointer-events-none transition-[right] duration-300`}>
        
        {/* Row 1: Reset, Status & Tours */}
        <div className={`max-sm:hidden flex flex-wrap sm:flex-nowrap gap-2 justify-end w-full sm:w-auto sm:shrink-0 pointer-events-auto order-2 ${selection ? 'sm:order-2' : 'sm:order-1'}`}>
            
            {/* RESET BUTTON */}
            <button 
                onClick={handleReset}
                className="bg-zinc-800/80 hover:bg-zinc-700 text-gray-400 hover:text-white border border-zinc-600 p-2 rounded-lg shadow-lg transition-all flex items-center gap-2"
                title="Reset View"
            >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                <span className="text-[10px] md:text-xs font-bold uppercase">Reset</span>
            </button>
            
            {/* SONIC POSITIONING SYSTEM BUTTON */}
            <button 
                onClick={toggleRecording}
                disabled={isAnalyzingAudio}
                className={`p-2 rounded-lg shadow-lg transition-all flex items-center gap-2 border ${isRecording ? 'bg-red-600 text-white border-red-500 animate-pulse' : (isAnalyzingAudio ? 'bg-zinc-800 text-gray-400' : 'bg-zinc-800/80 text-emerald-400 border-emerald-900/50 hover:bg-zinc-700')}`}
                title="Sonic Positioning System (Mic)"
            >
                 {isAnalyzingAudio ? (
                     <div className="w-5 h-5 border-2 border-gray-500 border-t-white rounded-full animate-spin"></div>
                 ) : (
                     <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" /></svg>
                 )}
                <span className="text-[10px] md:text-xs font-bold uppercase">
                    {isRecording 
                        ? `Recording... ${recordingTimeLeft}s` 
                        : (isAnalyzingAudio ? 'Analyzing...' : 'Listen')
                    }
                </span>
            </button>

            {tracedMarker && (
                <div className="bg-zinc-900/90 border border-emerald-500/50 rounded-lg p-2 shadow-lg flex items-center gap-2 animate-fadeIn flex-shrink-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span className="text-white font-bold text-xs">{tracedMarker.name}</span>
                    <button onClick={() => setTracedMarker(null)} className="ml-1 text-gray-400 hover:text-white px-1">✕</button>
                </div>
            )}
            
            {highlightedNodeIds.size > 0 && !isDirectionsActive && (
                <div className="bg-amber-900/90 border border-amber-500/50 rounded-lg p-2 shadow-lg flex items-center gap-2 animate-fadeIn flex-shrink-0">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                    <span className="text-amber-100 font-bold text-xs">{highlightedNodeIds.size} Discovered</span>
                    <button onClick={() => setHighlightedNodeIds(new Set())} className="ml-1 text-amber-400 hover:text-white px-1">✕</button>
                </div>
            )}

            <div className="relative flex-shrink-0">
                <button 
                    onClick={() => setShowToursMenu(!showToursMenu)}
                    className="bg-zinc-800 hover:bg-zinc-700 text-yellow-500 border border-yellow-500/30 p-2 rounded-lg shadow-lg transition-all flex items-center gap-2"
                    title="Guided Tours"
                >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    <span className="text-[10px] md:text-sm font-bold uppercase">Time Travel</span>
                </button>

                {showToursMenu && (
                     <div className="absolute right-0 mt-2 w-64 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl p-2 z-50">
                        <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest px-2 py-2 mb-2 border-b border-zinc-800">Select an Era</h3>
                        {TOURS.map(tour => (
                            <button 
                                key={tour.id}
                                onClick={() => startTour(tour)}
                                className="w-full text-left px-3 py-3 rounded-lg hover:bg-indigo-900/30 hover:border-indigo-500/30 border border-transparent transition-all group"
                            >
                                <div className="font-bold text-white group-hover:text-indigo-400">{tour.title}</div>
                                <div className="text-xs text-gray-400 mt-1 line-clamp-2">{tour.description}</div>
                            </button>
                        ))}
                     </div>
                )}
            </div>
            {moreMenu}
        </div>

        {/* Row 2: Actions & Search */}
        <div className={`flex gap-2 w-full sm:w-auto pointer-events-auto order-1 ${selection ? 'sm:order-1' : 'sm:order-2'}`}>
            {/* Phone: back to the start screen */}
            <button
                onClick={() => { setSelection(null); setHighlightedNodeIds(new Set()); setMobileView('home'); }}
                className="sm:hidden shrink-0 flex items-center gap-1 bg-zinc-800 text-gray-200 border border-zinc-700 rounded-lg px-3 text-xs font-bold"
                aria-label="Back to start"
            >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
                Home
            </button>

            {/* Search Bar */}
            <div className="relative group flex-grow sm:flex-grow-0 sm:w-64 md:w-80">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <svg className="h-5 w-5 text-gray-400 group-focus-within:text-indigo-400 transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                </div>
                <input 
                    type="text" 
                    className="block w-full pl-10 pr-3 py-2 border border-zinc-700 rounded-lg leading-5 bg-zinc-900/90 text-gray-300 placeholder-gray-500 focus:outline-none focus:bg-zinc-800 focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm transition-all shadow-lg backdrop-blur-sm"
                    placeholder="Find a band..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    disabled={!!activeTour}
                />
                {searchTerm && (filteredNodes.length > 0 || rosterHits.length > 0) && (
                    <ul className="absolute mt-1 w-full bg-zinc-800 border border-zinc-700 rounded-md shadow-2xl max-h-60 overflow-auto py-1 text-base ring-1 ring-black ring-opacity-5 focus:outline-none sm:text-sm z-50">
                        {filteredNodes.map(node => (
                            <li 
                                key={node.id}
                                className="cursor-pointer select-none relative py-2 pl-3 pr-9 hover:bg-zinc-700 text-white group"
                                onClick={() => executeSearch(node.id)}
                            >
                                <span className="block truncate font-medium">{node.label}</span>
                                <span className="block text-xs text-gray-400">{node.title.split('|')[1]}</span>
                            </li>
                        ))}
                        {rosterHits.length > 0 && <li className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-gray-500 border-t border-zinc-700 mt-1">Add from catalogue</li>}
                        {rosterHits.map(band => (
                            <li
                                key={band.id}
                                className="cursor-pointer select-none relative py-2 pl-3 pr-9 hover:bg-zinc-700 text-white group"
                                onClick={() => { addRosterBand(band); setSearchTerm(''); }}
                            >
                                <span className="block truncate font-medium">{band.name}</span>
                                <span className="block text-xs text-gray-400">{band.year || ''} {band.genres[0] ?? ''} · add to map</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            
            {/* Add Band */}
            <button 
                onClick={() => setShowAddModal(true)}
                disabled={!!activeTour}
                className="max-sm:hidden bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white p-2 rounded-lg border border-indigo-500 shadow-lg transition-all flex items-center justify-center flex-shrink-0"
                title="Add a new band"
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clipRule="evenodd" />
                </svg>
                <span className="hidden md:inline text-sm font-bold pl-1">Add Band</span>
            </button>

            {/* Help */}
            <button 
                onClick={() => setShowHelp(true)}
                className="max-sm:hidden bg-zinc-800 hover:bg-zinc-700 text-gray-300 rounded-lg p-2 border border-zinc-700 transition-colors shadow-lg flex-shrink-0"
                title="Help"
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
            </button>
            <div className="sm:hidden">{moreMenu}</div>
        </div>
      </div>

      {isMobile && mobileView === 'home' && (
          <HomeMobile
              nodes={nodes}
              searchTerm={searchTerm}
              onSearchChange={setSearchTerm}
              mapMatches={filteredNodes}
              catalogueMatches={rosterHits}
              onOpenBand={openMapBand}
              onAddFromCatalogue={(band) => { addRosterBand(band); setSearchTerm(''); }}
              onOpenTaste={() => setIsTasteOpen(true)}
              onOpenMap={() => setMobileView('map')}
              onOpenSettings={() => setIsAiSettingsOpen(true)}
          />
      )}
      {isAiSettingsOpen && <AiSettingsModal onClose={() => setIsAiSettingsOpen(false)} />}
      {isTasteOpen && (
          <TasteOverlay
              nodes={nodes}
              links={links}
              roster={roster}
              onOpenBand={(name) => { setIsTasteOpen(false); openBandByName(name); }}
              onClose={() => setIsTasteOpen(false)}
          />
      )}

      {/* DIRECTIONS OVERLAY: click two bands to see the influence route between them */}
      {isDirectionsActive && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 bg-zinc-900/90 border border-emerald-500/50 px-5 py-3 rounded-2xl shadow-2xl backdrop-blur-md animate-fadeIn text-center max-w-[min(640px,calc(100%-2rem))]">
              {!routeFrom && <div className="text-sm font-bold text-white">Pick a starting band: click it or search</div>}
              {routeFrom && !routeTo && <div className="text-sm font-bold text-white">From <span className="text-emerald-300">{routeFrom.label}</span>: now pick a destination</div>}
              {routeFrom && routeTo && route && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
                      {route.map((band, i) => (
                          <React.Fragment key={band.id}>
                              {i > 0 && <span className="text-emerald-400">→</span>}
                              <span className="text-white font-bold">{band.label}</span>
                          </React.Fragment>
                      ))}
                  </div>
              )}
              {routeFrom && routeTo && !route && (
                  <div className="text-sm text-gray-300">No influence path between {routeFrom.label} and {routeTo.label} yet.</div>
              )}
              <div className="mt-2 flex justify-center gap-4 text-[10px] font-bold uppercase tracking-widest">
                  {routeFrom && <button onClick={resetRoute} className="text-emerald-300 hover:text-white">Start over</button>}
                  <button onClick={exitDirections} className="text-gray-400 hover:text-white">Exit</button>
              </div>
          </div>
      )}

      {/* SPLICER OVERLAY INSTRUCTION */}
      {isSplicerActive && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 bg-indigo-900/90 border border-indigo-500/50 px-6 py-3 rounded-2xl shadow-2xl backdrop-blur-md animate-fadeIn text-center">
              <div className="flex items-center gap-3">
                  <div className={`w-3 h-3 rounded-full ${spliceSource ? 'bg-emerald-400' : 'bg-gray-500 animate-pulse'}`}></div>
                  <span className="text-white text-sm font-bold">
                      {spliceSource ? spliceSource.label : 'Select Band A'}
                  </span>
                  <span className="text-indigo-400">➔</span>
                  <div className={`w-3 h-3 rounded-full ${spliceTarget ? 'bg-emerald-400' : (spliceSource ? 'bg-gray-500 animate-pulse' : 'bg-gray-700')}`}></div>
                  <span className="text-white text-sm font-bold">
                      {spliceTarget ? spliceTarget.label : 'Select Band B'}
                  </span>
              </div>
              {isSplicing ? <div className="text-[10px] text-center text-indigo-300 mt-1 uppercase tracking-widest">Generating Fusion Node...</div>
                  : <div className="text-[11px] text-indigo-300/80 mt-1">{spliceSource ? 'Now pick Band B: click a node or search' : 'Click a band in the graph or search to pick Band A'}</div>}
          </div>
      )}

      {/* Main Graph Area */}
      <main className="flex-1 relative">
        {showMap && (
        <ForceGraph3D 
            ref={graphRef}
            compact={isMobile}
            timelineYear={timelineYear}
            data={{ nodes, links }} 
            onNodeClick={handleNodeClick}
            onLinkClick={handleLinkClick}
            onBackgroundClick={handleClosePanel}
            selection={selection}
            searchTargetId={searchTargetId}
            focusedNodeId={activeTour ? activeTour.steps[tourStepIndex].targetId : null}
            isTourActive={!!activeTour}
            tracedMarker={tracedMarker}
            synthResults={synthResults}
            highlightedNodeIds={isDirectionsActive ? undefined : highlightedNodeIds} // AI discoveries
            routeNodeIds={isDirectionsActive ? highlightedNodeIds : undefined} // Directions route
        />
        )}
        
        {/* Tour Overlay */}
        {activeTour && (
            <TourOverlay 
                tour={activeTour}
                currentStepIndex={tourStepIndex}
                isPlaying={isTourPlaying}
                onNext={handleNextStep}
                onPrev={handlePrevStep}
                onTogglePlay={() => setIsTourPlaying(!isTourPlaying)}
                onExit={endTour}
            />
        )}
        
        {/* Legend Overlay */}
        {showMap && !activeTour && !isSynthOpen && (
            <div className="absolute bottom-6 left-6 bg-zinc-900/80 backdrop-blur-md p-4 rounded-xl border border-zinc-700/50 shadow-2xl pointer-events-none sm:pointer-events-auto hidden sm:block z-10">
                <h3 className="text-gray-400 text-[10px] font-bold uppercase tracking-widest mb-3 border-b border-zinc-700 pb-2">Eras & Genres</h3>
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#ff4444] shadow-[0_0_8px_#ff4444]"></span><span className="text-gray-300">UK Classic Rock</span></div>
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#4444ff] shadow-[0_0_8px_#4444ff]"></span><span className="text-gray-300">USA</span></div>
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#ffaa00] shadow-[0_0_8px_#ffaa00]"></span><span className="text-gray-300">Southern Rock</span></div>
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#aa00aa] shadow-[0_0_8px_#aa00aa]"></span><span className="text-gray-300">Prog / Theatrical</span></div>
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#666666] shadow-[0_0_8px_#666666]"></span><span className="text-gray-300">Heavy Metal</span></div>
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-white shadow-[0_0_8px_white]"></span><span className="text-gray-300">Modern / Special</span></div>
                </div>
            </div>
        )}
        {/* TIMELINE SCRUBBER: bands formed after the chosen year fade out */}
        {showMap && !activeTour && (
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-10 w-[min(560px,calc(100%-2rem))] bg-zinc-900/80 backdrop-blur-md border border-zinc-700/50 rounded-xl px-4 py-3 shadow-2xl">
                <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Timeline</span>
                    <span className="text-xs font-bold text-white">{timelineYear ? `Bands up to ${timelineYear}` : 'All eras'}</span>
                    <button
                        onClick={() => setTimelineYear(null)}
                        disabled={timelineYear === null}
                        className="text-[10px] font-bold uppercase tracking-widest text-indigo-300 hover:text-white disabled:text-gray-600 disabled:cursor-default"
                    >All</button>
                </div>
                <input
                    type="range"
                    min={1930}
                    max={2025}
                    step={1}
                    value={timelineYear ?? 2025}
                    onChange={(e) => setTimelineYear(parseInt(e.target.value, 10))}
                    aria-label="Timeline year"
                    className="w-full accent-indigo-500 cursor-pointer"
                />
                <div className="flex justify-between text-[9px] font-mono text-gray-500 mt-1"><span>1930</span><span>1970</span><span>2025</span></div>
            </div>
        )}
      </main>

      {/* SYNTH PANEL */}
      {!activeTour && (
          <SynthPanel 
            params={synthParams} 
            onChange={setSynthParams}
            onReset={() => setSynthParams(DEFAULT_SYNTH_PARAMS)}
            matchCount={synthResults ? synthResults.size : 0}
            isOpen={isSynthOpen}
            onToggle={() => setIsSynthOpen(!isSynthOpen)}
          />
      )}

      {/* Side Panel for Details */}
      <BandPanel 
          selection={selection} 
          onClose={handleClosePanel} 
          onUpdateNode={handleUpdateNode}
          onTraceMarker={handleTraceMarker}
          tracedMarker={tracedMarker}
          onExploreLineage={handleExploreLineage}
          lineage={lineage}
          story={story}
          onShowOnMap={isMobile ? showOnMap : undefined}
      />

      {/* Add Band Modal */}
      {showAddModal && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fadeIn" onClick={() => !isAddingBand && setShowAddModal(false)}>
            <div className="bg-zinc-900 border border-zinc-700 rounded-2xl max-w-md w-full p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
                <h2 className="text-2xl font-bold text-white mb-4">Add a Band</h2>
                <p className="text-sm text-gray-400 mb-6">
                    Enter a band name. The AI will analyze their style, determine their era, and connect them to existing bands in the graph.
                </p>
                
                {addError && (
                    <div className="mb-4 p-3 bg-red-900/50 border border-red-800 text-red-200 text-sm rounded-lg">
                        {addError}
                    </div>
                )}

                <form onSubmit={handleAddBand}>
                    <input
                        type="text"
                        value={newBandName}
                        onChange={(e) => setNewBandName(e.target.value)}
                        placeholder="e.g. Led Zeppelin, Nirvana..."
                        className="w-full bg-zinc-800 text-white rounded-lg px-4 py-3 border border-zinc-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 mb-6"
                        autoFocus
                    />
                    
                    <div className="flex justify-end gap-3">
                        <button 
                            type="button"
                            onClick={() => setShowAddModal(false)}
                            className="px-4 py-2 text-gray-400 hover:text-white font-medium"
                            disabled={isAddingBand}
                        >
                            Cancel
                        </button>
                        <button 
                            type="submit" 
                            disabled={isAddingBand || !newBandName.trim()}
                            className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white px-6 py-2 rounded-lg font-bold transition-all flex items-center gap-2"
                        >
                            {isAddingBand ? (
                                <>
                                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                    Analyzing...
                                </>
                            ) : (
                                "Add to Graph"
                            )}
                        </button>
                    </div>
                </form>
            </div>
        </div>
      )}

      {/* Help Dialog Modal */}
      {showHelp && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fadeIn" onClick={() => setShowHelp(false)}>
            <div className="bg-zinc-900 border border-zinc-700 rounded-2xl max-w-lg w-full p-6 shadow-2xl transform scale-100" onClick={e => e.stopPropagation()}>
                <div className="flex justify-between items-center mb-6">
                    <h2 className="text-2xl font-bold text-white">How to Read the AudioX</h2>
                    <button onClick={() => setShowHelp(false)} className="text-gray-400 hover:text-white">
                        <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                </div>
                
                <div className="space-y-6 text-gray-300">
                    <div className="flex gap-4">
                        <div>
                            <h3 className="font-bold text-white text-lg">3D Navigation</h3>
                            <p className="text-sm mt-1">
                                • <strong>Drag:</strong> Rotate/Pan<br/>
                                • <strong>Scroll:</strong> Zoom<br/>
                                • <strong>Mobile:</strong> Pinch to zoom, drag to rotate
                            </p>
                        </div>
                    </div>
                    <div className="flex gap-4 border-t border-zinc-700 pt-4">
                        <div>
                            <h3 className="font-bold text-white text-lg">Features</h3>
                            <ul className="text-sm mt-1 space-y-1">
                                <li>• <strong>Splicer:</strong> Find the fusion between two distinct bands.</li>
                                <li>• <strong>Sonic Position:</strong> Use your mic to find music in the galaxy.</li>
                                <li>• <strong>Time Travel:</strong> Guided historical tours.</li>
                                <li>• <strong>DNA Tracer:</strong> Follow the flow of influence.</li>
                            </ul>
                        </div>
                    </div>
                </div>

                <div className="mt-8 pt-6 border-t border-zinc-700 flex justify-end">
                    <button 
                        onClick={() => setShowHelp(false)}
                        className="bg-indigo-600 hover:bg-indigo-500 text-white px-6 py-2 rounded-lg font-medium transition-colors"
                    >
                        Explore
                    </button>
                </div>
            </div>
        </div>
      )}
    </div>
  );
};

export default App;