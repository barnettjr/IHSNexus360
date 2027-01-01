import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Highlighter,
  Languages,
  Link2,
  ListChecks,
  PlusCircle,
  Printer,
  Sparkles,
  StickyNote,
  Upload,
  X,
} from 'lucide-react';
import {
  BOOK_BY_ID,
  BOOK_CHRONOLOGY,
  BOOKS,
  compareCanonicalIds,
  extractScriptureReferences,
  formatCanonicalRef,
  parseVerseEmbeddedReferences,
} from '../data/books';
import { HIGHLIGHT_COLOR_BG, HIGHLIGHT_PALETTE, type HighlightColorKey } from '../data/highlights';
import type {
  BiblicalEvent,
  BiblicalTopic,
  CommentaryEntry,
  InterlinearWord,
  LibraryDocument,
  PersonalNote,
  ScriptureConnection,
  StudySectionsDataset,
  StudySectionTab,
  SynchronologyEntry,
} from '../types/models';
import {
  getConnectionsForVerse,
  loadBibleTranslation,
  loadCommentariesForVerse,
  loadStepBibleInterlinear,
  loadTimelineEvents,
} from '../engines/dataLoader';
import {
  DANIEL_KINGDOM_STYLE,
  STREAM_BY_ID,
  formatYearRange,
  formatYearShort,
  getSynchronologyForVerse,
  loadSynchronologyEntries,
} from '../engines/synchronologyEngine';
import {
  EMPTY_STUDY_SECTIONS,
  formatFulfillmentLabel,
  getStudyLinksForVerse,
  loadStudySections,
} from '../engines/studySectionsEngine';
import { printStudyDocument } from '../engines/printHelper';
import { userDb, type HighlightRecord } from '../db/storage';
import { RichEditorialPreview } from './RichEditorialPreview';

interface Props {
  activeBookId: string;
  activeChapter: number;
  selectedVerseId: string;
  primaryTranslation: string;
  parallelTranslation: string | null;
  availableTranslations: string[];
  fontSize: number;
  useSerif: boolean;
  inspectorTab: 'context' | 'commentary' | 'notes' | 'lexicon' | 'study';
  topics: BiblicalTopic[];
  highlightLegend: Record<HighlightColorKey, string>;
  onSetInspectorTab: (tab: 'context' | 'commentary' | 'notes' | 'lexicon' | 'study') => void;
  onNavigateChapter: (bookId: string, chapter: number) => void;
  onSelectVerse: (canonicalId: string) => void;
  onNavigateVerse: (canonicalId: string) => void;
  onSetPrimaryTranslation: (code: string) => void;
  onSetParallelTranslation: (code: string | null) => void;
  onChangeFontSize: (delta: number) => void;
  onToggleSerif: () => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenTopic: (topicId: string) => void;
  onOpenBookmarks: () => void;
  onOpenNote: (noteId: string) => void;
  onCreateNoteForVerse: (canonicalId: string, verseText: string) => void;
  onCreateNoteForPassages: (title: string, body: string) => void;
  onAskLocalAI: (prompt: string) => void;
  onSaveCommentaryToNote: (entry: CommentaryEntry, refLabel: string) => void;
  onOpenTimelineEvent: (eventId: string, yearNumeric?: number) => void;
  onOpenTimelineAtYear: (year: number, syncId?: string) => void;
  onOpenStudySection?: (tab: StudySectionTab, itemId?: string, query?: string) => void;
  onPinVerseToTimeline: (canonicalId: string, verseText: string) => void;
  onGenerateFullStudySynthesis: (canonicalId: string) => void;
  onImportCustomBibleFiles: (files: FileList | File[]) => Promise<string[]>;
}

function formatSelectionRangeLabel(bookName: string, chapter: number, verseNums: number[]): string {
  if (verseNums.length === 0) return `${bookName} ${chapter}`;
  const sorted = [...new Set(verseNums)].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
  return `${bookName} ${chapter}:${ranges.join(', ')}`;
}

interface VerseTextProps {
  text: string;
  bookId: string;
  chapter: number;
  fontSize: number;
  useSerif: boolean;
  isSelected: boolean;
  onNavigateVerse: (canonicalId: string) => void;
}

const VerseTextWithRefChips: React.FC<VerseTextProps> = React.memo(
  ({ text, bookId, chapter, fontSize, useSerif, isSelected, onNavigateVerse }) => {
    const parsed = React.useMemo(
      () => parseVerseEmbeddedReferences(text, bookId, chapter),
      [text, bookId, chapter]
    );

    return (
      <>
        <p
          className={`${useSerif ? 'font-serif-editorial' : ''} leading-[1.7] text-[var(--ink-primary)] break-words`}
          style={{ fontSize }}
        >
          {parsed.displayText}
        </p>
        {parsed.refs.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {parsed.refs.map((r) => (
              <button
                key={r.canonicalId}
                type="button"
                title={`Jump to ${r.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigateVerse(r.canonicalId);
                }}
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--bg-card)] text-[var(--bronze-btn)] border-[var(--border-selected)]/70 hover:bg-[var(--bronze-btn)] hover:text-white hover:border-[var(--bronze-btn)]'
                    : 'bg-[var(--bg-insight)] text-[var(--bronze-btn)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)]'
                }`}
              >
                {r.label} →
              </button>
            ))}
          </div>
        )}
      </>
    );
  }
);
VerseTextWithRefChips.displayName = 'VerseTextWithRefChips';

export const BibleWorkspace: React.FC<Props> = ({
  activeBookId,
  activeChapter,
  selectedVerseId,
  primaryTranslation,
  parallelTranslation,
  availableTranslations,
  fontSize,
  useSerif,
  inspectorTab,
  topics,
  highlightLegend,
  onSetInspectorTab,
  onNavigateChapter,
  onSelectVerse,
  onNavigateVerse,
  onSetPrimaryTranslation,
  onSetParallelTranslation,
  onChangeFontSize,
  onToggleSerif,
  onOpenWordStudy,
  onOpenTopic,
  onOpenBookmarks,
  onOpenNote,
  onCreateNoteForVerse,
  onCreateNoteForPassages,
  onAskLocalAI,
  onSaveCommentaryToNote,
  onOpenTimelineEvent,
  onOpenTimelineAtYear,
  onOpenStudySection,
  onPinVerseToTimeline,
  onGenerateFullStudySynthesis,
  onImportCustomBibleFiles,
}) => {
  const [verses, setVerses] = useState<string[]>([]);
  const [parallelVerses, setParallelVerses] = useState<string[] | null>(null);
  const [highlights, setHighlights] = useState<Record<string, HighlightRecord>>({});
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());
  const [connections, setConnections] = useState<ScriptureConnection[]>([]);
  const [commentaries, setCommentaries] = useState<CommentaryEntry[]>([]);
  const [interlinear, setInterlinear] = useState<InterlinearWord[]>([]);
  const [hoveredStrongs, setHoveredStrongs] = useState<string | null>(null);
  const [verseNotes, setVerseNotes] = useState<PersonalNote[]>([]);
  const [verseDocs, setVerseDocs] = useState<LibraryDocument[]>([]);
  const [timelineMatches, setTimelineMatches] = useState<BiblicalEvent[]>([]);
  const [syncEntries, setSyncEntries] = useState<SynchronologyEntry[]>([]);
  const [studySections, setStudySections] = useState<StudySectionsDataset>(EMPTY_STUDY_SECTIONS);
  const [testamentFilter, setTestamentFilter] = useState<'ALL' | 'OT' | 'NT'>('ALL');
  const [copiedToast, setCopiedToast] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const lastClickedVerseRef = React.useRef<number | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);

  const book = BOOK_BY_ID[activeBookId] || BOOKS[0];
  const eraCtx = BOOK_CHRONOLOGY[activeBookId];

  useEffect(() => {
    loadSynchronologyEntries().then(setSyncEntries).catch(() => {});
    loadStudySections().then(setStudySections).catch(() => {});
  }, []);

  const verseSync = React.useMemo(
    () => (syncEntries.length > 0 ? getSynchronologyForVerse(selectedVerseId, syncEntries, 'historical') : null),
    [selectedVerseId, syncEntries]
  );

  // Reset multi-verse selection when switching book or chapter
  useEffect(() => {
    setMultiSelectedIds([]);
    setMultiSelectMode(false);
    lastClickedVerseRef.current = null;
  }, [activeBookId, activeChapter]);

  // Auto-scroll to the selected verse when navigating via a clickable reference chip or jump link
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || verses.length === 0) return;
    const el = container.querySelector<HTMLElement>(`[data-verse-id="${selectedVerseId}"]`);
    if (!el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const isVisible = eRect.top >= cRect.top + 16 && eRect.bottom <= cRect.bottom - 16;
    if (!isVisible) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedVerseId, verses]);

  // Load chapter text
  useEffect(() => {
    let cancelled = false;
    loadBibleTranslation(primaryTranslation).then((data) => {
      if (!cancelled) setVerses(data[activeBookId]?.[activeChapter - 1] || []);
    });
    if (parallelTranslation) {
      loadBibleTranslation(parallelTranslation).then((data) => {
        if (!cancelled) setParallelVerses(data[activeBookId]?.[activeChapter - 1] || []);
      });
    } else {
      setParallelVerses(null);
    }
    return () => {
      cancelled = true;
    };
  }, [activeBookId, activeChapter, primaryTranslation, parallelTranslation]);

  // Load user highlights & bookmarks
  const reloadUserMarks = async () => {
    const [hlArr, bmArr] = await Promise.all([userDb.highlights.toArray(), userDb.bookmarks.toArray()]);
    setHighlights(Object.fromEntries(hlArr.map((h) => [h.canonicalId, h])));
    setBookmarks(new Set(bmArr.map((b) => b.canonicalId)));
  };
  useEffect(() => {
    reloadUserMarks();
    const onSynced = () => {
      reloadUserMarks();
    };
    window.addEventListener('ihs-userdb-synced', onSynced);
    return () => window.removeEventListener('ihs-userdb-synced', onSynced);
  }, [activeBookId, activeChapter]);

  // Load verse context (connections, commentaries, STEPBible interlinear, notes, docs, timeline)
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getConnectionsForVerse(selectedVerseId),
      loadCommentariesForVerse(selectedVerseId),
      loadStepBibleInterlinear(selectedVerseId),
      userDb.notes.where('linkedRefs').equals(selectedVerseId).toArray(),
      userDb.libraryDocuments.where('linkedRefs').equals(selectedVerseId).toArray(),
      loadTimelineEvents(),
    ]).then(([conns, comms, inter, notes, docs, allEvents]) => {
      if (cancelled) return;
      setConnections(conns);
      setCommentaries(comms);
      setInterlinear(inter);
      setVerseNotes(notes);
      setVerseDocs(docs);
      const bk = selectedVerseId.split('.')[0];
      const chPref = selectedVerseId.split('.').slice(0, 2).join('.') + '.';
      const bookObj = BOOK_BY_ID[bk];
      const scored = allEvents
        .map((ev) => {
          // Guard against cross-era theological references (e.g. Creation 4000 BC citing COL.1.16 on Colossians 1!)
          const isCrossTestamentEcho =
            (bookObj?.testament === 'NT' && ev.yearNumeric < -15) ||
            (bookObj?.testament === 'OT' && ev.yearNumeric > 0);
          let score = 0;
          if (ev.keyVerses.includes(selectedVerseId)) score = isCrossTestamentEcho ? 25 : 100;
          else if (ev.keyVerses.some((k) => k.startsWith(chPref))) score = isCrossTestamentEcho ? 18 : 85;
          else if (ev.keyVerses.some((k) => k.startsWith(`${bk}.`))) score = isCrossTestamentEcho ? 12 : 70;
          else if (eraCtx && ev.category.toLowerCase() === eraCtx.category.toLowerCase()) {
            score = Math.max(15, 55 - Math.abs(ev.yearNumeric - eraCtx.anchorYear) / 40);
          }
          // Boost chronological proximity to the book's actual historical anchor year
          if (eraCtx && !isCrossTestamentEcho && score > 0) {
            score += Math.max(0, 25 - Math.abs(ev.yearNumeric - eraCtx.anchorYear) / 30);
          }
          return { score, ev };
        })
        .filter((x) => x.score >= 20)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((x) => x.ev);
      setTimelineMatches(scored);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedVerseId, eraCtx]);

  const selectedVerseNum = Number(selectedVerseId.split('.')[2]) || 1;
  const selectedVerseText = verses[selectedVerseNum - 1] || '';
  const linkedTopics = topics.filter((t) => t.keyVerses.includes(selectedVerseId));

  // Deduplicated lexicon entries for right-hand Lexicon panel
  const uniqueLexicon = React.useMemo(() => {
    const out: InterlinearWord[] = [];
    const seen = new Set<string>();
    for (const tok of interlinear) {
      if (tok.strongsNumber && tok.lexicon && !seen.has(tok.strongsNumber)) {
        seen.add(tok.strongsNumber);
        out.push(tok);
      }
    }
    return out;
  }, [interlinear]);

  // Active target verses (either multi-selected set or single active verse)
  const activeTargetIds = React.useMemo(() => {
    if (multiSelectedIds.length > 0) return [...multiSelectedIds].sort(compareCanonicalIds);
    return [selectedVerseId];
  }, [multiSelectedIds, selectedVerseId]);

  const activeTargetSet = React.useMemo(() => new Set(activeTargetIds), [activeTargetIds]);
  const isMultiActive = multiSelectedIds.length > 1 || multiSelectMode;

  const selectionRangeLabel = React.useMemo(() => {
    const nums = activeTargetIds
      .map((id) => Number(id.split('.')[2]))
      .filter((n) => Number.isInteger(n) && n > 0);
    return formatSelectionRangeLabel(book.name, activeChapter, nums);
  }, [activeTargetIds, book.name, activeChapter]);

  const handleVerseClick = (cid: string, vNum: number, e: React.MouseEvent) => {
    if (e.shiftKey && lastClickedVerseRef.current !== null) {
      const lo = Math.min(lastClickedVerseRef.current, vNum);
      const hi = Math.max(lastClickedVerseRef.current, vNum);
      const range: string[] = [];
      for (let v = lo; v <= hi; v++) range.push(`${activeBookId}.${activeChapter}.${v}`);
      setMultiSelectedIds(range);
      setMultiSelectMode(true);
      onSelectVerse(cid);
      return;
    }

    if (multiSelectMode || e.metaKey || e.ctrlKey) {
      const base = multiSelectedIds.length > 0 ? multiSelectedIds : [selectedVerseId];
      const next = base.includes(cid) ? base.filter((x) => x !== cid) : [...base, cid];
      setMultiSelectedIds(next);
      if (!multiSelectMode && next.length > 1) setMultiSelectMode(true);
      lastClickedVerseRef.current = vNum;
      onSelectVerse(cid);
      return;
    }

    lastClickedVerseRef.current = vNum;
    if (multiSelectedIds.length > 0) setMultiSelectedIds([]);
    onSelectVerse(cid);
  };

  const toggleHighlight = async (color: string) => {
    const targets = activeTargetIds;
    const allHaveSameColor = targets.every((cid) => highlights[cid]?.color === color);
    if (allHaveSameColor) {
      await userDb.highlights.bulkDelete(targets);
    } else {
      const now = new Date().toISOString();
      await userDb.highlights.bulkPut(targets.map((canonicalId) => ({ canonicalId, color, updatedAt: now })));
    }
    reloadUserMarks();
  };

  const toggleBookmark = async () => {
    const targets = activeTargetIds;
    const allBookmarked = targets.every((cid) => bookmarks.has(cid));
    if (allBookmarked) {
      await userDb.bookmarks.bulkDelete(targets);
    } else {
      const now = new Date().toISOString();
      await userDb.bookmarks.bulkPut(
        targets.map((canonicalId) => ({
          canonicalId,
          label: formatCanonicalRef(canonicalId),
          createdAt: now,
        }))
      );
    }
    reloadUserMarks();
  };

  const formatSelectedPassagesText = () => {
    if (activeTargetIds.length <= 1) {
      return `${formatCanonicalRef(selectedVerseId)} (${primaryTranslation}) — "${selectedVerseText}"`;
    }
    const lines = activeTargetIds.map((cid) => {
      const vn = Number(cid.split('.')[2]) || 1;
      const txt = verses[vn - 1] || '';
      return `[${vn}] ${txt}`;
    });
    return `${selectionRangeLabel} (${primaryTranslation})\n${lines.join('\n')}`;
  };

  const copySelectedVerse = () => {
    navigator.clipboard.writeText(formatSelectedPassagesText());
    setCopiedToast(true);
    setTimeout(() => setCopiedToast(false), 1800);
  };

  const handleAddNoteForSelection = () => {
    if (activeTargetIds.length <= 1) {
      onCreateNoteForVerse(selectedVerseId, selectedVerseText);
      return;
    }
    const quotedLines = activeTargetIds
      .map((cid) => {
        const vn = Number(cid.split('.')[2]) || 1;
        const txt = verses[vn - 1] || '';
        return `> **${formatCanonicalRef(cid)}** — "${txt}"`;
      })
      .join('\n\n');
    onCreateNoteForPassages(`Study: ${selectionRangeLabel}`, `# ${selectionRangeLabel} (${primaryTranslation})\n\n${quotedLines}\n\n## My Notes\n\n`);
  };

  const handleStudySelectionWithAI = () => {
    if (activeTargetIds.length <= 1) {
      onGenerateFullStudySynthesis(selectedVerseId);
      return;
    }
    const passageText = activeTargetIds
      .map((cid) => {
        const vn = Number(cid.split('.')[2]) || 1;
        return `${formatCanonicalRef(cid)}: "${verses[vn - 1] || ''}"`;
      })
      .join('\n');
    onAskLocalAI(
      `Provide a structured biblical study synthesizing ${selectionRangeLabel} (${primaryTranslation}), including historical context, key cross-references, theological themes, and practical application:\n\n${passageText}`
    );
  };

  const handlePrintChapter = () => {
    const printIds = activeTargetIds.length > 1 ? activeTargetIds : verses.map((_, i) => `${activeBookId}.${activeChapter}.${i + 1}`);
    const title = activeTargetIds.length > 1 ? selectionRangeLabel : `${book.name} ${activeChapter}`;
    const items = printIds.map((cid) => {
      const idx = (Number(cid.split('.')[2]) || 1) - 1;
      const rawTxt = verses[idx] || '';
      const cleanTxt = parseVerseEmbeddedReferences(rawTxt, activeBookId, activeChapter).displayText;
      const rawPar = parallelVerses?.[idx];
      const cleanPar = rawPar ? parseVerseEmbeddedReferences(rawPar, activeBookId, activeChapter).displayText : undefined;
      return {
        ref: `${idx + 1}`,
        text: cleanTxt,
        parallelText: cleanPar,
        parallelLabel: parallelTranslation || undefined,
      };
    });
    printStudyDocument({
      title,
      subtitle: `${book.testament === 'OT' ? 'Old Testament' : 'New Testament'} · ${book.category} · ${primaryTranslation}${
        parallelTranslation ? ` / ${parallelTranslation}` : ''
      }`,
      sections: [{ kind: 'verses', items }],
    });
  };

  const stepChapter = (delta: number) => {
    const idx = BOOKS.findIndex((b) => b.id === activeBookId);
    if (delta > 0) {
      if (activeChapter < book.chapters) onNavigateChapter(activeBookId, activeChapter + 1);
      else if (idx + 1 < BOOKS.length) onNavigateChapter(BOOKS[idx + 1].id, 1);
    } else {
      if (activeChapter > 1) onNavigateChapter(activeBookId, activeChapter - 1);
      else if (idx > 0) onNavigateChapter(BOOKS[idx - 1].id, BOOKS[idx - 1].chapters);
    }
  };

  const filteredBooks = BOOKS.filter((b) => testamentFilter === 'ALL' || b.testament === testamentFilter);

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      {/* Top Toolbar (Responsive & Compact on Mobile) */}
      <div className="flex flex-wrap items-center gap-1.5 md:gap-2 px-2.5 sm:px-4 py-2 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] min-w-0">
        {/* Testament Filter (hidden on very narrow screens to save space) */}
        <div className="hidden sm:flex items-center rounded-lg overflow-hidden border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold">
          {(['ALL', 'OT', 'NT'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTestamentFilter(t)}
              className={`px-2.5 py-1.5 cursor-pointer ${
                testamentFilter === t ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)]'
              }`}
            >
              {t === 'ALL' ? 'All (66)' : t}
            </button>
          ))}
        </div>

        {/* Book & Chapter Selectors */}
        <select
          aria-label="Select Bible Book"
          value={activeBookId}
          onChange={(e) => onNavigateChapter(e.target.value, 1)}
          className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs sm:text-sm font-semibold text-[var(--ink-primary)] max-w-[132px] sm:max-w-none truncate"
        >
          {filteredBooks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Select Chapter"
          value={activeChapter}
          onChange={(e) => onNavigateChapter(activeBookId, Number(e.target.value))}
          className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs sm:text-sm font-semibold text-[var(--ink-primary)]"
        >
          {Array.from({ length: book.chapters }, (_, i) => i + 1).map((c) => (
            <option key={c} value={c}>
              Ch. {c}
            </option>
          ))}
        </select>

        {/* Highlights with Legend Tooltips + Quick Finder */}
        <div className="flex items-center gap-1.5 px-1 sm:px-2">
          {HIGHLIGHT_PALETTE.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => toggleHighlight(c.key)}
              title={`${c.name}: ${highlightLegend[c.key] || c.defaultMeaning}`}
              className={`w-4 h-4 rounded-full cursor-pointer border ${
                highlights[selectedVerseId]?.color === c.key ? 'ring-2 ring-[var(--bronze-btn)] scale-110' : 'border-black/15'
              }`}
              style={{ background: c.swatch }}
            />
          ))}
          <button
            type="button"
            onClick={onOpenBookmarks}
            title="Open Bookmarks, Highlights & Color Legend Finder"
            className="p-1 rounded-md border border-[var(--border-warm)] bg-[var(--bg-card)] text-[var(--bronze-btn)] hover:border-[var(--bronze-btn)] cursor-pointer"
          >
            <Highlighter className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Multi-Select Passages Toggle */}
        <button
          type="button"
          onClick={() => {
            if (multiSelectMode) {
              setMultiSelectMode(false);
              setMultiSelectedIds([]);
            } else {
              setMultiSelectMode(true);
              setMultiSelectedIds([selectedVerseId]);
            }
          }}
          title="Select multiple verses (or Shift+Click / Cmd+Click on desktop)"
          className={`flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
            isMultiActive
              ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
              : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-primary)] hover:border-[var(--bronze-btn)]'
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{multiSelectedIds.length > 1 ? `Selected (${multiSelectedIds.length})` : 'Select'}</span>
        </button>

        <div className="hidden lg:block flex-1" />

        {/* Translation & Parallel */}
        <select
          aria-label="Primary Translation"
          value={primaryTranslation}
          onChange={(e) => onSetPrimaryTranslation(e.target.value)}
          className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-bold text-[var(--ink-primary)] max-w-[105px] sm:max-w-none truncate"
        >
          {availableTranslations.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          aria-label="Parallel Translation"
          value={parallelTranslation || ''}
          onChange={(e) => onSetParallelTranslation(e.target.value || null)}
          className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--ink-secondary)] max-w-[115px] sm:max-w-none truncate"
        >
          <option value="">Single</option>
          {availableTranslations
            .filter((t) => t !== primaryTranslation)
            .map((t) => (
              <option key={t} value={t}>
                Parallel: {t}
              </option>
            ))}
        </select>

        <label className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold cursor-pointer hover:border-[var(--bronze-btn)]">
          <Upload className="w-3.5 h-3.5" />
          Import JSON
          <input
            type="file"
            multiple
            accept=".json"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) onImportCustomBibleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </label>

        {/* Typography (scales ALL panels & sections globally) */}
        <div className="flex items-center rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs">
          <button type="button" onClick={() => onChangeFontSize(-1)} className="px-2 py-1.5 cursor-pointer" title="Decrease text size across app">
            A-
          </button>
          <button type="button" onClick={onToggleSerif} className="px-2 py-1.5 border-x border-[var(--border-warm)] cursor-pointer font-serif-editorial">
            {useSerif ? 'Serif' : 'Sans'}
          </button>
          <button type="button" onClick={() => onChangeFontSize(1)} className="px-2 py-1.5 cursor-pointer font-bold" title="Increase text size across app">
            A+
          </button>
        </div>

        <button
          type="button"
          onClick={copySelectedVerse}
          className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{copiedToast ? 'Copied!' : 'Copy'}</span>
        </button>

        <button
          type="button"
          onClick={toggleBookmark}
          className={`flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
            bookmarks.has(selectedVerseId)
              ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
              : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
          }`}
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Bookmark</span>
        </button>

        <button
          type="button"
          onClick={handleAddNoteForSelection}
          className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold cursor-pointer"
        >
          <StickyNote className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Add Note</span>
        </button>

        <button
          type="button"
          onClick={handlePrintChapter}
          title={activeTargetIds.length > 1 ? `Print ${selectionRangeLabel}` : `Print ${book.name} ${activeChapter}`}
          className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Print</span>
        </button>

        {/* Mobile Inspector Drawer Toggle (< lg) */}
        <button
          type="button"
          onClick={() => setMobileInspectorOpen(true)}
          className="flex lg:hidden items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--bronze-btn)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Insights
        </button>
      </div>

      {/* Main Split: Full-Width Scripture Reader + Desktop Side Inspector / Mobile Slide-Over Inspector */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0 overflow-hidden relative">
        {/* Center Scripture Column */}
        <div ref={scrollContainerRef} className="flex-1 min-w-0 overflow-y-auto px-3.5 sm:px-6 md:px-10 pt-4 sm:pt-5 safe-bottom-scroll">
          <div className="max-w-4xl mx-auto min-w-0">
            <div className="flex flex-wrap items-end justify-between gap-2 pb-4 mb-5 border-b border-[var(--border-warm)]">
              <div className="min-w-0">
                <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold text-[var(--ink-primary)] break-words">
                  {book.name} {activeChapter}
                </h1>
                <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                  {book.testament === 'OT' ? 'Old Testament' : 'New Testament'} · {book.category} · {primaryTranslation}
                  {parallelTranslation ? ` / ${parallelTranslation}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onOpenStudySection && (
                  <button
                    type="button"
                    onClick={() => onOpenStudySection('books', activeBookId)}
                    title={`Open ${book.name} Book Overview, Outline, Ancient Manuscripts & Timeline`}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-selected)]/70 bg-[var(--bg-insight)] text-[var(--bronze-btn)] hover:bg-[var(--bronze-btn)] hover:text-white text-xs font-bold cursor-pointer transition-colors"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Overview</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => stepChapter(-1)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <button
                  type="button"
                  onClick={() => stepChapter(1)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold cursor-pointer"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Multi-Passage Selection Action Bar */}
            {isMultiActive && (
              <div className="sticky top-0 z-20 mb-4 p-3 rounded-xl bg-[var(--bg-selected)] border border-[var(--border-selected)] shadow-sm flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--ink-primary)]">
                    {activeTargetIds.length} {activeTargetIds.length === 1 ? 'verse' : 'verses'} selected · {selectionRangeLabel}
                  </div>
                  <div className="text-[11px] text-[var(--ink-secondary)]">
                    Tap verses to add/remove · Shift+Click to select a range
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)]">
                    {HIGHLIGHT_PALETTE.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => toggleHighlight(c.key)}
                        title={`Highlight selected (${c.name}: ${highlightLegend[c.key] || c.defaultMeaning})`}
                        className="w-4 h-4 rounded-full cursor-pointer border border-black/15 hover:scale-110 transition-transform"
                        style={{ background: c.swatch }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={toggleBookmark}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    Bookmark
                  </button>
                  <button
                    type="button"
                    onClick={copySelectedVerse}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    {copiedToast ? 'Copied!' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={handleAddNoteForSelection}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                  >
                    Note
                  </button>
                  <button
                    type="button"
                    onClick={handleStudySelectionWithAI}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] border border-[var(--bronze-btn)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    Study AI
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMultiSelectMode(false);
                      setMultiSelectedIds([]);
                    }}
                    className="px-2 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {verses.map((text, idx) => {
                const vNum = idx + 1;
                const cid = `${activeBookId}.${activeChapter}.${vNum}`;
                const isSelected = activeTargetSet.has(cid);
                const isPrimarySelected = cid === selectedVerseId;
                const hl = highlights[cid];
                const isBm = bookmarks.has(cid);
                const parText = parallelVerses?.[idx];

                return (
                  <div
                    key={cid}
                    data-verse-id={cid}
                    onClick={(e) => handleVerseClick(cid, vNum, e)}
                    className={`rounded-xl px-3.5 py-2.5 transition-colors cursor-pointer border ${
                      isSelected
                        ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                        : 'border-transparent hover:bg-[var(--bg-toolbar)]/50'
                    }`}
                    style={!isSelected && hl ? { backgroundColor: HIGHLIGHT_COLOR_BG[hl.color] } : undefined}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-1 min-w-6 px-1 h-5.5 rounded text-[11px] font-bold flex items-center justify-center gap-0.5 shrink-0 ${
                          isSelected
                            ? 'bg-[var(--gold-accent)] text-white'
                            : isBm
                              ? 'bg-[var(--bronze-btn)]/20 text-[var(--bronze-btn)]'
                              : 'bg-[var(--bg-toolbar)] text-[var(--ink-secondary)]'
                        }`}
                      >
                        {isMultiActive && isSelected && <Check className="w-3 h-3 shrink-0" />}
                        {vNum}
                      </span>

                      <div className={`flex-1 min-w-0 grid ${parText ? 'grid-cols-1 md:grid-cols-2 gap-4' : 'grid-cols-1'}`}>
                        <div className="min-w-0">
                          <VerseTextWithRefChips
                            text={text}
                            bookId={activeBookId}
                            chapter={activeChapter}
                            fontSize={fontSize}
                            useSerif={useSerif}
                            isSelected={isSelected}
                            onNavigateVerse={onNavigateVerse}
                          />

                          {/* STEPBible-Grade Word-by-Word Interlinear Ribbon when Lexicon Tab is Active */}
                          {isPrimarySelected && inspectorTab === 'lexicon' && interlinear.length > 0 && (
                            <div className="flex flex-wrap gap-2 mt-3 pt-2.5 border-t border-[var(--border-selected)]/40">
                              {interlinear.map((tok) => {
                                const isHov = Boolean(tok.strongsNumber && hoveredStrongs === tok.strongsNumber);
                                return (
                                  <button
                                    key={tok.id}
                                    type="button"
                                    onMouseEnter={() => tok.strongsNumber && setHoveredStrongs(tok.strongsNumber)}
                                    onMouseLeave={() => setHoveredStrongs(null)}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (tok.strongsNumber) onOpenWordStudy(tok.strongsNumber);
                                    }}
                                    title={`${tok.originalWord} (${tok.transliteration}) · ${tok.strongsNumber} · ${tok.morphology} — Click for Word Study`}
                                    className={`flex flex-col items-center px-2.5 py-1.5 rounded-lg border transition-all cursor-pointer ${
                                      isHov
                                        ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)] shadow-sm'
                                        : 'bg-[var(--bg-card)] border-[var(--border-selected)]/60 hover:border-[var(--bronze-btn)]'
                                    }`}
                                  >
                                    <span className="text-sm font-bold leading-tight">{tok.originalWord}</span>
                                    {tok.englishGloss && (
                                      <span
                                        className={`text-[11px] font-medium ${
                                          isHov ? 'text-white/95' : 'text-[var(--bronze-btn)]'
                                        }`}
                                      >
                                        {tok.englishGloss}
                                      </span>
                                    )}
                                    <span
                                      className={`text-[9px] font-mono ${
                                        isHov ? 'text-white/85' : 'text-[var(--ink-secondary)]'
                                      }`}
                                    >
                                      {tok.strongsNumber}
                                      {tok.morphology ? ` · ${tok.morphology}` : ''}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {parText && (
                          <div className="border-l border-[var(--border-warm)] pl-4 min-w-0">
                            <span className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">
                              {parallelTranslation}
                            </span>
                            <VerseTextWithRefChips
                              text={parText}
                              bookId={activeBookId}
                              chapter={activeChapter}
                              fontSize={fontSize}
                              useSerif={useSerif}
                              isSelected={isSelected}
                              onNavigateVerse={onNavigateVerse}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Mobile Docked Active-Verse Bar to open Insights/Lexicon Drawer (< lg) */}
        {!mobileInspectorOpen && (
          <div className="lg:hidden shrink-0 flex items-center justify-between gap-2 px-4 pt-2.5 safe-bottom-bar bg-[var(--bg-card)] border-t border-[var(--border-selected)] shadow-sm">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--ink-primary)] truncate">
                {formatCanonicalRef(selectedVerseId)}
              </div>
              <div className="text-[11px] text-[var(--ink-secondary)] truncate">
                {connections.length} refs · {commentaries.length} comm · {uniqueLexicon.length} lexicon
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onSetInspectorTab('lexicon');
                  setMobileInspectorOpen(true);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
              >
                Lexicon
              </button>
              <button
                type="button"
                onClick={() => setMobileInspectorOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
              >
                Insights ↑
              </button>
            </div>
          </div>
        )}

        {/* Right Contextual Inspector (Side panel on desktop lg+, Full-screen Drawer on mobile < lg) */}
        {mobileInspectorOpen && (
          <div
            className="lg:hidden fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]"
            onClick={() => setMobileInspectorOpen(false)}
          />
        )}
        <aside
          className={`${
            mobileInspectorOpen
              ? 'fixed inset-x-0 bottom-0 top-10 z-50 flex w-full rounded-t-2xl shadow-2xl'
              : 'hidden'
          } study-scalable lg:static lg:flex lg:w-[370px] xl:w-[410px] shrink-0 border-l border-[var(--border-warm)] bg-[var(--bg-inspector)] flex-col overflow-hidden`}
        >
          {/* Inspector Tabs */}
          <div className="flex items-center gap-1 p-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)]">
            <div className="flex-1 grid grid-cols-5 gap-1">
              {(
                [
                  ['context', 'Context', BookOpen],
                  ['commentary', 'Comment.', FileText],
                  ['notes', 'Notes', StickyNote],
                  ['lexicon', 'Lexicon', Languages],
                  ['study', 'Study', Sparkles],
                ] as const
              ).map(([id, label, Icon]) => {
                const active = inspectorTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSetInspectorTab(id)}
                    className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                      active ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-card)]'
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setMobileInspectorOpen(false)}
              aria-label="Close Insights"
              className="lg:hidden p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-4 py-3 border-b border-[var(--border-warm)]">
            <h2 className="font-serif-editorial text-xl font-bold text-[var(--ink-primary)]">
              {formatCanonicalRef(selectedVerseId)}
            </h2>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              ● 100% Local &amp; Deterministic · STEPBible + TSK + Strong&apos;s
            </p>
          </div>

          <div className="flex-1 overflow-y-auto px-3.5 sm:px-4 pt-3.5 sm:pt-4 safe-bottom-scroll space-y-4 min-w-0 break-words">
            {/* CONTEXT TAB */}
            {inspectorTab === 'context' && (
              <>
                {/* Historical Timeline, Adams Synchronology & World Empires Card */}
                {eraCtx && (
                  <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-primary)] whitespace-nowrap">
                        <Clock className="w-3.5 h-3.5 text-[var(--bronze-btn)] shrink-0" /> Stream of Time &amp; Era
                      </span>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => onPinVerseToTimeline(selectedVerseId, selectedVerseText)}
                          className="flex items-center gap-1 text-xs font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline whitespace-nowrap"
                        >
                          <PlusCircle className="w-3 h-3 shrink-0" /> Pin
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileInspectorOpen(false);
                            onOpenTimelineAtYear(
                              verseSync?.anchorYear ?? eraCtx.anchorYear,
                              verseSync?.directEntries[0]?.id
                            );
                          }}
                          className="text-xs font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline whitespace-nowrap"
                        >
                          Stream →
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-[var(--bronze-btn)] text-white">
                        {eraCtx.era}
                      </span>
                      <span className="text-xs font-mono font-semibold text-[var(--bronze-btn)]">
                        {verseSync ? verseSync.historicalYearLabel : eraCtx.dateRange}
                      </span>
                      {verseSync && verseSync.ussherYearLabel !== verseSync.historicalYearLabel && (
                        <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                          (Ussher: {verseSync.ussherYearLabel})
                        </span>
                      )}
                      {verseSync?.danielKingdom && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                          style={{
                            backgroundColor: DANIEL_KINGDOM_STYLE[verseSync.danielKingdom].bg,
                            color: DANIEL_KINGDOM_STYLE[verseSync.danielKingdom].fg,
                            borderColor: DANIEL_KINGDOM_STYLE[verseSync.danielKingdom].border,
                          }}
                        >
                          {DANIEL_KINGDOM_STYLE[verseSync.danielKingdom].short}
                        </span>
                      )}
                    </div>

                    <p className="text-sm text-[var(--ink-secondary)] leading-relaxed">{eraCtx.historicalSetting}</p>

                    {verseSync && verseSync.rulingEmpires.length > 0 && (
                      <div className="pt-2 border-t border-[var(--border-warm)] space-y-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Parallel World Empires ({formatYearShort(verseSync.anchorYear)})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {verseSync.rulingEmpires.slice(0, 4).map((emp) => (
                            <button
                              key={emp.id}
                              type="button"
                              onClick={() => {
                                setMobileInspectorOpen(false);
                                onOpenTimelineAtYear(
                                  Math.round((emp.historicalStart + emp.historicalEnd) / 2),
                                  emp.id
                                );
                              }}
                              className="text-[11px] font-semibold px-2 py-0.5 rounded-lg border bg-[var(--bg-paper)] hover:border-[var(--bronze-btn)] cursor-pointer text-left max-w-full whitespace-normal break-words"
                              style={{ borderLeftWidth: 3, borderLeftColor: STREAM_BY_ID[emp.stream].color }}
                            >
                              {emp.title.split('(')[0].trim()}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {verseSync && verseSync.contemporaryLeaders.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Contemporaries on Stream of Time
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {verseSync.contemporaryLeaders.slice(0, 5).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setMobileInspectorOpen(false);
                                onOpenTimelineAtYear(
                                  Math.round((item.historicalStart + item.historicalEnd) / 2),
                                  item.id
                                );
                              }}
                              className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--ink-primary)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer text-left max-w-full whitespace-normal break-words"
                            >
                              {item.title.split('(')[0].trim()} ({formatYearRange(item.historicalStart, item.historicalEnd)})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {timelineMatches.length > 0 && (
                      <div className="pt-2 border-t border-[var(--border-warm)] space-y-1.5">
                        {timelineMatches.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => {
                              setMobileInspectorOpen(false);
                              onOpenTimelineEvent(ev.id, ev.yearNumeric);
                            }}
                            className="w-full text-left p-1.5 rounded-lg hover:bg-[var(--bg-insight)] cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-primary)]">
                              <span className="truncate">{ev.title}</span>
                              <span className="font-mono text-xs text-[var(--bronze-btn)] shrink-0">
                                {ev.yearNumeric < 0 ? `${Math.abs(ev.yearNumeric)} BC` : `AD ${ev.yearNumeric}`}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ink-secondary)] line-clamp-2">{ev.description}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Study Sections Auto-Linked Reference Card */}
                {(() => {
                  const sLinks = getStudyLinksForVerse(selectedVerseId, selectedVerseText, studySections);
                  if (!onOpenStudySection) return null;
                  return (
                    <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-primary)] whitespace-nowrap">
                          <BookOpen className="w-3.5 h-3.5 text-[#DB2777] shrink-0" /> Study Sections
                          {sLinks.totalCount > 0 ? ` (${sLinks.totalCount})` : ''}
                        </span>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => {
                              setMobileInspectorOpen(false);
                              onOpenStudySection('books', activeBookId);
                            }}
                            className="text-xs font-bold text-[#DB2777] cursor-pointer hover:underline text-left break-words max-w-full"
                          >
                            {book.name} Overview →
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMobileInspectorOpen(false);
                              onOpenStudySection('concordance');
                            }}
                            className="text-xs font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline whitespace-nowrap"
                          >
                            Concordance →
                          </button>
                        </div>
                      </div>

                      {sLinks.prophecies.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                            Prophecies &amp; Fulfillments
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sLinks.prophecies.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setMobileInspectorOpen(false);
                                  onOpenStudySection('prophecies', p.id);
                                }}
                                className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 border border-rose-300 dark:border-rose-700 hover:border-[#DB2777] cursor-pointer text-left max-w-full whitespace-normal break-words"
                              >
                                {p.title} <span className="opacity-75">({formatFulfillmentLabel(p.fulfillmentType)})</span> →
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {sLinks.harmony.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                            Harmony of the Gospels
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sLinks.harmony.map((h) => {
                              const gCount = [h.matthew, h.mark, h.luke, h.john].filter((g) => g.length > 0).length;
                              return (
                                <button
                                  key={h.id}
                                  type="button"
                                  onClick={() => {
                                    setMobileInspectorOpen(false);
                                    onOpenStudySection('harmony', h.id);
                                  }}
                                  className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200 border border-sky-300 dark:border-sky-700 cursor-pointer text-left max-w-full whitespace-normal break-words"
                                >
                                  #{h.order} {h.title} ({gCount} Gospel{gCount === 1 ? '' : 's'}) →
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {sLinks.prayers.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                            Prayers of the Bible
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sLinks.prayers.map((pr) => (
                              <button
                                key={pr.id}
                                type="button"
                                onClick={() => {
                                  setMobileInspectorOpen(false);
                                  onOpenStudySection('prayers', pr.id);
                                }}
                                className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-700 cursor-pointer text-left max-w-full whitespace-normal break-words"
                              >
                                {pr.title} ({pr.speaker}) →
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {sLinks.measures.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                            Weights, Measures &amp; Currency
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sLinks.measures.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setMobileInspectorOpen(false);
                                  onOpenStudySection('measures', m.id);
                                }}
                                className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 cursor-pointer text-left max-w-full whitespace-normal break-words"
                              >
                                {m.name}: {m.imperialDisplay} ({m.metricDisplay}) →
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {sLinks.dictionary.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                            Bible Dictionary
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {sLinks.dictionary.map((d) => (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() => {
                                  setMobileInspectorOpen(false);
                                  onOpenStudySection('dictionary', d.id);
                                }}
                                className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer text-left max-w-full whitespace-normal break-words"
                              >
                                {d.term} →
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Commentary Preview */}
                {commentaries.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5 min-w-0 overflow-hidden break-words">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-xs font-bold text-[var(--ink-primary)]">
                        Bible Commentary ({commentaries.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => onSetInspectorTab('commentary')}
                        className="text-xs font-bold text-[var(--bronze-btn)] cursor-pointer shrink-0 hover:underline"
                      >
                        Read Full →
                      </button>
                    </div>
                    <div className="text-xs font-bold text-[var(--bronze-btn)]">{commentaries[0].source}</div>
                    <p className="font-serif-editorial text-sm text-[var(--ink-primary)] line-clamp-5 leading-relaxed">
                      {commentaries[0].text}
                    </p>
                  </div>
                )}

                {/* Cross References */}
                <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0 overflow-hidden break-words">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-primary)]">
                      <Link2 className="w-3.5 h-3.5 text-[var(--bronze-btn)] shrink-0" /> Cross References
                    </span>
                    <span className="text-xs font-bold text-[var(--ink-secondary)]">{connections.length}</span>
                  </div>
                  {connections.length === 0 ? (
                    <p className="text-xs text-[var(--ink-secondary)]">No direct cross-references recorded for this verse.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {connections.slice(0, 8).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setMobileInspectorOpen(false);
                            onNavigateVerse(c.otherRef);
                          }}
                          className="w-full text-left p-2 rounded-lg bg-[var(--bg-paper)] hover:bg-[var(--bg-insight)] border border-[var(--border-warm)]/60 cursor-pointer min-w-0 overflow-hidden break-words"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="text-xs font-bold text-sky-800 dark:text-sky-300">▸ {c.otherLabel}</span>
                            <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-insight)] text-[var(--bronze-btn)]">
                              {c.relationshipType.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--ink-secondary)] line-clamp-2 mt-0.5">{c.explanation}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Linked Notes & Library Docs */}
                {(verseNotes.length > 0 || verseDocs.length > 0) && (
                  <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-xs font-bold text-[var(--ink-primary)]">
                        Personal Notes ({verseNotes.length}) &amp; Docs ({verseDocs.length})
                      </span>
                      {verseNotes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onSetInspectorTab('notes')}
                          className="text-xs font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline"
                        >
                          View Full →
                        </button>
                      )}
                    </div>
                    {verseNotes.map((n) => (
                      <div key={n.id} className="p-2.5 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)]/60 space-y-1.5 min-w-0 overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <span className="text-xs font-bold text-[var(--ink-primary)] break-words min-w-0">{n.title}</span>
                          <button
                            type="button"
                            onClick={() => onOpenNote(n.id)}
                            className="text-[11px] font-bold text-[var(--bronze-btn)] hover:underline cursor-pointer shrink-0"
                          >
                            Edit →
                          </button>
                        </div>
                        <RichEditorialPreview
                          content={n.content}
                          fontSize={Math.max(12, fontSize - 2.5)}
                          onNavigateVerse={(refCid) => {
                            setMobileInspectorOpen(false);
                            onNavigateVerse(refCid);
                          }}
                          onOpenWordStudy={onOpenWordStudy}
                          topics={topics}
                          onOpenTopic={onOpenTopic}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* COMMENTARY TAB */}
            {inspectorTab === 'commentary' && (
              <div className="space-y-3">
                {commentaries.length === 0 ? (
                  <p className="text-xs text-[var(--ink-secondary)]">
                    No classic commentary entry found for {formatCanonicalRef(selectedVerseId)}.
                  </p>
                ) : (
                  commentaries.map((entry, idx) => (
                    <div key={idx} className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0 overflow-hidden break-words">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="text-xs font-bold text-[var(--bronze-btn)]">{entry.source}</span>
                        <button
                          type="button"
                          onClick={() => onSaveCommentaryToNote(entry, formatCanonicalRef(selectedVerseId))}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[var(--bg-insight)] text-[var(--bronze-btn)] cursor-pointer shrink-0"
                        >
                          Save to Note
                        </button>
                      </div>
                      <p className="font-serif-editorial text-sm leading-relaxed text-[var(--ink-primary)] whitespace-pre-line">
                        {entry.text}
                      </p>
                      {(() => {
                        const commRefs = extractScriptureReferences(entry.text).slice(0, 12);
                        if (commRefs.length === 0) return null;
                        return (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {commRefs.map((refCid) => (
                              <button
                                key={refCid}
                                type="button"
                                onClick={() => {
                                  setMobileInspectorOpen(false);
                                  onNavigateVerse(refCid);
                                }}
                                className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer"
                              >
                                {formatCanonicalRef(refCid)} →
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* NOTES TAB (Shows FULL Formatted Notes right in Sidebar!) */}
            {inspectorTab === 'notes' && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={handleAddNoteForSelection}
                  className="w-full py-2.5 rounded-xl bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                >
                  + New Note Linked to {activeTargetIds.length > 1 ? selectionRangeLabel : formatCanonicalRef(selectedVerseId)}
                </button>
                {verseNotes.length === 0 ? (
                  <p className="text-xs text-[var(--ink-secondary)]">
                    No notes linked to this verse yet. Any note mentioning {formatCanonicalRef(selectedVerseId)} will automatically appear here in full.
                  </p>
                ) : (
                  verseNotes.map((n) => (
                    <div
                      key={n.id}
                      className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-[var(--border-warm)]">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[var(--ink-primary)] break-words">{n.title}</div>
                          <div className="text-[11px] text-[var(--ink-secondary)]">
                            {n.folder} · {n.linkedRefs.length} refs
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenNote(n.id)}
                          className="text-xs font-bold px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer shrink-0"
                        >
                          Open Editor →
                        </button>
                      </div>
                      <RichEditorialPreview
                        content={n.content}
                        fontSize={Math.max(12.5, fontSize - 2)}
                        onNavigateVerse={(refCid) => {
                          setMobileInspectorOpen(false);
                          onNavigateVerse(refCid);
                        }}
                        onOpenWordStudy={onOpenWordStudy}
                        topics={topics}
                        onOpenTopic={onOpenTopic}
                      />
                    </div>
                  ))
                )}
              </div>
            )}

            {/* LEXICON TAB (STEPBible TAGNT / TAHOT) */}
            {inspectorTab === 'lexicon' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="font-bold text-[var(--ink-primary)]">
                    STEPBible Interlinear ({uniqueLexicon.length} words)
                  </span>
                  <span className="text-[10px] text-[var(--ink-secondary)]">CC BY 4.0 · Hover to sync</span>
                </div>
                {uniqueLexicon.length === 0 ? (
                  <p className="text-xs text-[var(--ink-secondary)]">Loading STEPBible interlinear for this verse...</p>
                ) : (
                  uniqueLexicon.map((tok) => {
                    const w = tok.lexicon!;
                    const isHov = hoveredStrongs === w.strongsNumber;
                    return (
                      <div
                        key={tok.id}
                        onMouseEnter={() => setHoveredStrongs(w.strongsNumber)}
                        onMouseLeave={() => setHoveredStrongs(null)}
                        className={`p-3 rounded-xl border transition-all space-y-1.5 min-w-0 overflow-hidden break-words ${
                          isHov
                            ? 'bg-[var(--bg-selected)] border-[var(--bronze-btn)] shadow-sm'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                          <span className="text-lg font-bold text-[var(--ink-primary)]">{w.originalScript}</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {tok.morphology && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-insight)] text-[var(--ink-secondary)]">
                                {tok.morphology}
                              </span>
                            )}
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--bronze-btn)] text-white">
                              {w.strongsNumber}
                            </span>
                          </div>
                        </div>
                        <div className="text-xs text-[var(--bronze-btn)] font-semibold">
                          {w.transliteration} · {w.language} {tok.englishGloss ? `· "${tok.englishGloss}"` : ''}
                        </div>
                        <p className="text-sm font-semibold text-[var(--ink-primary)]">{w.shortDefinition}</p>
                        {w.fullDefinition && w.fullDefinition !== w.shortDefinition && (
                          <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">{w.fullDefinition}</p>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenWordStudy(w.strongsNumber)}
                          className="text-xs font-bold text-[var(--bronze-btn)] hover:underline cursor-pointer pt-1"
                        >
                          Word Study &amp; Exact Occurrences →
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* STUDY TAB (Full Study Synthesis) */}
            {inspectorTab === 'study' && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => onGenerateFullStudySynthesis(selectedVerseId)}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[var(--bronze-btn)] hover:bg-[var(--bronze-btn-hover)] text-white text-sm font-bold cursor-pointer shadow-sm"
                >
                  <Sparkles className="w-4 h-4" />
                  Generate Full Study Synthesis
                </button>

                <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0 overflow-hidden break-words">
                  <div className="text-sm font-bold text-[var(--ink-primary)]">Sources Ready to Synthesize</div>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    Queued in background so you can keep reading while IHS Nexus 360 builds a structured study for{' '}
                    {formatCanonicalRef(selectedVerseId)}:
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 text-xs font-bold text-[var(--bronze-btn)]">
                    <div>• {connections.length} Scriptures</div>
                    <div>• {linkedTopics.length} Topics</div>
                    <div>• {commentaries.length} Commentaries</div>
                    <div>• {verseNotes.length} Personal Notes</div>
                    <div>• {uniqueLexicon.length} Lexicon Words</div>
                    <div>• {timelineMatches.length} Timeline Events</div>
                  </div>
                </div>

                {selectedVerseText && (
                  <div className="p-3 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-warm)] text-center italic font-serif-editorial text-sm text-[var(--ink-secondary)] min-w-0 overflow-hidden break-words">
                    &ldquo;{parseVerseEmbeddedReferences(selectedVerseText, activeBookId, activeChapter).displayText}&rdquo; —{' '}
                    {formatCanonicalRef(selectedVerseId)}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
