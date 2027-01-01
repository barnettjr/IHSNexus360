import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Crown,
  Hash,
  Layers,
  MapPin,
  Minus,
  Pin,
  Plus,
  Printer,
  Sparkles,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { BOOK_CHRONOLOGY, extractScriptureReferences, formatCanonicalRef } from '../data/books';
import type {
  BiblicalEvent,
  BiblicalPerson,
  BiblicalPlace,
  BiblicalTopic,
  PersonalNote,
  SynchronologyEntry,
  SynchronologyStreamId,
} from '../types/models';
import { loadPeople, loadPlaces, loadTimelineEvents } from '../engines/dataLoader';
import {
  DANIEL_KINGDOM_STYLE,
  STREAM_BY_ID,
  SYNCHRONOLOGY_ERA_PRESETS,
  SYNCHRONOLOGY_STREAMS,
  formatDateBasisLabel,
  formatYearRange,
  formatYearShort,
  getSynchronologySnapshotForYear,
  getYearBounds,
  isSynchronologyEntryActiveAtYear,
  loadSynchronologyEntries,
  type ChronologyMode,
} from '../engines/synchronologyEngine';
import { compileSearchQuery, scoreTextField } from '../engines/searchRanking';
import { printStudyDocument } from '../engines/printHelper';

export interface TimelineJumpTarget {
  year: number;
  syncId?: string;
  eventId?: string;
  nonce: number;
}

interface TimelineWorkspaceProps {
  selectedEventId: string;
  jumpTarget?: TimelineJumpTarget | null;
  notes: PersonalNote[];
  topics: BiblicalTopic[];
  onSelectEvent: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenPerson: (personId: string) => void;
  onOpenPlace: (placeId: string) => void;
  onOpenNote: (noteId: string) => void;
  onOpenTopic: (topicId: string) => void;
  onCreateEvent: (ev: Omit<BiblicalEvent, 'id' | 'isUserCreated'>) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
  onAskLocalAI: (prompt: string) => void;
}

const DANIEL_BANDS: Array<{
  label: string;
  kingdom: NonNullable<SynchronologyEntry['danielKingdom']>;
  start: number;
  end: number;
}> = [
  { label: 'Gold · Babylon', kingdom: 'Gold · Babylon', start: -605, end: -539 },
  { label: 'Silver · Medo-Persia', kingdom: 'Silver · Medo-Persia', start: -539, end: -331 },
  { label: 'Bronze · Greece', kingdom: 'Bronze · Greece', start: -331, end: -63 },
  { label: 'Iron · Rome', kingdom: 'Iron · Rome', start: -63, end: 100 },
];

const CATEGORIES = [
  'ALL',
  'Creation',
  'Patriarchs',
  'Exodus',
  'Judges',
  'Kingdom',
  'Prophecy',
  'Exile',
  'Intertestamental',
  'Gospels',
  'Early Church',
  'Personal',
];

function categoryColor(cat: string): string {
  switch (cat) {
    case 'Creation': return '#388570';
    case 'Patriarchs': return '#B87A29';
    case 'Exodus': return '#C75C33';
    case 'Judges': return '#A37038';
    case 'Kingdom': return '#8F52AD';
    case 'Prophecy': return '#4275BD';
    case 'Exile': return '#9E5747';
    case 'Intertestamental': return '#736E61';
    case 'Gospels': return '#C2801F';
    case 'Early Church': return '#2E80AD';
    case 'Personal': return '#1F8A5B';
    default: return '#8E622B';
  }
}

function choosePresetForYear(year: number): string {
  if (year >= -35) return 'gospels_church';
  if (year >= -455) return 'intertestamental';
  if (year >= -780) return 'prophets_exile';
  if (year >= -1055) return 'monarchy';
  if (year >= -1575) return 'exodus_judges';
  if (year >= -2450) return 'patriarchs';
  return 'creation';
}

export const TimelineView: React.FC<TimelineWorkspaceProps> = ({
  selectedEventId,
  jumpTarget,
  notes,
  topics,
  onSelectEvent,
  onNavigateVerse,
  onOpenPerson,
  onOpenPlace,
  onOpenNote,
  onOpenTopic,
  onCreateEvent,
  onDeleteEvent,
  onAskLocalAI,
}) => {
  const [viewMode, setViewMode] = useState<'stream' | 'track'>('stream');
  const [chronoMode, setChronoMode] = useState<ChronologyMode>('historical');
  const [showDanielOverlay, setShowDanielOverlay] = useState<boolean>(true);
  const [eraPresetId, setEraPresetId] = useState<string>(() =>
    jumpTarget ? choosePresetForYear(jumpTarget.year) : 'monarchy'
  );
  const [enabledStreams, setEnabledStreams] = useState<Set<SynchronologyStreamId>>(
    () => new Set(SYNCHRONOLOGY_STREAMS.map((s) => s.id))
  );
  const [scrubberYear, setScrubberYear] = useState<number>(() => jumpTarget?.year ?? -740);
  const [focusedEntryId, setFocusedEntryId] = useState<string>(() => jumpTarget?.syncId || 'prp-isaiah');
  const lastAppliedJumpNonceRef = useRef<number | null>(null);

  const [syncEntries, setSyncEntries] = useState<SynchronologyEntry[]>([]);
  const [trackEvents, setTrackEvents] = useState<BiblicalEvent[]>([]);
  const [peopleList, setPeopleList] = useState<BiblicalPerson[]>([]);
  const [placesList, setPlacesList] = useState<BiblicalPlace[]>([]);

  const [streamZoom, setStreamZoom] = useState<number>(1.35);
  const [chartHeightMode, setChartHeightMode] = useState<'normal' | 'tall' | 'compact'>('normal');
  const [trackZoom, setTrackZoom] = useState<number>(1.8);
  const [category, setCategory] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');

  const streamScrollRef = useRef<HTMLDivElement>(null);
  const trackScrollRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Custom Pin / Event modal form state
  const [newTitle, setNewTitle] = useState('');
  const [newYear, setNewYear] = useState(-586);
  const [newEndYear, setNewEndYear] = useState('');
  const [newStream, setNewStream] = useState<SynchronologyStreamId>('personal');
  const [newCat, setNewCat] = useState('Personal');
  const [newRefsText, setNewRefsText] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const reloadAll = async () => {
    const [syn, evs] = await Promise.all([loadSynchronologyEntries(), loadTimelineEvents()]);
    setSyncEntries(syn);
    setTrackEvents(evs);
  };

  useEffect(() => {
    reloadAll();
    loadPeople().then(setPeopleList);
    loadPlaces().then(setPlacesList);
    const onSynced = () => {
      reloadAll();
    };
    window.addEventListener('ihs-userdb-synced', onSynced);
    return () => window.removeEventListener('ihs-userdb-synced', onSynced);
  }, []);

  // Apply deep-link jump targets cleanly from Bible Reader, People, Places, or Knowledge Graph!
  useEffect(() => {
    if (!jumpTarget || syncEntries.length === 0) return;
    if (lastAppliedJumpNonceRef.current === jumpTarget.nonce) return;

    // Wait briefly if an eventId was supplied and trackEvents haven't finished loading yet
    if (jumpTarget.eventId && trackEvents.length === 0) return;

    lastAppliedJumpNonceRef.current = jumpTarget.nonce;
    const yr = jumpTarget.year;
    setViewMode('stream');
    setSearch('');
    setEraPresetId(choosePresetForYear(yr));
    setScrubberYear(yr);

    // 1. Exact synchronology ID match (e.g. clicking an Empire, Contemporary, or Custom Pin)
    if (jumpTarget.syncId) {
      const exact = syncEntries.find((e) => e.id === jumpTarget.syncId);
      if (exact) {
        setEnabledStreams((prev) => (prev.has(exact.stream) ? prev : new Set([...prev, exact.stream])));
        setFocusedEntryId(exact.id);
        return;
      }
    }

    // 2. Match against a clicked Event Track item (shared keyVerses / title tokens at that year!)
    const snap = getSynchronologySnapshotForYear(yr, chronoMode, syncEntries, 15);
    const evObj = jumpTarget.eventId ? trackEvents.find((e) => e.id === jumpTarget.eventId) : undefined;
    if (evObj && snap.length > 0) {
      const evVerses = new Set(evObj.keyVerses || []);
      const evWords = new Set(
        evObj.title
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 4)
      );
      let best = snap[0];
      let bestScore = -1;
      for (const cand of snap) {
        let sc = 0;
        for (const v of cand.keyVerses) if (evVerses.has(v)) sc += 30;
        const cTitle = `${cand.title} ${cand.description}`.toLowerCase();
        for (const w of evWords) if (cTitle.includes(w)) sc += 12;
        const b = getYearBounds(cand, chronoMode);
        sc -= Math.min(20, (b.end - b.start) / 20);
        if (sc > bestScore) {
          bestScore = sc;
          best = cand;
        }
      }
      setEnabledStreams((prev) => (prev.has(best.stream) ? prev : new Set([...prev, best.stream])));
      setFocusedEntryId(best.id);
      return;
    }

    // 3. Fallback: pick the most specific active entry at `yr`
    if (snap.length > 0) {
      setFocusedEntryId(snap[0].id);
    } else {
      const nearest = [...syncEntries].sort((a, b) => {
        const ma = (getYearBounds(a, chronoMode).start + getYearBounds(a, chronoMode).end) / 2;
        const mb = (getYearBounds(b, chronoMode).start + getYearBounds(b, chronoMode).end) / 2;
        return Math.abs(ma - yr) - Math.abs(mb - yr);
      })[0];
      if (nearest) setFocusedEntryId(nearest.id);
    }
  }, [jumpTarget, syncEntries, trackEvents, chronoMode]);

  // Also center scrubber if a custom pin was selected directly without jumpTarget
  useEffect(() => {
    if (jumpTarget || !selectedEventId || syncEntries.length === 0) return;
    const match = syncEntries.find((e) => e.id === selectedEventId);
    if (match) {
      setFocusedEntryId(match.id);
      const b = getYearBounds(match, chronoMode);
      const mid = Math.round((b.start + b.end) / 2);
      setScrubberYear(mid);
      setEraPresetId(choosePresetForYear(mid));
    }
  }, [selectedEventId, syncEntries.length]);

  const peopleById = useMemo(() => new Map(peopleList.map((p) => [p.id, p])), [peopleList]);

  const peopleByLowerName = useMemo(() => {
    const map = new Map<string, BiblicalPerson>();
    for (const p of peopleList) {
      map.set(p.name.toLowerCase(), p);
    }
    return map;
  }, [peopleList]);

  const placesByLowerName = useMemo(() => {
    const map = new Map<string, BiblicalPlace>();
    for (const pl of placesList) {
      const k = pl.name.split('(')[0].trim().toLowerCase();
      if (!map.has(k)) map.set(k, pl);
      map.set(pl.name.toLowerCase(), pl);
    }
    return map;
  }, [placesList]);

  const activePreset = useMemo(
    () => SYNCHRONOLOGY_ERA_PRESETS.find((p) => p.id === eraPresetId) || SYNCHRONOLOGY_ERA_PRESETS[0],
    [eraPresetId]
  );

  // Filtered Synchronology Entries (search across title, subtitle, description, people, places, danielKingdom, dates)
  const searchFilteredSync = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return syncEntries;
    const scored: Array<{ score: number; entry: SynchronologyEntry }> = [];
    for (const entry of syncEntries) {
      const hay = [
        entry.title,
        entry.subtitle || '',
        entry.era,
        entry.danielKingdom || '',
        entry.people.join(' '),
        entry.places.join(' '),
        formatYearRange(entry.historicalStart, entry.historicalEnd),
        formatYearRange(entry.ussherStart, entry.ussherEnd),
      ].join(' ');
      const primarySc = scoreTextField(hay, compiled);
      const descSc = primarySc < 400 ? scoreTextField(entry.description, compiled, { exact: 420, startWord: 360, prefix: 320, word: 280, wordPrefix: 220, allTokens: 200, substring: 110 }) : 0;
      const best = Math.max(primarySc, descSc);
      if (best > 0) scored.push({ score: best, entry });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.entry);
  }, [syncEntries, search]);

  // If user searches in Stream mode and top result is outside the active window, jump smoothly to Full view or its era
  useEffect(() => {
    if (viewMode !== 'stream' || !search.trim() || searchFilteredSync.length === 0) return;
    const top = searchFilteredSync[0];
    setFocusedEntryId(top.id);
    const b = getYearBounds(top, chronoMode);
    const mid = Math.round((b.start + b.end) / 2);
    setScrubberYear(mid);
    if (mid < activePreset.startYear || mid > activePreset.endYear) {
      setEraPresetId(choosePresetForYear(mid));
    }
  }, [search]);

  // Compute Stream of Time canvas geometry
  const winStart = activePreset.startYear;
  const winEnd = activePreset.endYear;
  const winSpan = Math.max(40, winEnd - winStart);
  const canvasWidth = Math.round(Math.max(1050, 1380 * streamZoom));
  const PAD_X = 48;
  const plotW = canvasWidth - PAD_X * 2;
  const yearToX = (yr: number) => PAD_X + ((yr - winStart) / winSpan) * plotW;
  const xToYear = (x: number) => Math.round(winStart + ((x - PAD_X) / plotW) * winSpan);

  // Adaptive ruler ticks for the current era window & zoom
  const rulerTicks = useMemo(() => {
    const pxPerYear = plotW / winSpan;
    const rawStep = 95 / Math.max(0.05, pxPerYear);
    const niceSteps = [5, 10, 20, 25, 50, 100, 200, 250, 500];
    const step = niceSteps.find((s) => s >= rawStep) || 500;
    const first = Math.ceil(winStart / step) * step;
    const ticks: number[] = [];
    for (let y = first; y <= winEnd; y += step) {
      ticks.push(y);
    }
    return ticks;
  }, [winStart, winEnd, winSpan, plotW]);

  const RULER_H = showDanielOverlay ? 58 : 34;
  const BAR_H = 26;
  const BAR_GAP = 6;
  const LANE_PAD_Y = 8;

  // Sub-row packing algorithm with TRUE chronological bar geometry:
  // Bars NEVER stretch their solid duration box past their real start/end years!
  // Short spans & point milestones render a true-scale duration bar or diamond at exact [x1..x2]
  // plus a crisp floating callout label (automatically flipping left near the right canvas edge).
  interface PlacedBar {
    entry: SynchronologyEntry;
    trueX: number;
    trueW: number;
    isPoint: boolean;
    mode: 'pill' | 'callout';
    labelSide: 'inside' | 'right' | 'left';
    labelX: number;
    labelW: number;
    hitX: number;
    hitW: number;
    row: number;
    startYear: number;
    endYear: number;
  }
  interface PackedLane {
    meta: (typeof SYNCHRONOLOGY_STREAMS)[number];
    yTop: number;
    height: number;
    bars: PlacedBar[];
  }

  const activePointTolerance = winSpan <= 200 ? 2 : 5;

  const { packedLanes, totalSvgHeight } = useMemo(() => {
    const lanes: PackedLane[] = [];
    let curY = RULER_H;
    const MIN_PILL_W = 86;

    for (const streamMeta of SYNCHRONOLOGY_STREAMS) {
      if (!enabledStreams.has(streamMeta.id)) continue;

      const laneEntries = searchFilteredSync
        .filter((e) => {
          if (e.stream !== streamMeta.id) return false;
          const b = getYearBounds(e, chronoMode);
          return b.end >= winStart && b.start <= winEnd;
        })
        .sort((a, b) => {
          const ba = getYearBounds(a, chronoMode);
          const bb = getYearBounds(b, chronoMode);
          return ba.start - bb.start || (bb.end - bb.start) - (ba.end - ba.start);
        });

      // Keep the Personal Study Pins lane visible when enabled even if empty (encourages pinning!),
      // and hide historical lanes only if zero entries overlap the current window (e.g., Patriarchs in Gospels era)
      if (laneEntries.length === 0 && streamMeta.id !== 'personal') continue;

      const rowIntervals: Array<Array<[number, number]>> = [];
      const bars: PlacedBar[] = [];

      for (const entry of laneEntries) {
        const b = getYearBounds(entry, chronoMode);
        const clampedStart = Math.max(winStart, b.start);
        const clampedEnd = Math.min(winEnd, b.end);
        const x1 = yearToX(clampedStart);
        const x2 = yearToX(clampedEnd);
        const rawSpanW = Math.max(0, x2 - x1);
        const isPoint = b.end - b.start <= 4;
        const canBePill = !isPoint && rawSpanW >= MIN_PILL_W;

        let mode: 'pill' | 'callout';
        let trueX: number;
        let trueW: number;
        let labelSide: 'inside' | 'right' | 'left';
        let labelX: number;
        let labelW: number;
        let packLeft: number;
        let packRight: number;

        if (canBePill) {
          mode = 'pill';
          trueX = x1;
          trueW = rawSpanW;
          labelSide = 'inside';
          labelX = x1 + 11;
          labelW = Math.max(24, rawSpanW - 18);
          packLeft = x1;
          packRight = x1 + rawSpanW;
        } else {
          mode = 'callout';
          const isDiamond = isPoint || rawSpanW < 6;
          const cx = (x1 + x2) / 2;
          const markerLeft = isDiamond ? cx - 6 : x1;
          const markerRight = isDiamond ? cx + 6 : x1 + rawSpanW;
          trueX = isDiamond ? cx : x1;
          trueW = isDiamond ? 0 : rawSpanW;

          const titleLen = entry.title.length + (entry.isUserCreated ? 2 : 0);
          const desiredLabelW = Math.min(185, Math.max(72, titleLen * 5.9 + 8));

          if (markerRight + 6 + desiredLabelW <= canvasWidth - 10) {
            labelSide = 'right';
            labelX = markerRight + 6;
            labelW = Math.min(desiredLabelW, Math.max(54, canvasWidth - 10 - labelX));
            packLeft = markerLeft;
            packRight = labelX + labelW;
          } else {
            labelSide = 'left';
            labelX = markerLeft - 6;
            labelW = Math.min(desiredLabelW, Math.max(54, labelX - 8));
            packLeft = Math.max(4, labelX - labelW);
            packRight = markerRight;
          }
        }

        let chosenRow = -1;
        for (let r = 0; r < rowIntervals.length; r++) {
          const collides = rowIntervals[r].some(([l, ri]) => !(packRight + 8 <= l || packLeft >= ri + 8));
          if (!collides) {
            chosenRow = r;
            break;
          }
        }
        if (chosenRow === -1) {
          chosenRow = rowIntervals.length;
          rowIntervals.push([]);
        }
        rowIntervals[chosenRow].push([packLeft, packRight]);

        bars.push({
          entry,
          trueX,
          trueW,
          isPoint,
          mode,
          labelSide,
          labelX,
          labelW,
          hitX: packLeft,
          hitW: Math.max(16, packRight - packLeft),
          row: chosenRow,
          startYear: b.start,
          endYear: b.end,
        });
      }

      const rowCount = Math.max(1, rowIntervals.length);
      const height = LANE_PAD_Y * 2 + rowCount * BAR_H + (rowCount - 1) * BAR_GAP;
      lanes.push({ meta: streamMeta, yTop: curY, height, bars });
      curY += height;
    }

    return { packedLanes: lanes, totalSvgHeight: curY + 14 };
  }, [searchFilteredSync, enabledStreams, chronoMode, winStart, winEnd, canvasWidth, RULER_H]);

  const allSnapshotAtScrubber = useMemo(
    () => getSynchronologySnapshotForYear(scrubberYear, chronoMode, syncEntries, activePointTolerance),
    [scrubberYear, chronoMode, syncEntries, activePointTolerance]
  );

  const snapshotAtScrubber = useMemo(
    () => allSnapshotAtScrubber.filter((e) => enabledStreams.has(e.stream)),
    [allSnapshotAtScrubber, enabledStreams]
  );

  const hiddenSnapshotCount = allSnapshotAtScrubber.length - snapshotAtScrubber.length;

  const focusedEntry = useMemo(() => {
    return (
      syncEntries.find((e) => e.id === focusedEntryId) ||
      snapshotAtScrubber[0] ||
      allSnapshotAtScrubber[0] ||
      syncEntries[0] ||
      null
    );
  }, [syncEntries, focusedEntryId, snapshotAtScrubber, allSnapshotAtScrubber]);

  // Personal Notes whose linked Scriptures belong to the scrubber's century or focused entry's verses!
  const eraNotes = useMemo(() => {
    const focusedVerses = new Set(focusedEntry?.keyVerses || []);
    return notes
      .filter((n) => {
        if (n.linkedRefs.some((r) => focusedVerses.has(r))) return true;
        return n.linkedRefs.some((r) => {
          const bk = r.split('.')[0];
          const anchor = BOOK_CHRONOLOGY[bk]?.anchorYear;
          return anchor !== undefined && Math.abs(anchor - scrubberYear) <= 85;
        });
      })
      .slice(0, 6);
  }, [notes, focusedEntry, scrubberYear]);

  // Matching Thompson Chain Topics for the focused synchronology entry
  const matchedTopics = useMemo(() => {
    if (!focusedEntry) return [];
    const vSet = new Set(focusedEntry.keyVerses);
    const kwSet = new Set((focusedEntry.topicKeywords || []).map((k) => k.toLowerCase()));
    const byVerse = topics.filter((t) => t.keyVerses.some((v) => vSet.has(v)));
    const byName = topics.filter((t) => kwSet.has(t.name.toLowerCase()) && !byVerse.some((x) => x.id === t.id));
    return [...byName, ...byVerse].slice(0, 8);
  }, [focusedEntry, topics]);

  // Smoothly scroll Stream of Time horizontally to keep scrubber crosshair centered when jumping presets/years
  const scrollScrubberIntoView = (yr: number) => {
    const el = streamScrollRef.current;
    if (!el) return;
    const x = yearToX(yr);
    el.scrollTo({ left: Math.max(0, x - el.clientWidth / 2), behavior: 'smooth' });
  };

  useEffect(() => {
    if (viewMode !== 'stream') return;
    const raf = requestAnimationFrame(() => scrollScrubberIntoView(scrubberYear));
    return () => cancelAnimationFrame(raf);
  }, [eraPresetId, streamZoom, viewMode, jumpTarget?.nonce, syncEntries.length]);

  const toggleStream = (id: SynchronologyStreamId) => {
    setEnabledStreams((prev) => {
      const next = new Set(prev);
      if (next.has(id) && next.size > 1) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Sync the focused left-panel record whenever the user drags the slider, clicks the ruler, or nudges the year!
  const handleScrubberYearChange = (rawYear: number) => {
    const nextYear = Math.max(winStart, Math.min(winEnd, rawYear));
    setScrubberYear(nextYear);

    // Keep current selection ONLY if it is genuinely active at `nextYear` (same predicate as SVG & Snapshot!)
    if (focusedEntry && isSynchronologyEntryActiveAtYear(focusedEntry, nextYear, chronoMode, activePointTolerance)) {
      return;
    }

    const snap = getSynchronologySnapshotForYear(nextYear, chronoMode, syncEntries, activePointTolerance);
    const visibleSnap = snap.filter((e) => enabledStreams.has(e.stream));
    const pick = visibleSnap[0] || snap[0];
    if (pick) {
      setFocusedEntryId(pick.id);
    } else if (syncEntries.length > 0) {
      // Sparse gap (e.g. 2900 BC): snap selection to nearest active visible entry in this window
      const nearest = [...syncEntries]
        .filter((e) => enabledStreams.has(e.stream))
        .sort((a, b) => {
          const ba = getYearBounds(a, chronoMode);
          const bb = getYearBounds(b, chronoMode);
          const da = nextYear < ba.start ? ba.start - nextYear : nextYear > ba.end ? nextYear - ba.end : 0;
          const db = nextYear < bb.start ? bb.start - nextYear : nextYear > bb.end ? nextYear - bb.end : 0;
          return da - db;
        })[0];
      if (nearest) setFocusedEntryId(nearest.id);
    }
  };

  // Preserve the currently selected item when switching eras (especially "All Eras"!) if it exists in the new era window.
  const handleSelectEraPreset = (preset: (typeof SYNCHRONOLOGY_ERA_PRESETS)[number]) => {
    setEraPresetId(preset.id);
    if (focusedEntry) {
      const b = getYearBounds(focusedEntry, chronoMode);
      const overlapsWindow = b.end >= preset.startYear && b.start <= preset.endYear;
      if (overlapsWindow) {
        // Keep the selected item AND keep/clamp the scrubber year inside both the item and the new era window!
        const minOk = Math.max(preset.startYear, b.start);
        const maxOk = Math.min(preset.endYear, b.end);
        const nextYr =
          scrubberYear >= minOk && scrubberYear <= maxOk
            ? scrubberYear
            : Math.round((minOk + maxOk) / 2);
        setScrubberYear(nextYr);
        return;
      }
    }
    // Selected item does NOT exist in the new era window -> move to the preset's focal year & top active record
    setScrubberYear(preset.defaultFocusYear);
    const snap = getSynchronologySnapshotForYear(preset.defaultFocusYear, chronoMode, syncEntries, 18);
    const visibleSnap = snap.filter((e) => enabledStreams.has(e.stream));
    const pick = visibleSnap[0] || snap[0];
    if (pick) setFocusedEntryId(pick.id);
  };

  // =========================================================================
  // CHRONOLOGICAL TRACK MODE (Preserved & Enriched with Custom Pins)
  // =========================================================================
  const { trackFiltered, trackRelevanceOrdered } = useMemo(() => {
    const compiled = compileSearchQuery(search);
    const catFiltered = trackEvents.filter((ev) => category === 'ALL' || ev.category.toLowerCase() === category.toLowerCase());
    if (!compiled.folded) return { trackFiltered: catFiltered, trackRelevanceOrdered: catFiltered };
    const scored: Array<{ score: number; ev: BiblicalEvent }> = [];
    for (const ev of catFiltered) {
      const titleSc = scoreTextField(ev.title, compiled);
      const dateSc = scoreTextField(ev.dateDisplay, compiled, {
        exact: 920, startWord: 820, prefix: 740, word: 660, wordPrefix: 500, allTokens: 460, substring: 260,
      });
      const descSc =
        Math.max(titleSc, dateSc) < 660
          ? scoreTextField(ev.description, compiled, {
              exact: 480, startWord: 420, prefix: 360, word: 320, wordPrefix: 220, allTokens: 240, substring: 110,
            })
          : 0;
      const best = Math.max(titleSc, dateSc, descSc);
      if (best > 0) scored.push({ score: best, ev });
    }
    const rel = [...scored].sort((a, b) => b.score - a.score || a.ev.yearNumeric - b.ev.yearNumeric).map((x) => x.ev);
    return { trackFiltered: scored.map((x) => x.ev), trackRelevanceOrdered: rel };
  }, [trackEvents, category, search]);

  const activeTrackEvent = trackFiltered.find((e) => e.id === selectedEventId) || trackRelevanceOrdered[0] || trackFiltered[0];
  const trackMinY = -4100;
  const trackMaxY = 150;
  const trackWidth = Math.max(1200, 1500 * trackZoom);
  const trackXPos = (yr: number) => 80 + ((Math.min(trackMaxY, Math.max(trackMinY, yr)) - trackMinY) / (trackMaxY - trackMinY)) * (trackWidth - 160);
  const activeTrackIdx = activeTrackEvent ? trackFiltered.findIndex((e) => e.id === activeTrackEvent.id) : -1;

  useEffect(() => {
    if (viewMode !== 'track' || !activeTrackEvent || !trackScrollRef.current) return;
    const x = trackXPos(activeTrackEvent.yearNumeric);
    trackScrollRef.current.scrollTo({ left: Math.max(0, x - trackScrollRef.current.clientWidth / 2), behavior: 'smooth' });
  }, [activeTrackEvent?.id, trackZoom, viewMode]);

  const trackTickStep = trackZoom >= 7 ? 25 : trackZoom >= 4 ? 50 : trackZoom >= 2.2 ? 100 : trackZoom >= 1.2 ? 250 : 500;
  const trackTickYears = useMemo(() => {
    const arr: number[] = [];
    for (let y = -4000; y <= 100; y += trackTickStep) arr.push(y);
    return arr;
  }, [trackTickStep]);

  const trackEraBands = [
    { label: 'Primeval', startY: -4100, endY: -2150, color: '#388570' },
    { label: 'Patriarchs', startY: -2150, endY: -1500, color: '#B87A29' },
    { label: 'Exodus & Judges', startY: -1500, endY: -1050, color: '#C75C33' },
    { label: 'Kingdom & Prophets', startY: -1050, endY: -600, color: '#8F52AD' },
    { label: 'Exile & Return', startY: -600, endY: -400, color: '#9E5747' },
    { label: 'Intertestamental', startY: -400, endY: -10, color: '#736E61' },
    { label: 'Gospels & Early Church', startY: -10, endY: 150, color: '#2E80AD' },
  ];

  const handlePrintTimeline = () => {
    if (viewMode === 'stream') {
      const modeLabel = chronoMode === 'ussher' ? 'Adams / Ussher Chronology' : 'Standard Historical Chronology';
      printStudyDocument({
        title: `Stream of Time — Synchronological Snapshot (${formatYearShort(scrubberYear)})`,
        subtitle: `${modeLabel} · ${activePreset.label} · ${snapshotAtScrubber.length} parallel historical streams`,
        sections: [
          ...(focusedEntry
            ? [
                {
                  kind: 'meta' as const,
                  heading: `Focused Record: ${focusedEntry.title}`,
                  items: [
                    { label: 'Stream', value: STREAM_BY_ID[focusedEntry.stream].label },
                    { label: 'Standard Historical', value: formatYearRange(focusedEntry.historicalStart, focusedEntry.historicalEnd) },
                    { label: 'Adams / Ussher', value: formatYearRange(focusedEntry.ussherStart, focusedEntry.ussherEnd) },
                    { label: 'Chronological Basis', value: `${formatDateBasisLabel(focusedEntry.dateBasis)} — ${focusedEntry.dateNote}` },
                    ...(focusedEntry.danielKingdom ? [{ label: 'Daniel 2 / 7 Empire', value: focusedEntry.danielKingdom }] : []),
                    ...(focusedEntry.keyVerses.length ? [{ label: 'Key Scriptures', value: focusedEntry.keyVerses.map(formatCanonicalRef).join(', ') }] : []),
                  ],
                },
                { kind: 'markdown' as const, content: focusedEntry.description },
              ]
            : []),
          {
            kind: 'list' as const,
            heading: `Active Parallel Streams at ${formatYearShort(scrubberYear)} (${snapshotAtScrubber.length})`,
            items: snapshotAtScrubber.map((item) => {
              const b = getYearBounds(item, chronoMode);
              return `[${STREAM_BY_ID[item.stream].shortLabel}] ${item.title} (${formatYearRange(b.start, b.end)}) — ${item.description}`;
            }),
          },
        ],
      });
    } else {
      printStudyDocument({
        title: category === 'ALL' ? 'Biblical Chronological Timeline' : `Biblical Timeline — ${category}`,
        subtitle: `${trackFiltered.length} historical events${activeTrackEvent ? ` · Highlighted: ${activeTrackEvent.title} (${activeTrackEvent.dateDisplay})` : ''}`,
        sections: [
          ...(activeTrackEvent
            ? [
                {
                  kind: 'meta' as const,
                  heading: `Selected Event: ${activeTrackEvent.title}`,
                  items: [
                    { label: 'Era', value: activeTrackEvent.category },
                    { label: 'Date', value: activeTrackEvent.dateDisplay },
                    { label: 'Chronological Basis', value: activeTrackEvent.dateExplanation },
                    { label: 'Key Scriptures', value: activeTrackEvent.keyVerses.map(formatCanonicalRef).join(', ') },
                  ],
                },
                { kind: 'markdown' as const, content: activeTrackEvent.description },
              ]
            : []),
          {
            kind: 'list' as const,
            heading: `Chronological Events (${trackFiltered.length})`,
            items: trackFiltered.map(
              (ev) =>
                `${ev.dateDisplay} [${ev.category}] — ${ev.title}: ${ev.description}${
                  ev.keyVerses.length ? ` (${ev.keyVerses.slice(0, 4).map(formatCanonicalRef).join(', ')})` : ''
                }`
            ),
          },
        ],
      });
    }
  };

  const openPostPinDialog = () => {
    setNewYear(viewMode === 'stream' ? scrubberYear : activeTrackEvent?.yearNumeric ?? -586);
    setNewEndYear('');
    setNewTitle('');
    setNewRefsText('');
    setNewDesc('');
    setNewStream('personal');
    setNewCat('Personal');
    dialogRef.current?.showModal();
  };

  const customPinCount = syncEntries.filter((e) => e.isUserCreated).length;

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      {/* TOP TOOLBAR */}
      <div className="px-3.5 sm:px-5 py-2.5 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] flex flex-wrap items-center gap-2 min-w-0 shrink-0">
        <div className="min-w-0">
          <h1 className="font-serif-editorial text-lg sm:text-xl font-bold flex items-center gap-2 truncate">
            <Clock className="w-4 h-4 text-[var(--bronze-btn)] shrink-0" />
            {viewMode === 'stream' ? 'Stream of Time (Adams Synchronology)' : 'Chronological Event Track'}
          </h1>
          <p className="text-[11px] text-[var(--ink-secondary)] truncate">
            {viewMode === 'stream'
              ? `${syncEntries.length} parallel historical records across 9 biblical & world streams · ${customPinCount} personal pin${customPinCount === 1 ? '' : 's'}`
              : `${trackFiltered.length} chronological events · Click any pin to center at current zoom`}
          </p>
        </div>

        <div className="hidden xl:block flex-1" />

        {/* 2-Mode Switcher */}
        <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-bold overflow-hidden shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('stream')}
            className={`flex items-center gap-1 px-2.5 py-1.5 cursor-pointer ${
              viewMode === 'stream' ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> Stream of Time
          </button>
          <button
            type="button"
            onClick={() => setViewMode('track')}
            className={`flex items-center gap-1 px-2.5 py-1.5 cursor-pointer border-l border-[var(--border-warm)] ${
              viewMode === 'track' ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Compass className="w-3.5 h-3.5" /> Event Track
          </button>
        </div>

        {/* Chronology Toggle + Daniel 2/7 Overlay (Stream Mode) */}
        {viewMode === 'stream' && (
          <>
            <div
              className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold overflow-hidden shrink-0"
              title="Toggle between Standard Conservative Historical dates and classic Adams (1881) / Ussher Chronology dates"
            >
              <button
                type="button"
                onClick={() => setChronoMode('historical')}
                className={`px-2.5 py-1.5 cursor-pointer ${
                  chronoMode === 'historical' ? 'bg-[var(--bronze-btn)] text-white font-bold' : 'text-[var(--ink-secondary)]'
                }`}
              >
                Historical
              </button>
              <button
                type="button"
                onClick={() => setChronoMode('ussher')}
                className={`px-2.5 py-1.5 cursor-pointer border-l border-[var(--border-warm)] ${
                  chronoMode === 'ussher' ? 'bg-[var(--bronze-btn)] text-white font-bold' : 'text-[var(--ink-secondary)]'
                }`}
              >
                Adams / Ussher
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowDanielOverlay((v) => !v)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer shrink-0 ${
                showDanielOverlay
                  ? 'bg-amber-500/20 border-amber-600/50 text-amber-900 dark:text-amber-300'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
              }`}
              title="Toggle Daniel 2 / Daniel 7 prophetic empire overlay (Gold, Silver, Bronze, Iron, Stone)"
            >
              <Crown className="w-3.5 h-3.5" /> Dan 2/7
            </button>
          </>
        )}

        {/* Search */}
        <input
          type="search"
          autoComplete="off"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search kings, empires, years..."
          className="px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs flex-1 sm:flex-none sm:w-44 min-w-[125px]"
        />

        {/* Zoom */}
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs shrink-0">
          <button
            type="button"
            onClick={() =>
              viewMode === 'stream'
                ? setStreamZoom((z) => Math.max(0.8, +(z - 0.35).toFixed(2)))
                : setTrackZoom((z) => Math.max(0.6, +(z - 0.5).toFixed(1)))
            }
            className="p-0.5 cursor-pointer"
            title="Zoom Out"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono font-bold w-10 text-center">
            {Math.round((viewMode === 'stream' ? streamZoom : trackZoom) * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              viewMode === 'stream'
                ? setStreamZoom((z) => Math.min(8, +(z + 0.35).toFixed(2)))
                : setTrackZoom((z) => Math.min(10, +(z + 0.5).toFixed(1)))
            }
            className="p-0.5 cursor-pointer"
            title="Zoom In"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => (viewMode === 'stream' ? setStreamZoom(1.15) : setTrackZoom(1.2))}
            className="pl-1.5 border-l border-[var(--border-warm)] font-bold text-[var(--bronze-btn)] cursor-pointer"
          >
            Fit
          </button>
        </div>

        <button
          type="button"
          onClick={handlePrintTimeline}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer shrink-0"
        >
          <Printer className="w-3.5 h-3.5" /> Print
        </button>

        <button
          type="button"
          onClick={openPostPinDialog}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
        >
          <Pin className="w-3.5 h-3.5" /> + Post Pin
        </button>
      </div>

      {/* ===================================================================== */}
      {/* VIEW MODE A: ADAMS "STREAM OF TIME" MULTI-STREAM SYNCHRONOLOGY        */}
      {/* Unified smooth vertical scroll prevents squishing on phones & laptops */}
      {/* ===================================================================== */}
      {viewMode === 'stream' && (
        <div className="flex-1 min-h-0 overflow-y-auto safe-bottom-scroll">
          {/* Era Window Quick-Jump Presets + Stream Visibility Pills */}
          <div className="px-3.5 sm:px-5 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] space-y-1.5">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)] shrink-0 mr-1">
                Era Window:
              </span>
              {SYNCHRONOLOGY_ERA_PRESETS.map((p) => {
                const act = p.id === eraPresetId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectEraPreset(p)}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 cursor-pointer border transition-colors ${
                      act
                        ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                        : 'bg-[var(--bg-card)] text-[var(--ink-primary)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)]'
                    }`}
                  >
                    {p.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)] shrink-0 mr-1">
                Streams:
              </span>
              {SYNCHRONOLOGY_STREAMS.map((st) => {
                const on = enabledStreams.has(st.id);
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => toggleStream(st.id)}
                    title={st.description}
                    className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer border transition-opacity"
                    style={
                      on
                        ? { backgroundColor: st.softBg, borderColor: st.color, color: 'var(--ink-primary)' }
                        : { backgroundColor: 'transparent', borderColor: 'var(--border-warm)', color: 'var(--ink-secondary)', opacity: 0.55 }
                    }
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.color }} />
                    {st.shortLabel}
                    {st.id === 'personal' && customPinCount > 0 && (
                      <span className="font-mono text-[10px] font-bold">({customPinCount})</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Multi-Lane Synchronological Canvas (Responsive Height + Sticky Left Stream Labels) */}
          <div
            className={`border-b border-[var(--border-warm)] bg-[var(--bg-paper)] flex overflow-hidden transition-all ${
              chartHeightMode === 'compact'
                ? 'h-[190px] sm:h-[220px]'
                : chartHeightMode === 'tall'
                  ? 'h-[390px] sm:h-[470px]'
                  : 'h-[260px] sm:h-[320px] lg:h-[350px]'
            }`}
          >
            {/* Synchronized Left Stream Labels + Scrollable Parallel SVG */}
            <div className="flex-1 flex overflow-auto" ref={streamScrollRef}>
              {/* Sticky Left Stream Column */}
              <div
                className="sticky left-0 z-20 w-[120px] sm:w-[168px] shrink-0 bg-[var(--bg-inspector)] border-r border-[var(--border-warm)] shadow-[2px_0_8px_rgba(0,0,0,0.06)] select-none"
                style={{ height: totalSvgHeight }}
              >
                <div
                  className="px-2.5 flex flex-col justify-center border-b border-[var(--border-warm)] bg-[var(--bg-toolbar)]"
                  style={{ height: RULER_H }}
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                    {chronoMode === 'ussher' ? 'Adams / Ussher' : 'Historical Era'}
                  </div>
                  <div className="text-[10px] font-mono text-[var(--ink-secondary)] truncate">
                    {formatYearRange(winStart, winEnd)}
                  </div>
                </div>
                {packedLanes.map((lane) => (
                  <div
                    key={lane.meta.id}
                    className="px-2.5 py-1.5 border-b border-[var(--border-warm)]/70 flex flex-col justify-center"
                    style={{ height: lane.height, borderLeft: `4px solid ${lane.meta.color}` }}
                  >
                    <div className="text-[11px] sm:text-xs font-bold leading-tight text-[var(--ink-primary)] line-clamp-2">
                      {lane.meta.shortLabel}
                    </div>
                    <div className="text-[10px] text-[var(--ink-secondary)]">
                      {lane.bars.length} {lane.bars.length === 1 ? 'record' : 'records'}
                    </div>
                  </div>
                ))}
              </div>

              {/* Parallel Horizontal SVG River */}
              <svg
                width={canvasWidth}
                height={totalSvgHeight}
                className="shrink-0 select-none block"
                style={{ minWidth: canvasWidth }}
              >
                {/* Top Year Ruler Background (click anywhere to place vertical Synchronism Crosshair!) */}
                <rect
                  x={0}
                  y={0}
                  width={canvasWidth}
                  height={RULER_H}
                  fill="var(--bg-toolbar)"
                  className="cursor-crosshair"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const yr = Math.max(winStart, Math.min(winEnd, xToYear(e.clientX - rect.left)));
                    handleScrubberYearChange(yr);
                  }}
                />

                {/* Optional Daniel 2 / 7 Prophetic Empire Overlay Strip */}
                {showDanielOverlay &&
                  DANIEL_BANDS.map((band) => {
                    if (band.end < winStart || band.start > winEnd) return null;
                    const x1 = yearToX(Math.max(winStart, band.start));
                    const x2 = yearToX(Math.min(winEnd, band.end));
                    const w = Math.max(4, x2 - x1);
                    const st = DANIEL_KINGDOM_STYLE[band.kingdom];
                    return (
                      <g key={band.label}>
                        <rect
                          x={x1}
                          y={RULER_H}
                          width={w}
                          height={totalSvgHeight - RULER_H}
                          fill={st.border}
                          fillOpacity={0.055}
                          pointerEvents="none"
                        />
                        <rect x={x1} y={32} width={w} height={22} rx={4} fill={st.bg} stroke={st.border} strokeWidth={1} />
                        {w >= 54 && (
                          <text x={x1 + w / 2} y={47} textAnchor="middle" fill={st.fg} fontSize="10" fontWeight="700">
                            {w > 130 ? band.label : band.label.split('·')[0].trim()}
                          </text>
                        )}
                      </g>
                    );
                  })}

                {/* Adaptive Century / Decade Vertical Gridlines & Labels */}
                {rulerTicks.map((yr) => {
                  const tx = yearToX(yr);
                  return (
                    <g key={yr} pointerEvents="none">
                      <line
                        x1={tx}
                        y1={RULER_H}
                        x2={tx}
                        y2={totalSvgHeight}
                        stroke="var(--border-warm)"
                        strokeOpacity={0.55}
                        strokeDasharray="3 4"
                      />
                      <line x1={tx} y1={22} x2={tx} y2={30} stroke="var(--bronze-btn)" strokeWidth={1.5} />
                      <text x={tx} y={17} textAnchor="middle" fill="var(--ink-secondary)" fontSize="10" fontWeight="700" fontFamily="monospace">
                        {formatYearShort(yr)}
                      </text>
                    </g>
                  );
                })}

                {/* Horizontal Stream Lanes & Packed Non-Overlapping Entry Bars */}
                {packedLanes.map((lane, laneIdx) => (
                  <g key={lane.meta.id}>
                    <rect
                      x={0}
                      y={lane.yTop}
                      width={canvasWidth}
                      height={lane.height}
                      fill={laneIdx % 2 === 0 ? 'transparent' : 'var(--bg-subtoolbar)'}
                      fillOpacity={0.45}
                      pointerEvents="none"
                    />
                    <line
                      x1={0}
                      y1={lane.yTop + lane.height}
                      x2={canvasWidth}
                      y2={lane.yTop + lane.height}
                      stroke="var(--border-warm)"
                      strokeOpacity={0.65}
                    />

                    {lane.bars.length === 0 && lane.meta.id === 'personal' && (
                      <text
                        x={PAD_X + 12}
                        y={lane.yTop + lane.height / 2 + 4}
                        fill="var(--ink-secondary)"
                        fontSize="11"
                        fontStyle="italic"
                      >
                        No personal pins in this era window yet — click &ldquo;+ Post Pin&rdquo; above to add your own!
                      </text>
                    )}

                    {lane.bars.map((bar) => {
                      const isSel = bar.entry.id === focusedEntry?.id;
                      const isAtScrubber = isSynchronologyEntryActiveAtYear(
                        bar.entry,
                        scrubberYear,
                        chronoMode,
                        activePointTolerance
                      );
                      const y = lane.yTop + LANE_PAD_Y + bar.row * (BAR_H + BAR_GAP);
                      const midY = y + BAR_H / 2;
                      const col = lane.meta.color;
                      const maxChars = Math.max(8, Math.floor(bar.labelW / 6.0));
                      const rawTitle = (bar.entry.isUserCreated ? '★ ' : '') + bar.entry.title;
                      const displayLabel =
                        rawTitle.length > maxChars ? `${rawTitle.slice(0, maxChars - 1)}…` : rawTitle;
                      const scrubberX = yearToX(scrubberYear);

                      return (
                        <g
                          key={bar.entry.id}
                          className="cursor-pointer"
                          onClick={() => {
                            setFocusedEntryId(bar.entry.id);
                            if (!isSynchronologyEntryActiveAtYear(bar.entry, scrubberYear, chronoMode, activePointTolerance)) {
                              setScrubberYear(Math.round((bar.startYear + bar.endYear) / 2));
                            }
                          }}
                        >
                          <title>
                            {`${bar.entry.title} (${formatYearRange(bar.startYear, bar.endYear)})${
                              bar.entry.danielKingdom ? ` · ${bar.entry.danielKingdom}` : ''
                            }\n${bar.entry.description}`}
                          </title>

                          {bar.mode === 'pill' ? (
                            <>
                              <rect
                                x={bar.trueX}
                                y={y}
                                width={bar.trueW}
                                height={BAR_H}
                                rx={7}
                                fill={isSel ? col : isAtScrubber ? 'var(--bg-selected)' : 'var(--bg-card)'}
                                stroke={isSel ? '#E7C67A' : isAtScrubber ? '#DC2626' : col}
                                strokeWidth={isSel ? 2.4 : isAtScrubber ? 2.0 : 1.15}
                                strokeDasharray={bar.entry.isUserCreated && !isSel ? '4 2' : undefined}
                              />
                              {!isSel && (
                                <rect x={bar.trueX} y={y} width={5} height={BAR_H} rx={2} fill={col} />
                              )}
                              <text
                                x={bar.trueX + (isSel ? 9 : 11)}
                                y={y + 16.5}
                                fill={isSel ? '#FFFFFF' : 'var(--ink-primary)'}
                                fontSize="11"
                                fontWeight={isSel || isAtScrubber ? '700' : '600'}
                              >
                                {displayLabel}
                              </text>
                              {isAtScrubber && scrubberX >= bar.trueX && scrubberX <= bar.trueX + bar.trueW && (
                                <circle
                                  cx={scrubberX}
                                  cy={midY}
                                  r={3.5}
                                  fill="#DC2626"
                                  stroke="#FFFFFF"
                                  strokeWidth={1.5}
                                  pointerEvents="none"
                                />
                              )}
                            </>
                          ) : (
                            <>
                              {/* Transparent full-row hit target covering true marker + callout text */}
                              <rect x={bar.hitX} y={y} width={bar.hitW} height={BAR_H} fill="transparent" />

                              {/* True Chronological Span Bar OR Point-Milestone Diamond strictly at real dates */}
                              {bar.isPoint || bar.trueW < 6 ? (
                                <>
                                  <polygon
                                    points={`${bar.trueX},${midY - (isSel || isAtScrubber ? 7 : 5.5)} ${
                                      bar.trueX + (isSel || isAtScrubber ? 7 : 5.5)
                                    },${midY} ${bar.trueX},${midY + (isSel || isAtScrubber ? 7 : 5.5)} ${
                                      bar.trueX - (isSel || isAtScrubber ? 7 : 5.5)
                                    },${midY}`}
                                    fill={isSel || isAtScrubber ? col : 'var(--bg-card)'}
                                    stroke={isSel ? '#E7C67A' : isAtScrubber ? '#DC2626' : col}
                                    strokeWidth={isSel || isAtScrubber ? 2.2 : 1.75}
                                  />
                                  {!isSel && !isAtScrubber && (
                                    <circle cx={bar.trueX} cy={midY} r={2.2} fill={col} pointerEvents="none" />
                                  )}
                                </>
                              ) : (
                                <>
                                  <rect
                                    x={bar.trueX}
                                    y={y + 5}
                                    width={bar.trueW}
                                    height={BAR_H - 10}
                                    rx={5}
                                    fill={col}
                                    fillOpacity={isSel ? 1 : isAtScrubber ? 0.92 : 0.78}
                                    stroke={isSel ? '#E7C67A' : isAtScrubber ? '#DC2626' : col}
                                    strokeWidth={isSel || isAtScrubber ? 2.1 : 1}
                                  />
                                  {isAtScrubber &&
                                    scrubberX >= bar.trueX &&
                                    scrubberX <= bar.trueX + bar.trueW && (
                                      <circle
                                        cx={scrubberX}
                                        cy={midY}
                                        r={3.5}
                                        fill="#DC2626"
                                        stroke="#FFFFFF"
                                        strokeWidth={1.5}
                                        pointerEvents="none"
                                      />
                                    )}
                                </>
                              )}

                              {/* Clean Floating Callout Label (never disguised as a multi-century duration bar!) */}
                              <text
                                x={bar.labelX}
                                y={y + 16.5}
                                textAnchor={bar.labelSide === 'left' ? 'end' : 'start'}
                                fill={isSel ? col : isAtScrubber ? '#DC2626' : 'var(--ink-primary)'}
                                fontSize="11"
                                fontWeight={isSel ? '800' : isAtScrubber ? '700' : '600'}
                                paintOrder="stroke"
                                stroke="var(--bg-paper)"
                                strokeWidth={3.5}
                                strokeLinejoin="round"
                                textDecoration={isSel ? 'underline' : undefined}
                              >
                                {displayLabel}
                              </text>
                            </>
                          )}
                        </g>
                      );
                    })}
                  </g>
                ))}

                {/* Interactive Vertical Synchronism Crosshair */}
                {scrubberYear >= winStart && scrubberYear <= winEnd && (
                  <g pointerEvents="none">
                    <line
                      x1={yearToX(scrubberYear)}
                      y1={0}
                      x2={yearToX(scrubberYear)}
                      y2={totalSvgHeight}
                      stroke="#DC2626"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                    />
                    <rect
                      x={Math.max(4, Math.min(canvasWidth - 78, yearToX(scrubberYear) - 37))}
                      y={2}
                      width={74}
                      height={20}
                      rx={10}
                      fill="#DC2626"
                    />
                    <text
                      x={Math.max(41, Math.min(canvasWidth - 41, yearToX(scrubberYear)))}
                      y={15.5}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="10"
                      fontWeight="800"
                      fontFamily="monospace"
                    >
                      {formatYearShort(scrubberYear)}
                    </text>
                  </g>
                )}
              </svg>
            </div>
          </div>

          {/* Sticky Interactive Synchronism Scrubber Bar */}
          <div className="sticky top-0 z-30 px-3.5 sm:px-5 py-2 bg-[var(--bg-toolbar)]/95 backdrop-blur-xs border-b border-[var(--border-warm)] flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-red-700 dark:text-red-400 flex items-center gap-1.5 shrink-0">
              <span className="w-2 h-2 rounded-full bg-red-600" />
              Synchronism Year: <span className="font-mono text-sm">{formatYearShort(scrubberYear)}</span>
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {[-100, -10, 10, 100].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => handleScrubberYearChange(scrubberYear + delta)}
                  className="px-2 py-0.5 rounded border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] font-mono font-semibold cursor-pointer"
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              ))}
            </div>
            <input
              type="range"
              aria-label="Synchronism Year Scrubber"
              min={winStart}
              max={winEnd}
              step={winSpan <= 200 ? 1 : 5}
              value={Math.max(winStart, Math.min(winEnd, scrubberYear))}
              onChange={(e) => handleScrubberYearChange(Number(e.target.value))}
              className="flex-1 min-w-[140px] accent-red-600 cursor-pointer"
            />
            <span className="text-[11px] text-[var(--ink-secondary)] shrink-0">
              {snapshotAtScrubber.length} parallel streams active
            </span>
            <div className="flex rounded-md border border-[var(--border-warm)] bg-[var(--bg-card)] text-[10px] font-bold overflow-hidden shrink-0">
              {(['compact', 'normal', 'tall'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setChartHeightMode(m)}
                  className={`px-2 py-0.5 capitalize cursor-pointer ${
                    chartHeightMode === m ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {/* BELOW CANVAS: Un-squished 2-Column Focused Entry Inspector + Synchronized World Snapshot */}
          <div className="px-3.5 sm:px-5 pt-4 pb-6 min-w-0">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 max-w-7xl mx-auto">
              {/* LEFT: Focused Record Detail Card */}
              <div className="lg:col-span-7 space-y-4 min-w-0">
                {focusedEntry && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3.5 min-w-0 overflow-hidden break-words">
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span
                            className="px-2.5 py-0.5 rounded-full text-white font-bold"
                            style={{ backgroundColor: STREAM_BY_ID[focusedEntry.stream].color }}
                          >
                            {STREAM_BY_ID[focusedEntry.stream].shortLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] font-semibold">
                            {formatDateBasisLabel(focusedEntry.dateBasis)}
                          </span>
                          {focusedEntry.lifespanYears != null && (
                            <span className="px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-800 dark:text-teal-300 font-bold">
                              Lifespan: {focusedEntry.lifespanYears} yrs
                            </span>
                          )}
                          {focusedEntry.danielKingdom && (
                            <span
                              className="px-2 py-0.5 rounded-full font-bold border"
                              style={{
                                backgroundColor: DANIEL_KINGDOM_STYLE[focusedEntry.danielKingdom].bg,
                                color: DANIEL_KINGDOM_STYLE[focusedEntry.danielKingdom].fg,
                                borderColor: DANIEL_KINGDOM_STYLE[focusedEntry.danielKingdom].border,
                              }}
                            >
                              {DANIEL_KINGDOM_STYLE[focusedEntry.danielKingdom].short}
                            </span>
                          )}
                        </div>
                        <h2 className="font-serif-editorial text-xl sm:text-2xl font-bold break-words">
                          {focusedEntry.isUserCreated ? '★ ' : ''}
                          {focusedEntry.title}
                        </h2>
                        {focusedEntry.subtitle && (
                          <div className="text-xs font-semibold text-[var(--bronze-btn)]">{focusedEntry.subtitle}</div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {focusedEntry.isUserCreated && (
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteEvent(focusedEntry.id);
                              await reloadAll();
                            }}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-400/50 text-red-700 dark:text-red-400 hover:bg-red-500/10 text-xs font-bold cursor-pointer"
                            title="Delete your custom timeline pin"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete Pin
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onAskLocalAI(
                              `Provide a rich historical and biblical synchronology study of "${focusedEntry.title}" (Standard Historical: ${formatYearRange(
                                focusedEntry.historicalStart,
                                focusedEntry.historicalEnd
                              )}; Adams/Ussher: ${formatYearRange(
                                focusedEntry.ussherStart,
                                focusedEntry.ussherEnd
                              )}). Key Scriptures: ${focusedEntry.keyVerses.map(formatCanonicalRef).join(', ')}. Contemporary streams active around ${formatYearShort(
                                scrubberYear
                              )}: ${snapshotAtScrubber
                                .slice(0, 8)
                                .map((s) => s.title)
                                .join('; ')}. Explain how God's redemptive plan unfolded alongside these parallel kingdoms.`
                            )
                          }
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    {/* Dual Chronology Transparency Box */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2.5 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-warm)] text-xs">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-[var(--ink-secondary)] block">
                          Standard Historical
                        </span>
                        <span className="font-mono font-bold text-[var(--ink-primary)]">
                          {formatYearRange(focusedEntry.historicalStart, focusedEntry.historicalEnd)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-[var(--ink-secondary)] block">
                          Adams (1881) / Ussher
                        </span>
                        <span className="font-mono font-bold text-[var(--bronze-btn)]">
                          {formatYearRange(focusedEntry.ussherStart, focusedEntry.ussherEnd)}
                        </span>
                      </div>
                      <div className="sm:col-span-2 text-[11px] text-[var(--ink-secondary)] pt-1 border-t border-[var(--border-warm)]/60">
                        {focusedEntry.dateNote}
                      </div>
                    </div>

                    <p className="font-serif-editorial text-sm leading-relaxed text-[var(--ink-primary)]">
                      {focusedEntry.description}
                    </p>

                    {/* Clickable Scriptures */}
                    {focusedEntry.keyVerses.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)] flex items-center gap-1">
                          <BookOpen className="w-3 h-3 text-[var(--bronze-btn)]" /> Key Scriptures ({focusedEntry.keyVerses.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {focusedEntry.keyVerses.map((cid) => (
                            <button
                              key={cid}
                              type="button"
                              onClick={() => onNavigateVerse(cid)}
                              className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer"
                            >
                              {formatCanonicalRef(cid)} →
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Cross-App Linked People & Places */}
                    {(focusedEntry.people.length > 0 || focusedEntry.places.length > 0) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        {focusedEntry.people.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)] flex items-center gap-1">
                              <Users className="w-3 h-3 text-amber-700" /> Biblical People
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {focusedEntry.people.map((name) => {
                                const linkedId = focusedEntry.personLinks?.[name];
                                const match =
                                  (linkedId ? peopleById.get(linkedId) : undefined) ||
                                  peopleByLowerName.get(name.toLowerCase());
                                return (
                                  <button
                                    key={linkedId || name}
                                    type="button"
                                    disabled={!match}
                                    onClick={() => match && onOpenPerson(match.id)}
                                    className={`text-xs px-2.5 py-0.5 rounded-full border ${
                                      match
                                        ? 'bg-amber-500/10 border-amber-600/35 text-[var(--ink-primary)] hover:border-[var(--bronze-btn)] font-semibold cursor-pointer'
                                        : 'bg-[var(--bg-paper)] border-[var(--border-warm)] text-[var(--ink-secondary)] cursor-default'
                                    }`}
                                  >
                                    {name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {focusedEntry.places.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)] flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-emerald-700" /> Biblical Places
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {focusedEntry.places.map((name) => {
                                const match = placesByLowerName.get(name.toLowerCase());
                                return (
                                  <button
                                    key={name}
                                    type="button"
                                    disabled={!match}
                                    onClick={() => match && onOpenPlace(match.id)}
                                    className={`text-xs px-2.5 py-0.5 rounded-full border ${
                                      match
                                        ? 'bg-emerald-500/10 border-emerald-600/35 text-[var(--ink-primary)] hover:border-emerald-600 font-semibold cursor-pointer'
                                        : 'bg-[var(--bg-paper)] border-[var(--border-warm)] text-[var(--ink-secondary)] cursor-default'
                                    }`}
                                  >
                                    {name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Linked Thompson Chain Topics & Personal Notes */}
                    {(matchedTopics.length > 0 || eraNotes.length > 0) && (
                      <div className="pt-2 border-t border-[var(--border-warm)] space-y-2.5">
                        {matchedTopics.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)] flex items-center gap-1">
                              <Hash className="w-3 h-3 text-purple-600" /> Thompson Topics
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {matchedTopics.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => onOpenTopic(t.id)}
                                  className="text-xs px-2.5 py-0.5 rounded-full bg-purple-500/10 border border-purple-500/30 text-purple-900 dark:text-purple-200 font-semibold cursor-pointer hover:border-purple-600"
                                >
                                  #{t.chainNumber} {t.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {eraNotes.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)] flex items-center gap-1">
                              <StickyNote className="w-3 h-3 text-[var(--bronze-btn)]" /> Your Personal Notes in This Era ({eraNotes.length})
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {eraNotes.map((n) => (
                                <button
                                  key={n.id}
                                  type="button"
                                  onClick={() => onOpenNote(n.id)}
                                  className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] font-semibold cursor-pointer"
                                >
                                  <StickyNote className="w-3 h-3 text-[var(--bronze-btn)]" /> {n.title}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* RIGHT: Synchronized World Snapshot at `scrubberYear` */}
              <div className="lg:col-span-5 space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                    What Was Happening in {formatYearShort(scrubberYear)} ({chronoMode === 'ussher' ? 'Ussher' : 'Historical'})
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-mono font-bold text-[var(--bronze-btn)]">
                      {snapshotAtScrubber.length} {snapshotAtScrubber.length === 1 ? 'stream' : 'streams'}
                    </span>
                    {hiddenSnapshotCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setEnabledStreams(new Set(SYNCHRONOLOGY_STREAMS.map((s) => s.id)))}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-insight)] border border-[var(--border-warm)] text-[var(--bronze-btn)] hover:underline cursor-pointer"
                      >
                        +{hiddenSnapshotCount} hidden · Show All
                      </button>
                    )}
                  </div>
                </div>

                {snapshotAtScrubber.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs text-[var(--ink-secondary)]">
                    No visible streams overlap {formatYearShort(scrubberYear)} directly — nudge the year slider or click any bar on the chart.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {snapshotAtScrubber.map((item) => {
                      const st = STREAM_BY_ID[item.stream];
                      const b = getYearBounds(item, chronoMode);
                      const isCur = item.id === focusedEntry?.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setFocusedEntryId(item.id)}
                          className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer min-w-0 overflow-hidden break-words ${
                            isCur
                              ? 'bg-[var(--bg-selected)] border-[var(--bronze-btn)] shadow-xs'
                              : 'bg-[var(--bg-card)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)]'
                          }`}
                          style={{ borderLeftWidth: 4, borderLeftColor: st.color }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                            <span className="text-[10px] font-bold uppercase" style={{ color: st.color }}>
                              {st.shortLabel}
                            </span>
                            <span className="text-[10px] font-mono font-semibold text-[var(--ink-secondary)] shrink-0">
                              {formatYearRange(b.start, b.end)}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-[var(--ink-primary)] mt-0.5">
                            {item.isUserCreated ? '★ ' : ''}
                            {item.title}
                          </div>
                          <p className="text-[11px] text-[var(--ink-secondary)] line-clamp-2 mt-0.5">{item.description}</p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW MODE B: CLASSIC CHRONOLOGICAL EVENT TRACK (Un-squished Scroll!)  */}
      {/* ===================================================================== */}
      {viewMode === 'track' && (
        <div className="flex-1 min-h-0 overflow-y-auto safe-bottom-scroll">
          <div className="flex gap-1.5 px-3.5 sm:px-5 py-2 overflow-x-auto bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)]">
            {CATEGORIES.map((c) => {
              const isAct = category === c;
              const col = c === 'ALL' ? '#8E622B' : categoryColor(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold shrink-0 cursor-pointer border transition-colors"
                  style={
                    isAct
                      ? { backgroundColor: col, color: '#FFFFFF', borderColor: col }
                      : { backgroundColor: 'var(--bg-card)', color: 'var(--ink-primary)', borderColor: 'var(--border-warm)' }
                  }
                >
                  {c !== 'ALL' && !isAct && <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: col }} />}
                  {c === 'ALL' ? 'All Eras' : c}
                </button>
              );
            })}
          </div>

          <div ref={trackScrollRef} className="overflow-x-auto border-b border-[var(--border-warm)] bg-[var(--bg-paper)] shrink-0">
            <div className="relative h-[290px]" style={{ width: trackWidth }}>
              {trackEraBands.map((band) => {
                const x1 = trackXPos(band.startY);
                const x2 = trackXPos(band.endY);
                return (
                  <div
                    key={band.label}
                    className="absolute top-0 bottom-0 pointer-events-none"
                    style={{
                      left: x1,
                      width: Math.max(2, x2 - x1),
                      backgroundColor: `${band.color}12`,
                      borderLeft: `1px dashed ${band.color}44`,
                    }}
                  >
                    <span className="absolute top-2 left-2 text-[10px] font-bold uppercase tracking-wider truncate max-w-full pr-2" style={{ color: band.color }}>
                      {band.label}
                    </span>
                  </div>
                );
              })}

              <div className="absolute left-10 right-10 top-[146px] h-1 rounded-full bg-[var(--bronze-btn)]/75" />

              {trackTickYears.map((yr) => (
                <div key={yr} className="absolute pointer-events-none" style={{ left: trackXPos(yr), top: 139 }}>
                  <div className="w-[1.5px] h-3.5 bg-[var(--bronze-btn)]/55 -translate-x-1/2" />
                  <div className="text-[9px] font-mono text-[var(--ink-secondary)] -translate-x-1/2 mt-0.5 whitespace-nowrap">
                    {formatYearShort(yr)}
                  </div>
                </div>
              ))}

              {trackFiltered.map((ev, idx) => {
                const x = trackXPos(ev.yearNumeric);
                const isSel = ev.id === activeTrackEvent?.id;
                const col = categoryColor(ev.category);
                const tier = idx % 4;
                const topPx = tier === 0 ? 28 : tier === 1 ? 212 : tier === 2 ? 78 : 168;
                const stemTop = Math.min(146, topPx + 18);
                const stemHeight = Math.abs(146 - (topPx + 18));
                return (
                  <React.Fragment key={ev.id}>
                    <div
                      className="absolute pointer-events-none"
                      style={{
                        left: x,
                        top: stemTop,
                        width: isSel ? 2.5 : 1.5,
                        height: stemHeight,
                        backgroundColor: col,
                        opacity: isSel ? 0.95 : 0.5,
                        transform: 'translateX(-50%)',
                      }}
                    />
                    <div
                      className="absolute rounded-full -translate-x-1/2 -translate-y-1/2 border-2 border-white pointer-events-none"
                      style={{
                        left: x,
                        top: 147,
                        width: isSel ? 14 : 10,
                        height: isSel ? 14 : 10,
                        backgroundColor: isSel ? '#8E622B' : col,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => onSelectEvent(ev.id)}
                      style={{ left: x, top: topPx, borderColor: isSel ? '#8E622B' : `${col}99`, borderWidth: isSel ? 2 : 1 }}
                      className={`absolute -translate-x-1/2 max-w-[195px] px-2.5 py-1 rounded-lg text-left cursor-pointer shadow-xs flex items-center gap-1.5 ${
                        isSel ? 'bg-[var(--bg-selected)] z-10 shadow-md' : 'bg-[var(--bg-card)]'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: col }} />
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold truncate">
                          {ev.isUserCreated ? '★ ' : ''}
                          {ev.title}
                        </div>
                        <div className="text-[9px] font-mono font-semibold" style={{ color: col }}>
                          {formatYearShort(ev.yearNumeric)}
                        </div>
                      </div>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          <div className="px-3.5 sm:px-6 pt-3.5 sm:pt-5 pb-6 space-y-5 min-w-0">
            {activeTrackEvent && (
              <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className="px-2.5 py-0.5 rounded-full text-white font-bold uppercase text-xs"
                        style={{ backgroundColor: categoryColor(activeTrackEvent.category) }}
                      >
                        {activeTrackEvent.category}
                      </span>
                      <span className="font-bold text-[var(--bronze-btn)]">{activeTrackEvent.dateDisplay}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEraPresetId(choosePresetForYear(activeTrackEvent.yearNumeric));
                          handleScrubberYearChange(activeTrackEvent.yearNumeric);
                          setViewMode('stream');
                        }}
                        className="px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] font-bold hover:underline cursor-pointer"
                      >
                        Inspect on Stream of Time →
                      </button>
                    </div>
                    <h2 className="font-serif-editorial text-xl sm:text-2xl font-bold mt-1 break-words">
                      {activeTrackEvent.title}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={activeTrackIdx <= 0}
                      onClick={() => activeTrackIdx > 0 && onSelectEvent(trackFiltered[activeTrackIdx - 1].id)}
                      className="p-1.5 rounded-lg border border-[var(--border-warm)] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono px-1">
                      {activeTrackIdx + 1} / {trackFiltered.length}
                    </span>
                    <button
                      type="button"
                      disabled={activeTrackIdx + 1 >= trackFiltered.length}
                      onClick={() => activeTrackIdx + 1 < trackFiltered.length && onSelectEvent(trackFiltered[activeTrackIdx + 1].id)}
                      className="p-1.5 rounded-lg border border-[var(--border-warm)] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    {activeTrackEvent.isUserCreated && (
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteEvent(activeTrackEvent.id);
                          await reloadAll();
                        }}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-400/50 text-red-700 dark:text-red-400 text-xs font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onAskLocalAI(
                          `Explain the biblical and historical significance of '${activeTrackEvent.title}' (${activeTrackEvent.dateDisplay}). Key verses: ${activeTrackEvent.keyVerses.map(formatCanonicalRef).join(', ')}.`
                        )
                      }
                      className="ml-1 flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Ask Local AI
                    </button>
                  </div>
                </div>
                <p className="font-serif-editorial text-sm leading-relaxed">{activeTrackEvent.description}</p>
                <p className="text-xs text-[var(--ink-secondary)]">Chronological Basis: {activeTrackEvent.dateExplanation}</p>
                <div className="flex flex-wrap gap-1.5">
                  {activeTrackEvent.keyVerses.map((cid) => (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => onNavigateVerse(cid)}
                      className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] cursor-pointer"
                    >
                      {formatCanonicalRef(cid)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {trackRelevanceOrdered.map((ev) => {
                const col = categoryColor(ev.category);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev.id)}
                    className={`text-left p-3 rounded-xl border cursor-pointer flex items-center gap-2.5 ${
                      ev.id === activeTrackEvent?.id ? 'bg-[var(--bg-selected)] border-[var(--bronze-btn)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                    }`}
                  >
                    <span className="px-2 py-0.5 rounded text-white text-[10px] font-mono font-bold shrink-0" style={{ backgroundColor: col }}>
                      {formatYearShort(ev.yearNumeric)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">
                        {ev.isUserCreated ? '★ ' : ''}
                        {ev.title}
                      </div>
                      <div className="text-[10px] font-semibold" style={{ color: col }}>
                        {ev.category}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ENHANCED <dialog> MODAL: POST CUSTOM PIN / SPAN TO STREAM OF TIME & TRACK */}
      <dialog ref={dialogRef} aria-labelledby="post-pin-title">
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 id="post-pin-title" className="font-serif-editorial text-xl font-bold flex items-center gap-2">
                <Pin className="w-4 h-4 text-[var(--bronze-btn)]" /> Post Custom Pin to Timeline
              </h1>
              <p className="text-xs text-[var(--ink-secondary)]">
                Appears on both Stream of Time &amp; Event Track · Saved locally &amp; included in backups/Drive sync
              </p>
            </div>
            <button type="button" onClick={() => dialogRef.current?.close()} className="p-1 cursor-pointer" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Pin Title</label>
              <input
                type="text"
                autoFocus
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Daniel's 70 Weeks Study, Sermon Note on Exile..."
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                  Start Year (-586 = 586 BC, 30 = AD 30)
                </label>
                <input
                  type="number"
                  value={newYear}
                  onChange={(e) => setNewYear(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                  End Year (Optional — for spans)
                </label>
                <input
                  type="number"
                  value={newEndYear}
                  onChange={(e) => setNewEndYear(e.target.value)}
                  placeholder="Leave blank for single-year pin"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Stream of Time Lane</label>
                <select
                  value={newStream}
                  onChange={(e) => setNewStream(e.target.value as SynchronologyStreamId)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
                >
                  {SYNCHRONOLOGY_STREAMS.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Era / Category</label>
                <select
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
                >
                  {CATEGORIES.filter((c) => c !== 'ALL').map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                Linked Scriptures (Optional — auto-detected from description too)
              </label>
              <input
                type="text"
                value={newRefsText}
                onChange={(e) => setNewRefsText(e.target.value)}
                placeholder="e.g. Daniel 9:24, Jeremiah 25:11, Ezra 1:1"
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Study Notes &amp; Historical Context</label>
              <textarea
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Your notes, cross-references, or archaeological observations..."
                rows={3}
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="px-4 py-2 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!newTitle.trim()}
              onClick={async () => {
                const parsedEnd = newEndYear.trim() !== '' && Number.isFinite(Number(newEndYear)) ? Number(newEndYear) : undefined;
                const cleanEnd = parsedEnd !== undefined && parsedEnd >= newYear ? parsedEnd : undefined;
                const refs = extractScriptureReferences(`${newRefsText}\n${newDesc}`);
                const dateLabel = cleanEnd !== undefined ? formatYearRange(newYear, cleanEnd) : `c. ${formatYearShort(newYear)}`;
                await onCreateEvent({
                  title: newTitle.trim(),
                  category: newCat,
                  description: newDesc.trim() || 'Personal timeline study pin.',
                  dateDisplay: dateLabel,
                  yearNumeric: newYear,
                  endYearNumeric: cleanEnd,
                  stream: newStream,
                  dateBasis: 'estimated_historical',
                  dateExplanation: 'User-posted chronological study pin.',
                  keyVerses: refs,
                });
                await reloadAll();
                setEnabledStreams((prev) => new Set([...prev, newStream]));
                setScrubberYear(newYear);
                setEraPresetId(choosePresetForYear(newYear));
                dialogRef.current?.close();
              }}
              className="px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              Save Pin to Timeline
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
};
