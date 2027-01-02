import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Compass,
  Crosshair,
  ExternalLink,
  Link2,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatCanonicalRef } from '../data/books';
import { printStudyDocument } from '../engines/printHelper';
import { compileSearchQuery, scoreTextField } from '../engines/searchRanking';
import {
  ALL_GRAPH_KINDS,
  CUSTOM_RELATIONSHIP_OPTIONS,
  GRAPH_KIND_META,
  buildGraphForNode,
  computeGraphLayout,
  deleteCustomGraphConnection,
  discoverLocalGraphSuggestions,
  expandNodeInPlace,
  loadNodePreview,
  makeNodeId,
  makeVerseFocusNode,
  saveCustomGraphConnection,
  searchGraphEntities,
  type GraphDiscoverySuggestion,
  type GraphEntitySearchHit,
  type GraphItem,
  type GraphKind,
  type GraphLayoutMode,
  type GraphNodeRef,
  type NodePreviewPayload,
  type SecondaryEdge,
} from '../engines/knowledgeGraphEngine';
import type {
  BiblicalTopic,
  LibraryDocument,
  PersonalNote,
  StudySectionTab,
} from '../types/models';

export interface KnowledgeGraphWorkspaceProps {
  anchorVerseId: string;
  primaryTranslation: string;
  topics: BiblicalTopic[];
  notes: PersonalNote[];
  libraryDocs: LibraryDocument[];
  onNavigateVerse: (cid: string) => void;
  onOpenTopic: (id: string) => void;
  onOpenNote: (id: string) => void;
  onOpenLibraryDoc: (id: string) => void;
  onOpenPerson: (id: string) => void;
  onOpenPlace: (id: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenSermon?: (sermonId: string) => void;
  onOpenTimelineAtYear?: (year: number, syncId?: string) => void;
  onOpenStudySection?: (tab: StudySectionTab, itemId?: string, query?: string) => void;
  onAskLocalAI?: (prompt: string) => void;
}

const MIN_SCALE = 0.22;
const MAX_SCALE = 2.8;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface CameraState {
  x: number;
  y: number;
  scale: number;
}

export const KnowledgeGraphWorkspace: React.FC<KnowledgeGraphWorkspaceProps> = ({
  anchorVerseId,
  primaryTranslation,
  topics,
  notes,
  libraryDocs,
  onNavigateVerse,
  onOpenTopic,
  onOpenNote,
  onOpenLibraryDoc,
  onOpenPerson,
  onOpenPlace,
  onOpenWordStudy,
  onOpenSermon,
  onOpenTimelineAtYear,
  onOpenStudySection,
  onAskLocalAI,
}) => {
  // Core focus + breadcrumb history
  const [focused, setFocused] = useState<GraphNodeRef>(() => makeVerseFocusNode(anchorVerseId));
  const [breadcrumbs, setBreadcrumbs] = useState<GraphNodeRef[]>([]);

  // Graph data + expansion state
  const [allItems, setAllItems] = useState<GraphItem[]>([]);
  const [expandedItems, setExpandedItems] = useState<GraphItem[]>([]);
  const [expandedParentIds, setExpandedParentIds] = useState<Set<string>>(() => new Set());
  const [expandingNodeId, setExpandingNodeId] = useState<string | null>(null);
  const [secondaryEdges, setSecondaryEdges] = useState<SecondaryEdge[]>([]);
  const [loadingNode, setLoadingNode] = useState(false);
  const [graphVersion, setGraphVersion] = useState(0);

  // View & layer controls
  const [mode, setMode] = useState<GraphLayoutMode>('Constellation');
  const [enabledKinds, setEnabledKinds] = useState<Set<GraphKind>>(() => new Set(ALL_GRAPH_KINDS));
  const [includeDynamicBridges, setIncludeDynamicBridges] = useState(true);
  const [showSecondaryEdges, setShowSecondaryEdges] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [showMiniMap, setShowMiniMap] = useState(true);

  // Option C: Live Node Preview Inspector Drawer (desktop side pane + mobile slide-up sheet)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [preview, setPreview] = useState<NodePreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Local Discovery Suggestions panel (inside Inspector)
  const [discovering, setDiscovering] = useState(false);
  const [suggestions, setSuggestions] = useState<GraphDiscoverySuggestion[]>([]);
  const [showDiscoveryPanel, setShowDiscoveryPanel] = useState(false);

  // Universal Jump-to-Entity search in toolbar
  const [jumpQuery, setJumpQuery] = useState('');
  const [jumpHits, setJumpHits] = useState<GraphEntitySearchHit[]>([]);
  const [jumpOpen, setJumpOpen] = useState(false);

  // "+ Link Custom Connection" native <dialog> state
  const linkDialogRef = useRef<HTMLDialogElement>(null);
  const [linkFromNode, setLinkFromNode] = useState<GraphNodeRef>(() => makeVerseFocusNode(anchorVerseId));
  const [linkTargetQuery, setLinkTargetQuery] = useState('');
  const [linkTargetHits, setLinkTargetHits] = useState<GraphEntitySearchHit[]>([]);
  const [linkSelectedTarget, setLinkSelectedTarget] = useState<GraphNodeRef | null>(null);
  const [linkRelType, setLinkRelType] = useState('cross_reference');
  const [linkNote, setLinkNote] = useState('');
  const [savingLink, setSavingLink] = useState(false);

  // Camera + viewport measurement + gesture refs (true 2-finger pinch + focal wheel + drag)
  const canvasRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ w: 960, h: 620 });
  const [cam, setCam] = useState<CameraState>({ x: 0, y: 0, scale: 0.72 });
  const camRef = useRef<CameraState>(cam);
  camRef.current = cam;

  const [isDragging, setIsDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; camX: number; camY: number } | null>(null);
  const movedDuringDragRef = useRef(false);
  const pinchRef = useRef<{
    startDist: number;
    startScale: number;
    anchorWx: number;
    anchorWy: number;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
  const miniMapDraggingRef = useRef(false);

  // Sync external anchor verse changes
  useEffect(() => {
    setFocused(makeVerseFocusNode(anchorVerseId));
    setBreadcrumbs([]);
    setSelectedNodeId(null);
    setExpandedItems([]);
    setExpandedParentIds(new Set());
    setSuggestions([]);
    setShowDiscoveryPanel(false);
  }, [anchorVerseId]);

  // Reload graph automatically when E2EE Drive sync updates customConnections / notes / topics
  useEffect(() => {
    const onSynced = () => setGraphVersion((v) => v + 1);
    window.addEventListener('ihs-userdb-synced', onSynced);
    return () => window.removeEventListener('ihs-userdb-synced', onSynced);
  }, []);

  // Track canvas container dimensions via ResizeObserver for crisp Auto-Fit & Mini-Map math
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        setViewport({ w: r.width, h: r.height });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [inspectorOpen]);

  // Build dynamic connections whenever focused node, layers, or user data change
  useEffect(() => {
    let alive = true;
    setLoadingNode(true);
    setExpandedItems([]);
    setExpandedParentIds(new Set());

    buildGraphForNode(focused, {
      primaryTranslation,
      topics,
      notes,
      libraryDocs,
      includeDynamicBridges,
    })
      .then((bundle) => {
        if (!alive) return;
        setAllItems(bundle.items);
        setSecondaryEdges(bundle.secondaryEdges);
        setLoadingNode(false);
      })
      .catch(() => {
        if (alive) setLoadingNode(false);
      });

    return () => {
      alive = false;
    };
  }, [focused, primaryTranslation, topics, notes, libraryDocs, includeDynamicBridges, graphVersion]);

  // Combine base + in-place expanded items
  const combinedItems = useMemo(() => {
    if (expandedItems.length === 0) return allItems;
    const seen = new Set(allItems.map((i) => i.id));
    return [...allItems, ...expandedItems.filter((x) => !seen.has(x.id))];
  }, [allItems, expandedItems]);

  // Apply multi-select category filters & local text filter
  const visibleItems = useMemo(() => {
    const compiled = compileSearchQuery(filterText);
    const byKind = combinedItems.filter((it) => {
      if (!enabledKinds.has(it.kind)) return false;
      // Hide expanded children if their parent is filtered out
      if (it.parentId && !combinedItems.some((p) => p.id === it.parentId && enabledKinds.has(p.kind))) {
        return false;
      }
      return true;
    });
    if (!compiled.folded) return byKind;
    return byKind
      .map((it) => ({
        it,
        sc: Math.max(
          scoreTextField(it.label, compiled),
          scoreTextField(it.sub, compiled, {
            exact: 600,
            startWord: 520,
            prefix: 460,
            word: 400,
            wordPrefix: 320,
            allTokens: 300,
            substring: 180,
          })
        ),
      }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.it);
  }, [combinedItems, enabledKinds, filterText]);

  // Deterministic zero-overlap layout
  const layout = useMemo(() => computeGraphLayout(visibleItems, mode), [visibleItems, mode]);

  const placedById = useMemo(
    () => new Map(layout.nodes.map((n) => [n.id, n])),
    [layout.nodes]
  );

  // Visible secondary edges where BOTH endpoints are currently visible
  const visibleSecondaryEdges = useMemo(() => {
    if (!showSecondaryEdges) return [];
    return secondaryEdges.filter((e) => placedById.has(e.fromId) && placedById.has(e.toId));
  }, [secondaryEdges, placedById, showSecondaryEdges]);

  // Auto-Fit helper
  const fitGraphToViewport = useCallback(
    (targetLayout = layout, targetVp = viewport) => {
      const pad = targetVp.w < 640 ? 18 : 34;
      const sx = (targetVp.w - pad * 2) / Math.max(200, targetLayout.width);
      const sy = (targetVp.h - pad * 2) / Math.max(200, targetLayout.height);
      const scale = clamp(Math.min(sx, sy), MIN_SCALE, 1.15);
      const x = (targetVp.w - targetLayout.width * scale) / 2;
      const y = (targetVp.h - targetLayout.height * scale) / 2;
      setCam({ x, y, scale });
    },
    [layout, viewport]
  );

  const centerOnWorldPoint = useCallback(
    (wx: number, wy: number, nextScale?: number) => {
      const s = clamp(nextScale ?? Math.max(camRef.current.scale, 0.78), MIN_SCALE, MAX_SCALE);
      setCam({
        x: viewport.w / 2 - wx * s,
        y: viewport.h / 2 - wy * s,
        scale: s,
      });
    },
    [viewport.w, viewport.h]
  );

  const zoomAtScreenPoint = useCallback((fx: number, fy: number, factor: number) => {
    setCam((prev) => {
      const nextScale = clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE);
      const wx = (fx - prev.x) / prev.scale;
      const wy = (fy - prev.y) / prev.scale;
      return {
        scale: nextScale,
        x: fx - wx * nextScale,
        y: fy - wy * nextScale,
      };
    });
  }, []);

  // Auto-fit when focused node, layout mode, or finished loading changes
  const focusedKey = makeNodeId(focused.kind, focused.targetId, focused.studyTab);
  useEffect(() => {
    if (loadingNode) return;
    fitGraphToViewport(layout, viewport);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedKey, mode, loadingNode]);

  // Attach non-passive wheel listener for smooth cursor-focal zoom (mouse wheel & trackpad pinch!)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const fx = e.clientX - rect.left;
      const fy = e.clientY - rect.top;
      // Trackpad pinch sets ctrlKey=true with smaller deltaY; standard mouse wheel uses larger deltaY
      const sensitivity = e.ctrlKey ? 0.01 : 0.0018;
      const factor = Math.exp(-e.deltaY * sensitivity);
      zoomAtScreenPoint(fx, fy, factor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAtScreenPoint]);

  // Keyboard navigation shortcuts (+, -, 0=Fit, Escape=close popovers)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        zoomAtScreenPoint(viewport.w / 2, viewport.h / 2, 1.2);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAtScreenPoint(viewport.w / 2, viewport.h / 2, 1 / 1.2);
      } else if (e.key === '0') {
        e.preventDefault();
        fitGraphToViewport();
      } else if (e.key === 'Escape') {
        setSelectedNodeId(null);
        setJumpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fitGraphToViewport, viewport.h, viewport.w, zoomAtScreenPoint]);

  // Load Live Preview for selected outer node (or focused center node when nothing else selected)
  const inspectedItem = useMemo(
    () => (selectedNodeId ? combinedItems.find((i) => i.id === selectedNodeId) || null : null),
    [combinedItems, selectedNodeId]
  );

  useEffect(() => {
    let alive = true;
    const targetRef: GraphNodeRef = inspectedItem || focused;
    const reasons = inspectedItem
      ? inspectedItem.reasons
      : [`Focused center node · ${allItems.length} total connections`];
    const customId = inspectedItem?.customConnectionId;

    setPreviewLoading(true);
    loadNodePreview(
      targetRef,
      reasons,
      { primaryTranslation, topics, notes, libraryDocs },
      customId
    )
      .then((payload) => {
        if (alive) {
          setPreview(payload);
          setPreviewLoading(false);
        }
      })
      .catch(() => {
        if (alive) setPreviewLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [inspectedItem, focused, allItems.length, primaryTranslation, topics, notes, libraryDocs]);

  // Universal Jump-to-Entity search debounce
  useEffect(() => {
    if (jumpQuery.trim().length < 2) {
      setJumpHits([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      searchGraphEntities(jumpQuery, { topics, notes, libraryDocs }, 12).then((res) => {
        if (alive) setJumpHits(res);
      });
    }, 140);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [jumpQuery, topics, notes, libraryDocs]);

  // "+ Link Custom Connection" target search debounce
  useEffect(() => {
    if (linkTargetQuery.trim().length < 2) {
      setLinkTargetHits([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      searchGraphEntities(linkTargetQuery, { topics, notes, libraryDocs }, 10).then((res) => {
        if (alive) setLinkTargetHits(res);
      });
    }, 140);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [linkTargetQuery, topics, notes, libraryDocs]);

  // Navigation actions
  const focusOnNode = (next: GraphNodeRef) => {
    const nextId = makeNodeId(next.kind, next.targetId, next.studyTab);
    if (nextId === focusedKey) return;
    setBreadcrumbs((prev) => [...prev.slice(-12), focused]);
    setFocused({ ...next, color: next.kind === 'verse' ? '#8E622B' : GRAPH_KIND_META[next.kind].color });
    setSelectedNodeId(null);
    setFilterText('');
    setSuggestions([]);
    setShowDiscoveryPanel(false);
  };

  const jumpToBreadcrumb = (index: number) => {
    const target = breadcrumbs[index];
    if (!target) return;
    setBreadcrumbs((prev) => prev.slice(0, index));
    setFocused(target);
    setSelectedNodeId(null);
    setSuggestions([]);
    setShowDiscoveryPanel(false);
  };

  const openEntityInWorkspace = (node: GraphNodeRef) => {
    switch (node.kind) {
      case 'verse':
        onNavigateVerse(node.targetId);
        break;
      case 'topic':
        onOpenTopic(node.targetId);
        break;
      case 'note':
        onOpenNote(node.targetId);
        break;
      case 'library':
        onOpenLibraryDoc(node.targetId);
        break;
      case 'person':
        onOpenPerson(node.targetId);
        break;
      case 'place':
        onOpenPlace(node.targetId);
        break;
      case 'lexicon':
        onOpenWordStudy(node.targetId);
        break;
      case 'sermon':
        onOpenSermon?.(node.targetId);
        break;
      case 'era':
        if (onOpenTimelineAtYear && node.yearHint !== undefined) {
          onOpenTimelineAtYear(node.yearHint, node.targetId);
        }
        break;
      case 'study':
        onOpenStudySection?.(node.studyTab || 'dictionary', node.targetId);
        break;
    }
  };

  // In-place "+" expand / "-" collapse on any outer node
  const handleToggleExpandNode = async (item: GraphItem) => {
    if (expandedParentIds.has(item.id)) {
      setExpandedParentIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setExpandedItems((prev) => prev.filter((x) => x.parentId !== item.id));
      return;
    }
    setExpandingNodeId(item.id);
    try {
      const existingIds = new Set<string>([
        focusedKey,
        ...combinedItems.map((i) => i.id),
      ]);
      const fresh = await expandNodeInPlace(item, existingIds, {
        primaryTranslation,
        topics,
        notes,
        libraryDocs,
        includeDynamicBridges: false,
      });
      setExpandedParentIds((prev) => new Set(prev).add(item.id));
      setExpandedItems((prev) => [...prev, ...fresh]);
    } finally {
      setExpandingNodeId(null);
    }
  };

  // Multi-select category toggles
  const allKindsEnabled = enabledKinds.size === ALL_GRAPH_KINDS.length;
  const toggleKind = (kind: GraphKind) => {
    setEnabledKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) {
        if (next.size > 1) next.delete(kind);
      } else {
        next.add(kind);
      }
      return next;
    });
  };
  const soloKind = (kind: GraphKind) => setEnabledKinds(new Set([kind]));

  // "+ Link Custom Connection" modal helpers
  const openCustomLinkModal = (fromNode: GraphNodeRef) => {
    setLinkFromNode(fromNode);
    setLinkTargetQuery('');
    setLinkTargetHits([]);
    setLinkSelectedTarget(null);
    setLinkRelType('cross_reference');
    setLinkNote('');
    linkDialogRef.current?.showModal();
  };

  const handleSaveCustomLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkSelectedTarget) return;
    setSavingLink(true);
    try {
      await saveCustomGraphConnection(linkFromNode, linkSelectedTarget, linkRelType, linkNote);
      linkDialogRef.current?.close();
      setGraphVersion((v) => v + 1);
    } finally {
      setSavingLink(false);
    }
  };

  const handleDeleteCustomLink = async (connectionId: string) => {
    await deleteCustomGraphConnection(connectionId);
    setSelectedNodeId(null);
    setGraphVersion((v) => v + 1);
  };

  // Local Discovery Suggestions (100% offline/local!)
  const handleRunLocalDiscovery = async () => {
    setShowDiscoveryPanel(true);
    setInspectorOpen(true);
    setMobileInspectorOpen(true);
    setDiscovering(true);
    try {
      const sugs = await discoverLocalGraphSuggestions(focused, combinedItems, {
        primaryTranslation,
        topics,
        notes,
      });
      setSuggestions(sugs);
    } finally {
      setDiscovering(false);
    }
  };

  const handleAcceptSuggestion = async (s: GraphDiscoverySuggestion) => {
    await saveCustomGraphConnection(focused, s.target, s.relationshipType, s.rationale);
    setSuggestions((prev) => prev.filter((x) => x.id !== s.id));
    setGraphVersion((v) => v + 1);
  };

  // Highlighted neighborhood on hover or selection
  const activeFocusId = hoveredNodeId || selectedNodeId;
  const connectedToActive = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    const activeItem = placedById.get(activeFocusId);
    if (activeItem?.parentId) set.add(activeItem.parentId);
    for (const n of layout.nodes) {
      if (n.parentId === activeFocusId) set.add(n.id);
    }
    for (const e of visibleSecondaryEdges) {
      if (e.fromId === activeFocusId) set.add(e.toId);
      if (e.toId === activeFocusId) set.add(e.fromId);
    }
    return set;
  }, [activeFocusId, layout.nodes, placedById, visibleSecondaryEdges]);

  // Print handler
  const handlePrintGraph = () => {
    const byCategory = ALL_GRAPH_KINDS.map((k) => {
      const group = combinedItems.filter((i) => i.kind === k);
      return { k, group };
    }).filter((x) => x.group.length > 0);

    printStudyDocument({
      title: `Knowledge Graph — ${focused.label}`,
      subtitle: `${combinedItems.length} local connections across ${byCategory.length} categories (${mode} View)`,
      sections: [
        ...(preview?.body
          ? [{ kind: 'markdown' as const, heading: `Focused Study Item: ${focused.label}`, content: preview.body }]
          : []),
        ...byCategory.map(({ k, group }) => ({
          kind: 'list' as const,
          heading: `${GRAPH_KIND_META[k].label} (${group.length})`,
          items: group.map((g) => `${g.label} — ${g.sub}${g.reasons[0] ? ` (${g.reasons[0]})` : ''}`),
        })),
      ],
    });
  };

  // Mini-Map coordinate helpers
  const MM_W = 172;
  const MM_H = 112;
  const mmPad = 8;
  const mmScale = Math.min(
    (MM_W - mmPad * 2) / Math.max(1, layout.width),
    (MM_H - mmPad * 2) / Math.max(1, layout.height)
  );
  const mmOffX = (MM_W - layout.width * mmScale) / 2;
  const mmOffY = (MM_H - layout.height * mmScale) / 2;

  const visWorldLeft = -cam.x / cam.scale;
  const visWorldTop = -cam.y / cam.scale;
  const visWorldW = viewport.w / cam.scale;
  const visWorldH = viewport.h / cam.scale;

  const panFromMiniMapPointer = (clientX: number, clientY: number, rect: DOMRect) => {
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const wx = (mx - mmOffX) / mmScale;
    const wy = (my - mmOffY) / mmScale;
    setCam((prev) => ({
      ...prev,
      x: viewport.w / 2 - wx * prev.scale,
      y: viewport.h / 2 - wy * prev.scale,
    }));
  };

  // Count per category
  const countsByKind = useMemo(() => {
    const map: Record<GraphKind, number> = {
      verse: 0, topic: 0, lexicon: 0, sermon: 0, note: 0,
      library: 0, person: 0, place: 0, era: 0, study: 0,
    };
    for (const it of combinedItems) map[it.kind] += 1;
    return map;
  }, [combinedItems]);

  // Shared Option C Live Preview Inspector body (used in Desktop Drawer & Mobile Sheet)
  const renderInspectorContent = () => {
    const targetRef: GraphNodeRef = inspectedItem || focused;
    const isOuterSelected = Boolean(inspectedItem);
    const isExpanded = inspectedItem ? expandedParentIds.has(inspectedItem.id) : false;

    return (
      <div className="space-y-3.5 text-xs">
        {/* Local Discovery Suggestions Panel (when active) */}
        {showDiscoveryPanel && (
          <div className="p-3 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-selected)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--bronze-btn)] flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" /> Local Graph Discovery
              </span>
              <button
                type="button"
                onClick={() => setShowDiscoveryPanel(false)}
                className="p-0.5 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                aria-label="Close discovery"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {discovering ? (
              <div className="flex items-center gap-2 py-2 text-[var(--ink-secondary)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning local TSK clusters &amp; Strong&apos;s roots…
              </div>
            ) : suggestions.length === 0 ? (
              <p className="text-[11px] text-[var(--ink-secondary)]">
                All top local TSK &amp; Strong&apos;s bridges are already linked! Use <strong>+ Link</strong> to add any personal connection, or ask Local AI below.
              </p>
            ) : (
              <div className="space-y-2">
                {suggestions.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-[var(--ink-primary)]">{s.target.label}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-insight)] text-[var(--bronze-btn)] font-bold">
                        {s.sourceBadge}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--ink-secondary)] leading-snug">{s.rationale}</p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleAcceptSuggestion(s)}
                        className="px-2 py-1 rounded-md bg-[var(--bronze-btn)] text-white text-[11px] font-bold cursor-pointer hover:opacity-95"
                      >
                        + Save to Graph
                      </button>
                      <button
                        type="button"
                        onClick={() => focusOnNode(s.target)}
                        className="px-2 py-1 rounded-md border border-[var(--border-warm)] bg-[var(--bg-paper)] text-[11px] font-semibold cursor-pointer"
                      >
                        Preview in Graph
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {onAskLocalAI && (
              <button
                type="button"
                onClick={() =>
                  onAskLocalAI(
                    `Discover deep biblical, theological, and typological cross-references connected to "${focused.label}" (${focused.sub}) across Old and New Testaments, explaining why each passage illuminates the other.`
                  )
                }
                className="w-full py-1.5 px-2.5 rounded-lg border border-[var(--border-selected)] bg-[var(--bg-card)] text-[var(--bronze-btn)] font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[var(--bg-toolbar)]"
              >
                <Sparkles className="w-3.5 h-3.5" /> Queue Deep Local AI Study for {focused.label}
              </button>
            )}
          </div>
        )}

        {/* Active Node Live Preview Card */}
        <div
          className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words"
          style={{ borderLeftWidth: 4, borderLeftColor: preview?.color || targetRef.color }}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span
              className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full text-white"
              style={{ backgroundColor: preview?.color || targetRef.color }}
            >
              {preview?.badge || GRAPH_KIND_META[targetRef.kind].badge}
            </span>
            <span className="text-[10px] font-semibold text-[var(--ink-secondary)]">
              {isOuterSelected ? (inspectedItem?.tier === 'custom' ? '★ Custom Link' : 'Selected Node') : 'Focused Center'}
            </span>
          </div>

          <div>
            <h3 className="font-serif-editorial text-lg font-bold leading-snug text-[var(--ink-primary)]">
              {preview?.title || targetRef.label}
            </h3>
            <div className="text-[11px] font-semibold text-[var(--bronze-btn)] mt-0.5">
              {preview?.subtitle || targetRef.sub}
            </div>
          </div>

          {previewLoading ? (
            <div className="flex items-center gap-2 py-2 text-[var(--ink-secondary)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading preview…
            </div>
          ) : (
            preview?.body && (
              <p className="font-serif-editorial text-sm leading-relaxed text-[var(--ink-primary)] whitespace-pre-line">
                {preview.body}
              </p>
            )
          )}

          {preview?.extraMeta && preview.extraMeta.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              {preview.extraMeta.map((m) => (
                <div key={m.label} className="p-2 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)]/70">
                  <div className="text-[10px] uppercase font-bold text-[var(--ink-secondary)]">{m.label}</div>
                  <div className="text-[11px] font-semibold text-[var(--ink-primary)] break-words">{m.value}</div>
                </div>
              ))}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {isOuterSelected && inspectedItem && (
              <>
                <button
                  type="button"
                  onClick={() => focusOnNode(inspectedItem)}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <Crosshair className="w-3.5 h-3.5" /> Re-Center Graph
                </button>
                <button
                  type="button"
                  disabled={expandingNodeId === inspectedItem.id}
                  onClick={() => handleToggleExpandNode(inspectedItem)}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--border-selected)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  {expandingNodeId === inspectedItem.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : isExpanded ? (
                    <Minus className="w-3.5 h-3.5" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  {isExpanded ? 'Collapse' : 'Expand Here'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => openEntityInWorkspace(targetRef)}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] hover:border-[var(--bronze-btn)] text-[var(--ink-primary)] font-bold text-[11px] flex items-center gap-1 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open in Workspace
            </button>

            <button
              type="button"
              onClick={() => openCustomLinkModal(targetRef)}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] hover:border-[var(--bronze-btn)] text-[var(--bronze-btn)] font-bold text-[11px] flex items-center gap-1 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" /> + Link
            </button>

            {inspectedItem?.customConnectionId && (
              <button
                type="button"
                onClick={() => handleDeleteCustomLink(inspectedItem.customConnectionId!)}
                className="px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove Custom Link
              </button>
            )}
          </div>
        </div>

        {/* Why Connected Section */}
        {preview && preview.reasons.length > 0 && (
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
              {isOuterSelected ? `Why Connected to ${focused.label}` : 'Graph Summary'}
            </div>
            <ul className="space-y-1 text-[11px] text-[var(--ink-secondary)]">
              {preview.reasons.map((r, i) => (
                <li key={i} className="leading-snug">• {r}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Classic Commentary Excerpt (for Scripture previews) */}
        {preview?.commentaryExcerpt && (
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
              Commentary · {preview.commentaryExcerpt.source}
            </div>
            <p className="font-serif-editorial text-xs leading-relaxed text-[var(--ink-secondary)]">
              {preview.commentaryExcerpt.text}
            </p>
          </div>
        )}

        {/* Key Verses quick-focus chips */}
        {preview?.keyVerses && preview.keyVerses.length > 0 && (
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
              Related Passages (Tap to Focus)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {preview.keyVerses.map((cid) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() => focusOnNode(makeVerseFocusNode(cid))}
                  className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--bg-insight)] border border-[var(--border-warm)] text-[var(--bronze-btn)] hover:border-[var(--bronze-btn)] cursor-pointer"
                >
                  {formatCanonicalRef(cid)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      {/* ── TOP TOOLBAR: Breadcrumbs + Entity Jump + Layout Switcher + Dynamic Actions ── */}
      <div className="px-3.5 sm:px-5 py-2.5 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] space-y-2 shrink-0 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          {/* Left: Back + Breadcrumb Trail + Reset */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {breadcrumbs.length > 0 && (
              <button
                type="button"
                onClick={() => jumpToBreadcrumb(breadcrumbs.length - 1)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--bronze-btn)] bg-[var(--bg-card)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            )}

            <div className="flex flex-wrap items-center gap-1 text-xs min-w-0">
              {breadcrumbs.slice(-3).map((b, idx) => {
                const realIdx = Math.max(0, breadcrumbs.length - 3) + idx;
                return (
                  <React.Fragment key={`${b.kind}:${b.targetId}:${realIdx}`}>
                    <button
                      type="button"
                      onClick={() => jumpToBreadcrumb(realIdx)}
                      className="px-2 py-0.5 rounded-full bg-[var(--bg-card)] border border-[var(--border-warm)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--bronze-btn)] font-semibold cursor-pointer max-w-[140px] truncate"
                    >
                      {b.label}
                    </button>
                    <span className="text-[var(--ink-secondary)] opacity-60">›</span>
                  </React.Fragment>
                );
              })}
              <span className="font-serif-editorial text-base sm:text-lg font-bold text-[var(--ink-primary)] truncate">
                {focused.label}
              </span>
              <span className="text-[11px] font-mono text-[var(--ink-secondary)] ml-1 shrink-0">
                ({loadingNode ? '…' : `${visibleItems.length}/${combinedItems.length}`})
              </span>
            </div>

            {(focused.kind !== 'verse' || focused.targetId !== anchorVerseId) && (
              <button
                type="button"
                onClick={() => {
                  setFocused(makeVerseFocusNode(anchorVerseId));
                  setBreadcrumbs([]);
                  setSelectedNodeId(null);
                }}
                className="px-2 py-0.5 rounded-full border border-[var(--border-warm)] bg-[var(--bg-card)] text-[11px] font-semibold text-[var(--bronze-btn)] hover:border-[var(--bronze-btn)] cursor-pointer shrink-0"
              >
                Reset to {formatCanonicalRef(anchorVerseId)}
              </button>
            )}
          </div>

          {/* Right: Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Jump to ANY Entity Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoComplete="off"
                value={jumpQuery}
                onFocus={() => setJumpOpen(true)}
                onChange={(e) => {
                  setJumpQuery(e.target.value);
                  setJumpOpen(true);
                }}
                placeholder="Jump to verse, person, topic, H#..."
                className="pl-8 pr-6 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs w-48 sm:w-56 focus:outline-none focus:border-[var(--bronze-btn)]"
              />
              {jumpQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setJumpQuery('');
                    setJumpHits([]);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                  aria-label="Clear jump search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {jumpOpen && jumpHits.length > 0 && (
                <div className="absolute left-0 right-0 sm:w-72 mt-1 z-50 rounded-xl bg-[var(--bg-card)] border border-[var(--border-selected)] shadow-xl max-h-72 overflow-y-auto p-1.5 space-y-0.5">
                  {jumpHits.map((h) => (
                    <button
                      key={makeNodeId(h.ref.kind, h.ref.targetId, h.ref.studyTab)}
                      type="button"
                      onClick={() => {
                        focusOnNode(h.ref);
                        setJumpQuery('');
                        setJumpOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-insight)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ink-primary)] truncate">{h.ref.label}</div>
                        <div className="text-[10px] text-[var(--ink-secondary)] truncate">{h.ref.sub}</div>
                      </div>
                      <span
                        className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded text-white shrink-0"
                        style={{ backgroundColor: h.ref.color }}
                      >
                        {GRAPH_KIND_META[h.ref.kind].badge}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Layout Mode Switcher */}
            <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold overflow-hidden shrink-0">
              {(['Constellation', 'Mind Map', 'Hierarchy'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-2.5 py-1.5 cursor-pointer ${
                    mode === m ? 'bg-[var(--bronze-btn)] text-white font-bold' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => openCustomLinkModal(inspectedItem || focused)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
              title="Add a custom link between any two Scriptures, Topics, Notes, People, Places, or Lexicon words"
            >
              <Link2 className="w-3.5 h-3.5" /> + Link
            </button>

            <button
              type="button"
              onClick={handleRunLocalDiscovery}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-pink-300 dark:border-pink-800 bg-pink-50 dark:bg-pink-950/40 text-pink-900 dark:text-pink-200 text-xs font-bold cursor-pointer shrink-0"
              title="Discover 2nd-hop TSK & Strong's connections locally (Zero Cloud AI)"
            >
              <Sparkles className="w-3.5 h-3.5" /> Discover
            </button>

            <button
              type="button"
              onClick={handlePrintGraph}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer shrink-0"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>

            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) setMobileInspectorOpen((v) => !v);
                else setInspectorOpen((v) => !v);
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer shrink-0"
              title="Toggle Live Preview Inspector"
            >
              {inspectorOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Preview</span>
            </button>
          </div>
        </div>

        {/* Second Row: Multi-Select Category Chips + Dynamic Bridges Toggle + Filter */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setEnabledKinds(new Set(ALL_GRAPH_KINDS))}
            className={`px-2.5 py-1 rounded-full font-bold border cursor-pointer shrink-0 ${
              allKindsEnabled
                ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
            }`}
          >
            All ({combinedItems.length})
          </button>

          {ALL_GRAPH_KINDS.map((k) => {
            const on = enabledKinds.has(k);
            const cnt = countsByKind[k];
            const meta = GRAPH_KIND_META[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => toggleKind(k)}
                onDoubleClick={() => soloKind(k)}
                title={`Click to toggle ${meta.label} · Double-click to isolate only ${meta.label}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold border cursor-pointer transition-opacity shrink-0 ${
                  on
                    ? 'bg-[var(--bg-card)] border-[var(--border-selected)] text-[var(--ink-primary)] shadow-2xs'
                    : 'bg-transparent border-[var(--border-warm)] text-[var(--ink-secondary)] opacity-50'
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                {meta.label}
                <span className="font-mono font-bold text-[10px]">{cnt}</span>
              </button>
            );
          })}

          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={() => setIncludeDynamicBridges((v) => !v)}
              className={`px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                includeDynamicBridges
                  ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
              }`}
              title="Toggle inferred Scripture bridges from shared Strong's roots, Thompson Chains, and Note co-citations"
            >
              Dynamic Bridges: {includeDynamicBridges ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => setShowSecondaryEdges((v) => !v)}
              className={`hidden sm:inline-flex px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                showSecondaryEdges
                  ? 'bg-[var(--bg-insight)] border-[var(--border-selected)] text-[var(--bronze-btn)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
              }`}
              title="Show secondary cross-links connecting outer nodes to each other"
            >
              Cross-Links: {showSecondaryEdges ? 'ON' : 'OFF'}
            </button>

            <input
              type="search"
              autoComplete="off"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter visible..."
              className="px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs w-28 sm:w-36"
            />
          </div>
        </div>
      </div>

      {/* ── MAIN WORKSPACE: Option A Interactive Canvas + Mini-Map | Option C Live Preview Drawer ── */}
      <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden relative">
        {/* Interactive Canvas */}
        <div
          ref={canvasRef}
          className={`flex-1 min-w-0 min-h-0 overflow-hidden relative select-none touch-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          style={{
            background:
              'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--bg-card) 85%, var(--bg-paper)) 0%, var(--bg-paper) 100%)',
          }}
          onMouseDown={(e) => {
            if (jumpOpen) setJumpOpen(false);
            if (e.button !== 0) return;
            setIsDragging(true);
            movedDuringDragRef.current = false;
            dragOriginRef.current = { x: e.clientX, y: e.clientY, camX: camRef.current.x, camY: camRef.current.y };
          }}
          onMouseMove={(e) => {
            if (!dragOriginRef.current) return;
            const dx = e.clientX - dragOriginRef.current.x;
            const dy = e.clientY - dragOriginRef.current.y;
            if (Math.hypot(dx, dy) > 4) movedDuringDragRef.current = true;
            setCam((prev) => ({
              ...prev,
              x: dragOriginRef.current!.camX + dx,
              y: dragOriginRef.current!.camY + dy,
            }));
          }}
          onMouseUp={() => {
            setIsDragging(false);
            dragOriginRef.current = null;
          }}
          onMouseLeave={() => {
            setIsDragging(false);
            dragOriginRef.current = null;
          }}
          onDoubleClick={(e) => {
            // Double-click canvas background to zoom in around cursor!
            if ((e.target as Element).closest('[data-graph-node="true"]')) return;
            const rect = e.currentTarget.getBoundingClientRect();
            zoomAtScreenPoint(e.clientX - rect.left, e.clientY - rect.top, 1.38);
          }}
          onTouchStart={(e) => {
            if (jumpOpen) setJumpOpen(false);
            const rect = e.currentTarget.getBoundingClientRect();
            if (e.touches.length === 2) {
              // True 2-finger pinch-to-zoom + midpoint pan!
              dragOriginRef.current = null;
              setIsDragging(false);
              movedDuringDragRef.current = true;
              const t1 = e.touches[0];
              const t2 = e.touches[1];
              const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
              const mx = (t1.clientX + t2.clientX) / 2 - rect.left;
              const my = (t1.clientY + t2.clientY) / 2 - rect.top;
              const c = camRef.current;
              pinchRef.current = {
                startDist: Math.max(10, dist),
                startScale: c.scale,
                anchorWx: (mx - c.x) / c.scale,
                anchorWy: (my - c.y) / c.scale,
              };
            } else if (e.touches.length === 1) {
              pinchRef.current = null;
              const t = e.touches[0];
              // Detect double-tap on background to zoom in
              const now = Date.now();
              if (
                !(e.target as Element).closest('[data-graph-node="true"]') &&
                now - lastTapRef.current.time < 300 &&
                Math.hypot(t.clientX - lastTapRef.current.x, t.clientY - lastTapRef.current.y) < 36
              ) {
                zoomAtScreenPoint(t.clientX - rect.left, t.clientY - rect.top, 1.45);
                lastTapRef.current = { time: 0, x: 0, y: 0 };
                return;
              }
              lastTapRef.current = { time: now, x: t.clientX, y: t.clientY };

              setIsDragging(true);
              movedDuringDragRef.current = false;
              dragOriginRef.current = {
                x: t.clientX,
                y: t.clientY,
                camX: camRef.current.x,
                camY: camRef.current.y,
              };
            }
          }}
          onTouchMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (e.touches.length === 2 && pinchRef.current) {
              const t1 = e.touches[0];
              const t2 = e.touches[1];
              const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
              const mx = (t1.clientX + t2.clientX) / 2 - rect.left;
              const my = (t1.clientY + t2.clientY) / 2 - rect.top;
              const p = pinchRef.current;
              const nextScale = clamp(p.startScale * (dist / p.startDist), MIN_SCALE, MAX_SCALE);
              setCam({
                scale: nextScale,
                x: mx - p.anchorWx * nextScale,
                y: my - p.anchorWy * nextScale,
              });
            } else if (e.touches.length === 1 && dragOriginRef.current) {
              const t = e.touches[0];
              const dx = t.clientX - dragOriginRef.current.x;
              const dy = t.clientY - dragOriginRef.current.y;
              if (Math.hypot(dx, dy) > 6) movedDuringDragRef.current = true;
              setCam((prev) => ({
                ...prev,
                x: dragOriginRef.current!.camX + dx,
                y: dragOriginRef.current!.camY + dy,
              }));
            }
          }}
          onTouchEnd={(e) => {
            if (e.touches.length < 2) pinchRef.current = null;
            if (e.touches.length === 0) {
              setIsDragging(false);
              dragOriginRef.current = null;
            } else if (e.touches.length === 1) {
              // Smooth handoff back to 1-finger pan after lifting second finger
              const t = e.touches[0];
              dragOriginRef.current = {
                x: t.clientX,
                y: t.clientY,
                camX: camRef.current.x,
                camY: camRef.current.y,
              };
            }
          }}
        >
          {/* World-space transformed SVG layer */}
          <div
            style={{
              width: layout.width,
              height: layout.height,
              transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})`,
              transformOrigin: '0 0',
              willChange: 'transform',
            }}
          >
            <svg width={layout.width} height={layout.height} className="block overflow-visible">
              {/* Subtle Constellation Concentric Orbit Guides */}
              {mode === 'Constellation' && (
                <g pointerEvents="none">
                  <ellipse
                    cx={layout.cx}
                    cy={layout.cy}
                    rx={layout.innerRadiusX}
                    ry={layout.innerRadiusY}
                    fill="none"
                    stroke="var(--border-selected)"
                    strokeOpacity={0.28}
                    strokeDasharray="6 6"
                    strokeWidth={1.3}
                  />
                  {layout.nodes.some((n) => n.ring >= 2) && (
                    <ellipse
                      cx={layout.cx}
                      cy={layout.cy}
                      rx={layout.outerRadiusX}
                      ry={layout.outerRadiusY}
                      fill="none"
                      stroke="var(--border-warm)"
                      strokeOpacity={0.55}
                      strokeDasharray="4 7"
                      strokeWidth={1.2}
                    />
                  )}
                  <text
                    x={layout.cx}
                    y={layout.cy - layout.innerRadiusY - 12}
                    textAnchor="middle"
                    fill="#2563EB"
                    fillOpacity={0.65}
                    fontSize="10"
                    fontWeight="800"
                    letterSpacing="1.2"
                  >
                    INNER ORBIT · DIRECT &amp; DYNAMIC SCRIPTURES
                  </text>
                </g>
              )}

              {/* Secondary Inter-Node Cross-Links (drawn beneath primary spokes) */}
              {visibleSecondaryEdges.map((edge) => {
                const a = placedById.get(edge.fromId);
                const b = placedById.get(edge.toId);
                if (!a || !b) return null;
                const highlight =
                  activeFocusId && (edge.fromId === activeFocusId || edge.toId === activeFocusId);
                const dim = activeFocusId && !highlight;
                const midX = (a.x + b.x) / 2 + (a.y - b.y) * 0.08;
                const midY = (a.y + b.y) / 2 + (b.x - a.x) * 0.08;
                return (
                  <path
                    key={edge.id}
                    d={`M ${a.x} ${a.y} Q ${midX} ${midY} ${b.x} ${b.y}`}
                    fill="none"
                    stroke={edge.color}
                    strokeOpacity={highlight ? 0.85 : dim ? 0.06 : 0.25}
                    strokeWidth={highlight ? 2.2 : 1.25}
                    strokeDasharray="4 4"
                    pointerEvents="none"
                  />
                );
              })}

              {/* Primary Edges (Center -> Top-level nodes, and Parent -> Expanded Sub-nodes) */}
              {layout.nodes.map((n) => {
                const parent = n.parentId ? placedById.get(n.parentId) : null;
                const sx = parent ? parent.x : layout.cx;
                const sy = parent ? parent.y : layout.cy;
                const isEmphasized = !connectedToActive || connectedToActive.has(n.id);
                const isDirectSelected = activeFocusId === n.id;

                const d =
                  mode === 'Hierarchy'
                    ? `M ${sx} ${sy} C ${sx} ${(sy + n.y) / 2}, ${n.x} ${(sy + n.y) / 2}, ${n.x} ${n.y}`
                    : `M ${sx} ${sy} Q ${(sx + n.x) / 2} ${sy + (n.y - sy) * 0.35}, ${n.x} ${n.y}`;

                return (
                  <path
                    key={`e-${n.id}`}
                    d={d}
                    fill="none"
                    stroke={n.tier === 'custom' ? '#D97706' : n.color}
                    strokeOpacity={isDirectSelected ? 0.95 : isEmphasized ? (n.tier === 'inferred' ? 0.42 : 0.56) : 0.12}
                    strokeWidth={isDirectSelected ? 3.2 : n.tier === 'custom' ? 2.5 : n.ring === 1 ? 2.1 : 1.5}
                    strokeDasharray={n.tier === 'inferred' ? '5 4' : undefined}
                    pointerEvents="none"
                  />
                );
              })}

              {/* Center Focused Medallion — ONLY clicking this circle opens the item outside the graph */}
              <g
                data-graph-node="true"
                className="cursor-pointer"
                onClick={() => {
                  if (movedDuringDragRef.current) return;
                  openEntityInWorkspace(focused);
                }}
              >
                <title>{`Click circle to open ${focused.label} in its workspace`}</title>
                <circle
                  cx={layout.cx}
                  cy={layout.cy}
                  r={76}
                  fill={focused.color}
                  fillOpacity={0.14}
                />
                <circle
                  cx={layout.cx}
                  cy={layout.cy}
                  r={68}
                  fill={focused.color}
                  stroke="#E7C67A"
                  strokeWidth={3.8}
                />
                <text
                  x={layout.cx}
                  y={layout.cy - 22}
                  textAnchor="middle"
                  fill="#FDE68A"
                  fontSize="9.5"
                  fontWeight="800"
                  letterSpacing="1"
                >
                  {GRAPH_KIND_META[focused.kind].badge}
                </text>
                <text
                  x={layout.cx}
                  y={layout.cy + 2}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="13.5"
                  fontWeight="800"
                >
                  {focused.label.length > 17 ? `${focused.label.slice(0, 16)}…` : focused.label}
                </text>
                <text
                  x={layout.cx}
                  y={layout.cy + 23}
                  textAnchor="middle"
                  fill="#FEF3C7"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  Click circle to open ↗
                </text>
              </g>

              {/* Zero-Overlap Connected Entity Cards */}
              {layout.nodes.map((n) => {
                const isSel = selectedNodeId === n.id;
                const isEmphasized = !connectedToActive || connectedToActive.has(n.id);
                const isExpanded = expandedParentIds.has(n.id);
                const maxLabelChars = n.w >= 200 ? 22 : 19;
                const maxSubChars = n.w >= 200 ? 26 : 22;
                const labelTxt =
                  n.label.length > maxLabelChars ? `${n.label.slice(0, maxLabelChars - 1)}…` : n.label;
                const subTxt =
                  n.sub.length > maxSubChars ? `${n.sub.slice(0, maxSubChars - 1)}…` : n.sub;

                return (
                  <g
                    key={n.id}
                    data-graph-node="true"
                    opacity={isEmphasized ? 1 : 0.3}
                    className="cursor-pointer transition-opacity"
                    onMouseEnter={() => setHoveredNodeId(n.id)}
                    onMouseLeave={() => setHoveredNodeId((prev) => (prev === n.id ? null : prev))}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (movedDuringDragRef.current) return;
                      setSelectedNodeId(n.id);
                      setInspectorOpen(true);
                      if (window.innerWidth < 1024) setMobileInspectorOpen(true);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (movedDuringDragRef.current) return;
                      focusOnNode(n);
                    }}
                  >
                    <title>{`${n.label} — ${n.sub}\nClick to preview · Double-click to re-center · Tap + to expand in place`}</title>

                    {/* Card Body */}
                    <rect
                      x={n.x - n.w / 2}
                      y={n.y - n.h / 2}
                      width={n.w}
                      height={n.h}
                      rx={12}
                      fill={isSel ? n.color : 'var(--bg-card)'}
                      stroke={isSel ? '#E7C67A' : n.tier === 'custom' ? '#D97706' : n.color}
                      strokeWidth={isSel ? 2.6 : n.tier === 'custom' ? 2.1 : 1.5}
                      strokeDasharray={n.tier === 'inferred' && !isSel ? '4 2.5' : undefined}
                    />
                    {/* Left Color Accent Bar */}
                    {!isSel && (
                      <rect
                        x={n.x - n.w / 2}
                        y={n.y - n.h / 2}
                        width={5}
                        height={n.h}
                        rx={2.5}
                        fill={n.color}
                      />
                    )}
                    {/* Title */}
                    <text
                      x={n.x - n.w / 2 + 13}
                      y={n.y - 3}
                      fill={isSel ? '#FFFFFF' : 'var(--ink-primary)'}
                      fontSize={n.h >= 46 ? '11.5' : '10.5'}
                      fontWeight="700"
                    >
                      {labelTxt}
                    </text>
                    {/* Subtitle / Relationship Badge */}
                    <text
                      x={n.x - n.w / 2 + 13}
                      y={n.y + 13}
                      fill={isSel ? '#FEF3C7' : n.color}
                      fontSize="9.5"
                      fontWeight="600"
                    >
                      {subTxt}
                    </text>

                    {/* In-Place Expand (+) / Collapse (-) Badge on top-level outer nodes */}
                    {!n.parentId && (
                      <g
                        onClick={(e) => {
                          e.stopPropagation();
                          if (movedDuringDragRef.current) return;
                          handleToggleExpandNode(n);
                        }}
                      >
                        <title>{isExpanded ? 'Collapse expanded neighbors' : 'Expand neighbors in place'}</title>
                        <circle
                          cx={n.x + n.w / 2 - 14}
                          cy={n.y}
                          r={10}
                          fill={isExpanded ? n.color : isSel ? 'rgba(255,255,255,0.22)' : 'var(--bg-insight)'}
                          stroke={isSel ? '#FFFFFF' : n.color}
                          strokeWidth={1.2}
                        />
                        <text
                          x={n.x + n.w / 2 - 14}
                          y={n.y + 4}
                          textAnchor="middle"
                          fill={isExpanded || isSel ? '#FFFFFF' : n.color}
                          fontSize="13"
                          fontWeight="800"
                        >
                          {expandingNodeId === n.id ? '…' : isExpanded ? '−' : '+'}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Floating Bottom-Left Zoom & Navigation HUD */}
          <div className="absolute left-3 bottom-3 z-20 flex flex-wrap items-center gap-1 px-2 py-1.5 rounded-xl bg-[var(--bg-card)]/95 backdrop-blur-xs border border-[var(--border-warm)] shadow-md text-xs">
            <button
              type="button"
              onClick={() => zoomAtScreenPoint(viewport.w / 2, viewport.h / 2, 1 / 1.22)}
              className="p-1 rounded hover:bg-[var(--bg-insight)] cursor-pointer"
              title="Zoom Out (-)"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono font-bold w-11 text-center text-[11px]">
              {Math.round(cam.scale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => zoomAtScreenPoint(viewport.w / 2, viewport.h / 2, 1.22)}
              className="p-1 rounded hover:bg-[var(--bg-insight)] cursor-pointer"
              title="Zoom In (+)"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitGraphToViewport()}
              className="pl-2 ml-0.5 border-l border-[var(--border-warm)] text-[11px] font-bold text-[var(--bronze-btn)] hover:underline flex items-center gap-1 cursor-pointer"
              title="Fit Entire Graph (0)"
            >
              <Maximize2 className="w-3 h-3" /> Fit All
            </button>
            <button
              type="button"
              onClick={() => centerOnWorldPoint(layout.cx, layout.cy, 0.9)}
              className="pl-2 ml-0.5 border-l border-[var(--border-warm)] text-[11px] font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] flex items-center gap-1 cursor-pointer"
              title="Center on Focused Medallion"
            >
              <Compass className="w-3 h-3" /> Center
            </button>
            <button
              type="button"
              onClick={() => setShowMiniMap((v) => !v)}
              className={`pl-2 ml-0.5 border-l border-[var(--border-warm)] text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                showMiniMap ? 'text-[var(--bronze-btn)]' : 'text-[var(--ink-secondary)]'
              }`}
              title="Toggle Interactive Mini-Map"
            >
              <MapIcon className="w-3 h-3" /> Map
            </button>
          </div>

          {/* Interactive Draggable Corner Mini-Map (Option A!) */}
          {showMiniMap && (
            <div
              className="absolute right-3 bottom-3 z-20 rounded-xl bg-[var(--bg-card)]/95 backdrop-blur-xs border border-[var(--border-selected)] shadow-lg p-1.5 select-none"
              style={{ width: MM_W + 14 }}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-1 pb-1 text-[9px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                <span>Mini-Map · Drag to Pan</span>
                <button
                  type="button"
                  onClick={() => setShowMiniMap(false)}
                  className="hover:text-[var(--ink-primary)] cursor-pointer"
                  aria-label="Hide mini-map"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <svg
                width={MM_W}
                height={MM_H}
                className="rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] cursor-crosshair block"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  miniMapDraggingRef.current = true;
                  panFromMiniMapPointer(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
                }}
                onMouseMove={(e) => {
                  if (!miniMapDraggingRef.current) return;
                  e.stopPropagation();
                  panFromMiniMapPointer(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
                }}
                onMouseUp={() => {
                  miniMapDraggingRef.current = false;
                }}
                onMouseLeave={() => {
                  miniMapDraggingRef.current = false;
                }}
                onTouchStart={(e) => {
                  if (e.touches.length === 1) {
                    e.stopPropagation();
                    panFromMiniMapPointer(
                      e.touches[0].clientX,
                      e.touches[0].clientY,
                      e.currentTarget.getBoundingClientRect()
                    );
                  }
                }}
                onTouchMove={(e) => {
                  if (e.touches.length === 1) {
                    e.stopPropagation();
                    panFromMiniMapPointer(
                      e.touches[0].clientX,
                      e.touches[0].clientY,
                      e.currentTarget.getBoundingClientRect()
                    );
                  }
                }}
              >
                {/* Nodes as crisp color dots */}
                {layout.nodes.map((n) => (
                  <circle
                    key={`mm-${n.id}`}
                    cx={mmOffX + n.x * mmScale}
                    cy={mmOffY + n.y * mmScale}
                    r={selectedNodeId === n.id ? 3.5 : 2.3}
                    fill={n.color}
                    fillOpacity={selectedNodeId === n.id ? 1 : 0.85}
                  />
                ))}
                {/* Center Medallion dot */}
                <circle
                  cx={mmOffX + layout.cx * mmScale}
                  cy={mmOffY + layout.cy * mmScale}
                  r={4.5}
                  fill={focused.color}
                  stroke="#E7C67A"
                  strokeWidth={1.2}
                />
                {/* Live Viewport Rectangle */}
                <rect
                  x={mmOffX + visWorldLeft * mmScale}
                  y={mmOffY + visWorldTop * mmScale}
                  width={Math.max(10, visWorldW * mmScale)}
                  height={Math.max(8, visWorldH * mmScale)}
                  rx={3}
                  fill="rgba(220, 38, 38, 0.08)"
                  stroke="#DC2626"
                  strokeWidth={1.4}
                  pointerEvents="none"
                />
              </svg>
            </div>
          )}

          {/* Subtle Gesture Hint Top-Left */}
          <div className="hidden md:flex absolute left-3 top-2.5 z-10 pointer-events-none items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--bg-card)]/85 border border-[var(--border-warm)] text-[10px] text-[var(--ink-secondary)]">
            <span>Tap node to preview · Double-click to re-center · Pinch/Scroll to zoom · Tap center circle to open</span>
          </div>
        </div>

        {/* ── OPTION C: COLLAPSIBLE LIVE NODE PREVIEW DRAWER (Desktop lg+) ── */}
        {inspectorOpen && (
          <aside className="hidden lg:flex w-[345px] xl:w-[375px] shrink-0 border-l border-[var(--border-warm)] bg-[var(--bg-inspector)] flex-col min-h-0 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between gap-2 shrink-0">
              <span className="text-xs font-bold text-[var(--ink-primary)] truncate">
                {inspectedItem ? 'Node Preview' : 'Center Study Preview'}
              </span>
              <div className="flex items-center gap-1.5">
                {inspectedItem && (
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    className="text-[11px] font-semibold text-[var(--bronze-btn)] hover:underline cursor-pointer"
                  >
                    Show Center
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInspectorOpen(false)}
                  className="p-1 rounded-lg hover:bg-[var(--bg-card)] text-[var(--ink-secondary)] cursor-pointer"
                  aria-label="Hide Preview Panel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5 safe-bottom-scroll">
              {renderInspectorContent()}
            </div>
          </aside>
        )}

        {/* ── OPTION C: MOBILE SLIDE-UP LIVE PREVIEW SHEET (< lg) ── */}
        {mobileInspectorOpen && (
          <>
            <div
              className="lg:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]"
              onClick={() => setMobileInspectorOpen(false)}
            />
            <div className="lg:hidden fixed inset-x-0 bottom-0 max-h-[75dvh] z-50 rounded-t-2xl bg-[var(--bg-inspector)] border-t border-[var(--border-selected)] shadow-2xl flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between gap-2 shrink-0">
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  {inspectedItem ? `Preview · ${inspectedItem.label}` : `Center · ${focused.label}`}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileInspectorOpen(false)}
                  className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] cursor-pointer"
                  aria-label="Close Preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3.5 safe-bottom-scroll">
                {renderInspectorContent()}
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── NATIVE <dialog>: "+ LINK CUSTOM CONNECTION" (Saved Locally & Synced to Google Drive) ── */}
      <dialog ref={linkDialogRef} aria-labelledby="add-custom-link-title">
        <form onSubmit={handleSaveCustomLink} className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="add-custom-link-title" className="font-serif-editorial text-xl font-bold flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[var(--bronze-btn)]" /> Add Custom Knowledge Graph Link
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                Connect any two Scriptures, Topics, Notes, People, Places, Lexicon words, or Book Overviews. Saved locally &amp; encrypted to your Google Drive sync.
              </p>
            </div>
            <button
              type="button"
              onClick={() => linkDialogRef.current?.close()}
              aria-label="Close dialog"
              className="p-1 rounded-lg hover:bg-[var(--bg-toolbar)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-2.5 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-warm)] text-xs">
            <span className="text-[10px] font-bold uppercase text-[var(--ink-secondary)] block">From</span>
            <span className="font-bold text-[var(--ink-primary)]">{linkFromNode.label}</span>{' '}
            <span className="text-[var(--ink-secondary)]">({GRAPH_KIND_META[linkFromNode.kind].badge})</span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[var(--ink-secondary)]">
              Connect To (Search any verse e.g. &ldquo;Prov 25:2&rdquo;, person, topic, note, or Strong&apos;s H#/G#)
            </label>
            <input
              type="text"
              autoComplete="off"
              value={linkTargetQuery}
              onChange={(e) => {
                setLinkTargetQuery(e.target.value);
                setLinkSelectedTarget(null);
              }}
              placeholder="Type Proverbs 25:2, Moses, Faith, H5641..."
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs focus:outline-none focus:border-[var(--bronze-btn)]"
            />

            {linkSelectedTarget ? (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700 flex items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-emerald-900 dark:text-emerald-200">{linkSelectedTarget.label}</span>{' '}
                  <span className="text-[11px] text-emerald-700 dark:text-emerald-400">({linkSelectedTarget.sub})</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLinkSelectedTarget(null)}
                  className="text-[11px] font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline"
                >
                  Change
                </button>
              </div>
            ) : (
              linkTargetHits.length > 0 && (
                <div className="max-h-44 overflow-y-auto rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] p-1 space-y-0.5">
                  {linkTargetHits.map((h) => (
                    <button
                      key={makeNodeId(h.ref.kind, h.ref.targetId, h.ref.studyTab)}
                      type="button"
                      onClick={() => {
                        setLinkSelectedTarget(h.ref);
                        setLinkTargetQuery(h.ref.label);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-insight)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{h.ref.label}</div>
                        <div className="text-[10px] text-[var(--ink-secondary)] truncate">{h.ref.sub}</div>
                      </div>
                      <span
                        className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded text-white shrink-0"
                        style={{ backgroundColor: h.ref.color }}
                      >
                        {GRAPH_KIND_META[h.ref.kind].badge}
                      </span>
                    </button>
                  ))}
                </div>
              )
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[var(--ink-secondary)]">Relationship Type</label>
            <div className="flex flex-wrap gap-1.5">
              {CUSTOM_RELATIONSHIP_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLinkRelType(opt.id)}
                  title={opt.hint}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${
                    linkRelType === opt.id
                      ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                      : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[var(--ink-secondary)]">
              Study Note / Reason (Optional)
            </label>
            <textarea
              rows={2}
              value={linkNote}
              onChange={(e) => setLinkNote(e.target.value)}
              placeholder="Why do these two passages or concepts connect?"
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs focus:outline-none focus:border-[var(--bronze-btn)]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-warm)]">
            <button
              type="button"
              onClick={() => linkDialogRef.current?.close()}
              className="px-3.5 py-2 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!linkSelectedTarget || savingLink}
              className="px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold disabled:opacity-45 cursor-pointer"
            >
              {savingLink ? 'Saving…' : 'Save Custom Link'}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
};
