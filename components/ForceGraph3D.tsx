
import React, { useEffect, useRef, useCallback, useImperativeHandle, forwardRef, useState, useMemo } from 'react';
import ForceGraph3D from 'react-force-graph-3d';
import * as THREE from 'three';
import { BandNode, BandLink, GraphData, SelectionType, TracedMarker } from '../types';
import { LANES } from '../constants';

interface ForceGraph3DProps {
  data: GraphData;
  onNodeClick: (node: BandNode) => void;
  onLinkClick: (link: BandLink, sourceLabel: string, targetLabel: string) => void;
  onBackgroundClick?: () => void;
  selection: SelectionType;
  searchTargetId: string | null;
  focusedNodeId?: string | null;
  isTourActive?: boolean;
  tracedMarker: TracedMarker | null;
  synthResults?: Map<string, number> | null;
  highlightedNodeIds?: Set<string>; // New Prop for AI Discoveries (gold, enlarged)
  routeNodeIds?: Set<string>; // Directions route (gold, not enlarged)
  timelineYear?: number | null; // Bands formed after this year are dimmed
  compact?: boolean; // Phone mode: bigger nodes and labels, touch-friendly camera
}

// --- LAYOUT: time runs left to right, genre lanes run top to bottom ---
const MIN_YEAR = 1930;
const MAX_YEAR = 2025;
const X_SPAN = 1800;   // width of the time axis in scene units
const LANE_GAP = 150;  // vertical distance between genre lanes
export const yearToX = (year: number) => -X_SPAN / 2 + ((year - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * X_SPAN;
export const laneToY = (group: number) => (3.5 - group) * LANE_GAP;
// Small stable depth offset so bands from the same year and lane don't stack
export const depthFor = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (Math.abs(h) % 160) - 80;
};

// --- LABELS: textures are created once per style and reused ---
interface LabelTexture { tex: THREE.CanvasTexture; width: number; height: number }
interface LabelEntry {
  sprite: THREE.Sprite;
  variants: Map<string, LabelTexture>;
  wantVisible: boolean; // Wanted by the current state; screen-space collisions can still hide it
  rank: number;         // Collision priority: hovered 3, selected 2, discovered/route 1, others 0
  priority: number;     // Tie-break within a rank: bigger bands win
  baseOpacity: number;  // Opacity when fully shown
  alpha: number;        // Current opacity; eased toward the target so labels fade instead of blinking
  shown: boolean;       // Was shown last frame (drives the hysteresis margin)
}

interface ScreenBox { x0: number; x1: number; y0: number; y1: number }
const boxesOverlap = (a: ScreenBox, b: ScreenBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

function makeLabelTexture(text: string, fontSize: number, color: string, glow?: string): LabelTexture {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `bold ${fontSize}px Arial, sans-serif`;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 20;
  canvas.height = fontSize + 40;
  ctx.font = font; // resizing the canvas resets its state
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 20;
  } else {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 2;
  }
  ctx.fillStyle = color;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  return { tex: new THREE.CanvasTexture(canvas), width: canvas.width, height: canvas.height };
}

// Lanes, rails and decade ticks. Built once; gives the space its meaning.
function buildTimeAxis(scene: THREE.Scene) {
  if (scene.getObjectByName('timeAxis')) return;
  const group = new THREE.Group();
  group.name = 'timeAxis';
  const half = X_SPAN / 2;
  const railMat = new THREE.LineBasicMaterial({ color: 0x2a2a2a, transparent: true, opacity: 0.6 });
  const rail = (a: THREE.Vector3, b: THREE.Vector3) => new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), railMat);
  const label = (text: string, x: number, y: number, size: number, color: string) => {
    const t = makeLabelTexture(text, size, color);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: t.tex, transparent: true, depthWrite: false }));
    sprite.scale.set(t.width / 2, t.height / 2, 1); // Lane and decade labels read at a distance
    sprite.position.set(x, y, 0);
    return sprite;
  };

  LANES.forEach(l => {
    const y = laneToY(l.group);
    group.add(rail(new THREE.Vector3(-half, y, 0), new THREE.Vector3(half, y, 0)));
    group.add(label(l.name, -half - 140, y, 40, 'rgba(210, 210, 210, 0.9)'));
  });

  const bottom = laneToY(7) - LANE_GAP;
  group.add(rail(new THREE.Vector3(-half, bottom, 0), new THREE.Vector3(half, bottom, 0)));
  for (let decade = 1930; decade <= 2020; decade += 10) {
    const x = yearToX(decade);
    group.add(rail(new THREE.Vector3(x, bottom, 0), new THREE.Vector3(x, bottom + 14, 0)));
    group.add(label(`${decade}s`, x, bottom - 30, 36, 'rgba(160, 160, 160, 0.8)'));
  }
  scene.add(group);
}

// Wrap in forwardRef to allow Parent (App) to control Camera
const ForceGraph = forwardRef<any, ForceGraph3DProps>(({
  data,
  onNodeClick,
  onLinkClick,
  onBackgroundClick,
  selection,
  searchTargetId,
  focusedNodeId,
  isTourActive,
  tracedMarker,
  synthResults,
  highlightedNodeIds,
  routeNodeIds,
  timelineYear = null,
  compact = false
}, ref) => {
  // Gold glow applies to both discoveries and route bands; only discoveries grow
  const glowIds = useMemo(() => new Set([...(highlightedNodeIds ?? []), ...(routeNodeIds ?? [])]), [highlightedNodeIds, routeNodeIds]);
  const fgRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredNode, setHoveredNode] = useState<BandNode | null>(null);
  const hoverClearTimer = useRef<number | undefined>(undefined);
  const isSynthActive = !!synthResults;

  // Expose internal ref methods to parent
  useImperativeHandle(ref, () => ({
      cameraPosition: (pos: object, lookAt: object, ms: number) => {
          if (fgRef.current) fgRef.current.cameraPosition(pos, lookAt, ms);
      },
      d3Force: (name: string, force: any) => {
          if (fgRef.current) fgRef.current.d3Force(name, force);
      },
      cameraFov: (): number => fgRef.current?.camera()?.fov ?? 50
  }));

  // --- SPACE KEY PANNING LOGIC ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // FIX: Ignore if user is typing in an input field
      const tagName = document.activeElement?.tagName;
      const isTyping = tagName === 'INPUT' || tagName === 'TEXTAREA' || (document.activeElement as HTMLElement)?.isContentEditable;
      
      if (isTyping) return;

      if (e.code === 'Space') {
        e.preventDefault(); // Prevent scrolling
        
        if (fgRef.current) {
          const controls = fgRef.current.controls();
          if (controls) {
            // MOUSE.LEFT = 0 (Rotate), MOUSE.RIGHT = 2 (Pan)
            // We want to swap them: Left Click (0) -> PAN (2)
            controls.mouseButtons.LEFT = 2; 
            controls.mouseButtons.RIGHT = 0; 
            controls.update();
            
            if (containerRef.current) {
                containerRef.current.style.cursor = 'move';
            }
          }
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // FIX: Ignore if user is typing in an input field
      const tagName = document.activeElement?.tagName;
      const isTyping = tagName === 'INPUT' || tagName === 'TEXTAREA' || (document.activeElement as HTMLElement)?.isContentEditable;
      
      if (isTyping) return;

      if (e.code === 'Space') {
        e.preventDefault();
        
        if (fgRef.current) {
          const controls = fgRef.current.controls();
          if (controls) {
            // Revert: Left Click (0) -> ROTATE (0)
            controls.mouseButtons.LEFT = 0; 
            controls.mouseButtons.RIGHT = 2; 
            controls.update();
            
            if (containerRef.current) {
                containerRef.current.style.cursor = 'grab';
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  // --- HELPERS ---
  const getSynthScore = useCallback((node: BandNode) => {
    return (synthResults && synthResults.get(node.id)) || 0;
  }, [synthResults]);

  const isSynthMatch = useCallback((node: BandNode) => {
    return synthResults && synthResults.has(node.id);
  }, [synthResults]);

  const getMarkerValue = useCallback((node: BandNode): number => {
    if (!tracedMarker) return 0;
    if (!node.dnaProfile) return 0;
    const layer = node.dnaProfile[Object.keys(node.dnaProfile).find(k => node.dnaProfile![k].some(m => m.id === tracedMarker.id)) || ""];
    const marker = layer?.find(m => m.id === tracedMarker.id);
    return marker ? marker.value : 0;
  }, [tracedMarker]);

  const hasMarker = useCallback((node: BandNode) => getMarkerValue(node) > 0, [getMarkerValue]);

  // --- SELECTION HELPERS ---
  const selectedNodeId = selection?.type === 'node' ? selection.data.id : null;
  
  const isNeighbor = useCallback((node: BandNode) => {
      if (!selectedNodeId) return false;
      return data.links.some(link => {
          const sId = (link.source as BandNode).id;
          const tId = (link.target as BandNode).id;
          return (sId === selectedNodeId && tId === node.id) || (tId === selectedNodeId && sId === node.id);
      });
  }, [selectedNodeId, data.links]);

  const isConnectedLink = useCallback((link: BandLink) => {
      if (!selectedNodeId) return false;
      const sId = (link.source as BandNode).id;
      const tId = (link.target as BandNode).id;
      return sId === selectedNodeId || tId === selectedNodeId;
  }, [selectedNodeId]);


  // --- INITIALIZATION ---
  useEffect(() => {
    if (!fgRef.current) return;

    const scene = fgRef.current.scene();

    // Add Starfield
    if (!scene.getObjectByName('starfield')) {
        const starGeometry = new THREE.BufferGeometry();
        const starCount = 4000;
        const starPositions = new Float32Array(starCount * 3);
        for(let i=0; i<starCount * 3; i++) {
            starPositions[i] = (Math.random() - 0.5) * 3000; 
        }
        starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
        const starMaterial = new THREE.PointsMaterial({ color: 0x888888, size: 1.5, transparent: true, opacity: 0.6 });
        const starField = new THREE.Points(starGeometry, starMaterial);
        starField.name = 'starfield';
        scene.add(starField);
    }

    // Add Ambient Light
    if (!scene.getObjectByName('ambientLight')) {
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
        ambientLight.name = 'ambientLight';
        scene.add(ambientLight);
        const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
        directionalLight.position.set(0, 100, 100);
        scene.add(directionalLight);
    }

    buildTimeAxis(scene);
    // Cap pixel density: big win on retina screens with little visible loss
    fgRef.current.renderer().setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    if (compact) {
      // One finger pans, two fingers pinch to zoom. Start on the busiest decades, not the whole timeline.
      const controls = fgRef.current.controls();
      if (controls?.touches) {
        controls.touches.ONE = THREE.TOUCH.PAN;
        controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
        controls.screenSpacePanning = true;
      }
      fgRef.current.cameraPosition({ x: -50, y: 0, z: 1300 }, { x: -50, y: 0, z: 0 }, 0);
    } else {
      // Frame the whole timeline on load
      fgRef.current.cameraPosition({ x: 0, y: 0, z: 2100 }, { x: 0, y: 0, z: 0 }, 0);
    }
  }, []); 

  // --- CAMERA CONTROL ---
  useEffect(() => {
    const effectiveTargetId = focusedNodeId || searchTargetId;
    
    if (effectiveTargetId && fgRef.current) {
      const node = data.nodes.find(n => n.id === effectiveTargetId);
      if (node) {
        if (isTourActive) {
          const x = node.x || 0;
          const y = node.y || 0;
          const z = node.z || 0;
          fgRef.current.cameraPosition({ x, y: y + 20, z: z + 80 }, { x, y, z }, 2500);
        } else {
          // Selecting a band frames it with its relations (done by the app), not a close-up
          onNodeClick(node);
        }
      }
    }
  }, [searchTargetId, focusedNodeId, isTourActive, data.nodes, onNodeClick]);


  // --- LAYOUT: fixed positions from year and lane ---
  useEffect(() => {
    data.nodes.forEach(n => {
      const x = yearToX(n.year ?? 1970);
      const y = laneToY(n.group);
      const z = depthFor(n.id);
      n.fx = x; n.fy = y; n.fz = z;
      n.x = x; n.y = y; n.z = z;
    });
  }, [data.nodes]);

  // --- LABELS ---
  // Sprites are built once per band and restyled in place. Rebuilding them on every
  // hover or selection was the main cost of the old graph.
  const labelCache = useRef(new Map<string, LabelEntry>());
  const labelState = useRef<any>({});
  labelState.current = {
    selectedNodeId,
    hoveredId: hoveredNode?.id ?? null,
    highlighted: glowIds,
    isTourActive,
    focusedNodeId,
    isSynthActive,
    isSynthMatch,
    tracedMarker,
    hasMarker,
    isNeighbor,
    timelineYear,
    compact,
  };

  const styleLabel = (node: BandNode, entry: LabelEntry) => {
    const st = labelState.current;
    const selected = node.id === st.selectedNodeId;
    const highlighted = !!st.highlighted?.has(node.id);
    const hovered = node.id === st.hoveredId;
    const active = selected || highlighted || hovered;

    let visible: boolean;
    if (st.isTourActive && st.focusedNodeId) visible = node.id === st.focusedNodeId;
    else if (st.isSynthActive) visible = st.isSynthMatch(node);
    else if (st.tracedMarker) visible = st.hasMarker(node);
    else if (st.selectedNodeId) visible = selected || st.isNeighbor(node);
    else if (hovered) visible = true;
    else visible = node.tier === 'core'; // Core bands are always labelled
    if (highlighted) visible = true;
    if (st.timelineYear != null && (node.year ?? 0) > st.timelineYear) visible = false;

    const fontSize = highlighted || selected ? 64 : hovered ? 48 : 24;
    const color = highlighted ? '#fbbf24' : active ? '#ffffff' : 'rgba(255, 255, 255, 0.9)';
    const glow = highlighted ? '#fbbf24' : active ? node.color : undefined;
    const key = `${fontSize}|${color}|${glow ?? ''}`;
    let variant = entry.variants.get(key);
    if (!variant) {
      variant = makeLabelTexture(node.label, fontSize, color, glow);
      entry.variants.set(key, variant);
    }

    const sprite = entry.sprite;
    entry.wantVisible = visible;
    entry.rank = hovered ? 3 : selected ? 2 : highlighted ? 1 : 0;
    entry.priority = node.size;
    entry.baseOpacity = active ? 1 : 0.85;
    if (sprite.material.map !== variant.tex) {
      sprite.material.map = variant.tex;
      sprite.material.needsUpdate = true;
    }
    const scaleDiv = (active ? 5 : 4) / (st.compact ? 1.7 : 1); // Active labels are larger than normal ones; bigger again on phones
    sprite.scale.set(variant.width / scaleDiv, variant.height / scaleDiv, 1);
    sprite.position.set(0, active ? -node.size - 10 : -node.size - 4, 0);
    sprite.material.depthTest = !active;
    sprite.renderOrder = active ? 999 : 0;
  };

  const getLabel = (node: BandNode): THREE.Sprite => {
    let entry = labelCache.current.get(node.id);
    if (!entry) {
      const base = makeLabelTexture(node.label, 24, 'rgba(255, 255, 255, 0.9)');
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: base.tex, transparent: true, depthWrite: false }));
      entry = { sprite, variants: new Map([['24|rgba(255, 255, 255, 0.9)|', base]]), wantVisible: true, rank: 0, priority: 0, baseOpacity: 0.85, alpha: 0, shown: false };
      labelCache.current.set(node.id, entry);
    }
    styleLabel(node, entry);
    return entry.sprite;
  };

  // Runs every frame. Places labels by priority (hovered, selected, discovered, then bigger
  // bands) so overlapping labels never fight over the same spot. Two things stop flicker:
  // visibility eases in and out instead of switching, and a small margin keeps a label's
  // state from flipping when two labels touch by a pixel or two.
  const resolveLabels = useCallback(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const camera = fg.camera();
    const renderer = fg.renderer();
    if (!camera || !renderer) return;
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    const pos = new THREE.Vector3();

    const candidates: { id: string; entry: LabelEntry; box: ScreenBox }[] = [];
    labelCache.current.forEach((entry, id) => {
      if (!entry.wantVisible) return;
      entry.sprite.getWorldPosition(pos);
      const dist = pos.distanceTo(camera.position);
      pos.project(camera);
      if (pos.z > 1 || pos.z < -1) return; // behind the camera
      // Pixels per scene unit at this distance, from the camera's vertical field of view
      const pxPerUnit = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * dist);
      const cx = (pos.x + 1) / 2 * w;
      const cy = (1 - pos.y) / 2 * h;
      const bw = entry.sprite.scale.x * pxPerUnit;
      const bh = entry.sprite.scale.y * pxPerUnit * 0.6; // Canvas has padding; the text is shorter than its box
      candidates.push({ id, entry, box: { x0: cx - bw / 2, x1: cx + bw / 2, y0: cy - bh / 2, y1: cy + bh / 2 } });
    });

    // Fixed order: the same labels win every frame, whatever the camera does
    candidates.sort((a, b) => b.entry.rank - a.entry.rank || b.entry.priority - a.entry.priority || (a.id < b.id ? -1 : 1));

    const placed: ScreenBox[] = [];
    const shownNow = new Set<LabelEntry>();
    for (const { entry, box } of candidates) {
      if (entry.rank >= 3) { // The hovered label always shows
        shownNow.add(entry);
        placed.push(box);
        continue;
      }
      // Hysteresis: shown labels need a clear overlap to be hidden, hidden ones a clear gap to return
      const m = entry.shown ? -3 : 3;
      const test = { x0: box.x0 - m, x1: box.x1 + m, y0: box.y0 - m, y1: box.y1 + m };
      if (placed.some(o => boxesOverlap(o, test))) continue;
      shownNow.add(entry);
      placed.push(box);
    }

    labelCache.current.forEach(entry => {
      const show = shownNow.has(entry);
      const target = show ? entry.baseOpacity : 0;
      entry.alpha += (target - entry.alpha) * 0.3;
      if (Math.abs(target - entry.alpha) < 0.02) entry.alpha = target;
      entry.shown = show;
      entry.sprite.material.opacity = entry.alpha;
      entry.sprite.visible = entry.alpha > 0;
    });
  }, []);

  // The graph library does not call onRenderFramePre, so run the label pass on our own frame loop
  useEffect(() => {
    let frame = 0;
    const loop = () => {
      resolveLabels();
      frame = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(frame);
  }, [resolveLabels]);

  // Stable identity: react-force-graph keeps the same sprite across renders
  const nodeThreeObject = useCallback((node: any) => getLabel(node as BandNode), []);

  useEffect(() => {
    data.nodes.forEach(node => {
      const entry = labelCache.current.get(node.id);
      if (entry) styleLabel(node, entry);
    });
  }, [data.nodes, selectedNodeId, hoveredNode, glowIds, isTourActive, focusedNodeId, isSynthActive, synthResults, tracedMarker, timelineYear]);

  useEffect(() => () => window.clearTimeout(hoverClearTimer.current), []);

  useEffect(() => {
    const cache = labelCache.current;
    return () => {
      cache.forEach(entry => {
        entry.variants.forEach(v => v.tex.dispose());
        entry.sprite.material.dispose();
      });
      cache.clear();
    };
  }, []);

  const getNodeColor = (node: BandNode) => {
    if (timelineYear != null && (node.year ?? 0) > timelineYear) return '#1c1c1c';
    if (glowIds.has(node.id)) return '#fbbf24'; // Gold for discovery
    if (isTourActive && focusedNodeId) return node.id === focusedNodeId ? node.color : '#333';
    if (isSynthActive) return isSynthMatch(node) ? node.color : '#222';
    if (tracedMarker) return hasMarker(node) ? '#10b981' : '#222';
    if (selectedNodeId) {
        if (node.id === selectedNodeId) return '#ffffff'; 
        if (isNeighbor(node)) return node.color; 
        return '#333'; 
    }
    if (selection?.type === 'node' && selection.data.id === node.id) return '#ffffff';
    return node.color;
  };

  return (
    <div ref={containerRef} className="w-full h-full bg-[#050505] relative overflow-hidden cursor-grab active:cursor-grabbing">
        <div className="absolute top-4 left-4 z-10 pointer-events-none select-none">
            <div className="flex flex-col items-start">
                <h1 className="text-2xl sm:text-4xl md:text-5xl font-black text-white tracking-tighter mix-blend-screen leading-none">
                    AUDIO<span className="text-indigo-500">X</span>
                </h1>
                <p className="hidden sm:block text-indigo-400 text-[10px] md:text-xs font-mono tracking-[0.2em] mt-1 ml-0.5 uppercase">
                    Map the DNA of rock &amp; metal
                </p>
            </div>
            <div className="mt-2 hidden sm:flex items-center gap-2">
               <span className="bg-zinc-900/80 text-gray-400 text-[9px] px-2 py-0.5 rounded border border-zinc-800 backdrop-blur-sm">
                 SPACE + DRAG TO PAN
               </span>
            </div>
        </div>

        <ForceGraph3D
            ref={fgRef}
            graphData={data}
            backgroundColor="#000000" 
            showNavInfo={false}
            
            // Updated: Show Name + Title on Hover (Tooltip)
            nodeLabel={(node: any) => `
                <div style="background: rgba(10, 10, 10, 0.9); color: white; padding: 8px 12px; border: 1px solid #333; border-radius: 6px; font-family: sans-serif; text-align: center; box-shadow: 0 4px 20px rgba(0,0,0,0.5);">
                    <strong style="font-size: 16px; color: ${node.color || '#fff'}; letter-spacing: 0.5px;">${node.label}</strong>
                    <div style="font-size: 10px; color: #aaa; margin-top: 4px; font-weight: 600; text-transform: uppercase;">${node.title || ''}</div>
                </div>
            `}
            
            onNodeHover={(node: BandNode | null) => {
                window.clearTimeout(hoverClearTimer.current);
                if (node) {
                    setHoveredNode(node);
                } else {
                    // A short delay bridges the gap when the pointer slides between overlapping nodes
                    hoverClearTimer.current = window.setTimeout(() => setHoveredNode(null), 120);
                }
                // Also update cursor
                if (containerRef.current) {
                    containerRef.current.style.cursor = node ? 'pointer' : 'grab';
                }
            }}

            nodeResolution={16}
            nodeRelSize={compact ? 9 : 4} // Phones need bigger targets to tap
            {...(compact ? { controlType: 'orbit' as const } : {})}
            nodeColor={getNodeColor}
            
            nodeVal={(node) => {
                let size = node.size * 0.5; 
                if (highlightedNodeIds?.has(node.id)) size *= 1.3; // Slightly bigger discovery
                if (isTourActive && focusedNodeId && node.id === focusedNodeId) size *= 1.5;
                if (isSynthActive && isSynthMatch(node)) size += (getSynthScore(node as BandNode) * 3);
                if (selectedNodeId === node.id) size *= 1.2; 
                return size;
            }}
            
            nodeOpacity={0.9}
            nodeThreeObjectExtend={true}
            nodeThreeObject={nodeThreeObject}

            onNodeClick={(node) => onNodeClick(node as BandNode)}
            
            onBackgroundClick={onBackgroundClick}

            linkColor={(link: any) => {
                const l = link as BandLink;
                if (timelineYear != null && (((l.source as BandNode).year ?? 0) > timelineYear || ((l.target as BandNode).year ?? 0) > timelineYear)) return '#0d0d0d';
                if (isTourActive) return '#222';
                // Always show links connected to highlighted nodes
                const sId = (l.source as BandNode).id;
                const tId = (l.target as BandNode).id;
                if (glowIds.has(sId) || glowIds.has(tId)) return '#fbbf24';

                if (tracedMarker) {
                    const s = l.source as BandNode;
                    const t = l.target as BandNode;
                    if (hasMarker(s) && hasMarker(t)) return '#10b981';
                    return '#222';
                }
                if (selectedNodeId) {
                    if (sId === selectedNodeId) return '#22d3ee'; 
                    if (tId === selectedNodeId) return '#e879f9'; 
                    return '#111';
                }
                if (selection?.type === 'link' && selection.data === link) return '#6366f1'; 
                if (l.influenceType === 'stylistic') return '#444'; 
                return '#666';
            }}
            
            linkWidth={(link: any) => {
                if (selectedNodeId && isConnectedLink(link)) return 2.5; 
                if (selection?.type === 'link' && selection.data === link) return 2;
                if (tracedMarker) {
                    const s = link.source as BandNode;
                    const t = link.target as BandNode;
                    if (hasMarker(s) && hasMarker(t)) return 1.5;
                }
                // Thicker links for discoveries
                const l = link as BandLink;
                if (glowIds.has((l.source as BandNode).id) || glowIds.has((l.target as BandNode).id)) return 1.5;

                return 0.3; 
            }}
            
            linkOpacity={selectedNodeId ? 0.2 : 0.3}
            
            linkLabel={(link: any) => {
                const l = link as BandLink;
                const s = l.source as BandNode;
                const t = l.target as BandNode;
                return `
                    <div style="text-align: center; font-family: sans-serif; padding: 4px;">
                        <div style="margin-bottom: 4px; font-size: 14px;">
                            <span style="color: #22d3ee; font-weight: 800;">${s.label}</span> 
                            <span style="color: #888; margin: 0 4px;">➔</span> 
                            <span style="color: #e879f9; font-weight: 800;">${t.label}</span>
                        </div>
                        <div style="font-size: 10px; text-transform: uppercase; color: #aaa; letter-spacing: 1px; font-weight: bold; margin-bottom: 2px;">
                            ${l.influenceType} INFLUENCE
                        </div>
                        <div style="font-size: 12px; color: #fff; max-width: 200px; line-height: 1.2;">
                            "${l.influenceContext || ''}"
                        </div>
                    </div>
                `;
            }}
            
            onLinkClick={(link: any) => {
                onLinkClick(link as BandLink, (link.source as BandNode).label, (link.target as BandNode).label);
            }}

            linkDirectionalParticles={(link: any) => {
                const l = link as BandLink;
                if (selectedNodeId && isConnectedLink(link)) return 4;
                if (glowIds.has((l.source as BandNode).id) || glowIds.has((l.target as BandNode).id)) return 4; // Flow for discoveries
                
                if (tracedMarker) {
                    const s = l.source as BandNode;
                    const t = l.target as BandNode;
                    if (hasMarker(s) && hasMarker(t)) {
                        return Math.min(getMarkerValue(s), getMarkerValue(t)); 
                    }
                }
                if (selection?.type === 'link' && selection.data === link) return 4;
                return 0;
            }}
            linkDirectionalParticleWidth={(link: any) => {
                const l = link as BandLink;
                if (glowIds.has((l.source as BandNode).id) || glowIds.has((l.target as BandNode).id)) return 3;
                return selectedNodeId && isConnectedLink(link) ? 4 : 2;
            }}
            linkDirectionalParticleSpeed={0.005}
            linkDirectionalParticleColor={(link: any) => {
                if (selectedNodeId) {
                     const sId = (link.source as BandNode).id;
                     if (sId === selectedNodeId) return '#22d3ee';
                     return '#e879f9'; 
                }
                const l = link as BandLink;
                if (glowIds.has((l.source as BandNode).id) || glowIds.has((l.target as BandNode).id)) return '#fbbf24';
                return tracedMarker ? '#10b981' : '#6366f1';
            }}

            d3AlphaDecay={0.01} 
            d3VelocityDecay={0.3}
            warmupTicks={0}
            cooldownTicks={0}
        />
        
        {/* Influence Legend (Hidden if highlighting discovery) */}
        {selectedNodeId && !highlightedNodeIds?.size && (
            <div className="absolute top-20 right-6 z-20 bg-zinc-900/80 backdrop-blur-md p-3 rounded-lg border border-zinc-700 animate-fadeIn pointer-events-none hidden sm:block">
                <div className="text-[10px] uppercase font-bold text-gray-400 mb-2 tracking-wider">Influence Flow</div>
                <div className="flex items-center gap-2 mb-1">
                    <span className="w-3 h-0.5 bg-[#e879f9] shadow-[0_0_5px_#e879f9]"></span>
                    <span className="text-xs text-gray-300">Influenced By (Input)</span>
                </div>
                <div className="flex items-center gap-2">
                    <span className="w-3 h-0.5 bg-[#22d3ee] shadow-[0_0_5px_#22d3ee]"></span>
                    <span className="text-xs text-gray-300">Influenced (Output)</span>
                </div>
            </div>
        )}
    </div>
  );
});

export default ForceGraph;
