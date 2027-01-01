import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  FilePlus,
  FileText,
  FolderOpen,
  Languages,
  Loader2,
  Mic,
  Pencil,
  Printer,
  Search,
  Sparkles,
  StickyNote,
  Sun,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { BOOK_BY_ID, compareCanonicalIds, extractScriptureReferences, formatCanonicalRef } from '../data/books';
import type {
  AppJob,
  BiblicalTopic,
  DailyDevotional,
  LexiconWord,
  LibraryDocument,
  LocalAIConfig,
  LocalAIResponse,
  PersonalNote,
  SermonItem,
  StudySectionsDataset,
  StudySectionTab,
} from '../types/models';
import {
  getSermonArchiveStats,
  getVerseTextSync,
  loadDevotionals,
  loadFullSermonDetail,
  loadSermons,
  loadStrongsLexicon,
  loadStrongsOccurrences,
} from '../engines/dataLoader';
import { runUnifiedLocalSearch, type UnifiedSearchHit } from '../engines/searchAndOcrEngine';
import {
  buildLexiconSearchIndex,
  compileSearchQuery,
  foldSearchText,
  matchRelevantTopicsForDocument,
  scoreFoldedField,
  scoreIndexedLexiconWord,
  scoreTextField,
} from '../engines/searchRanking';
import { findMatchingTopic } from '../engines/topicChainEngine';
import { printStudyDocument } from '../engines/printHelper';
import {
  EMPTY_STUDY_SECTIONS,
  getStudyLinksForStrongs,
  loadStudySections,
} from '../engines/studySectionsEngine';
import { userDb } from '../db/storage';
import { CollapsibleLinksBar } from './CollapsibleLinksBar';
import { RichEditorialPreview } from './RichEditorialPreview';

// ============================================================================
// 1. DEVOTIONALS VIEW (Spurgeon's Morning & Evening — All 366 Days)
// ============================================================================
export const DevotionalsView: React.FC<{
  fontSize: number;
  onNavigateVerse: (cid: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onJournalDevotional: (dev: DailyDevotional, timeOfDay: 'morning' | 'evening') => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({ fontSize, onNavigateVerse, onOpenWordStudy, onJournalDevotional, onAskLocalAI }) => {
  const now = new Date();
  const [allDevs, setAllDevs] = useState<Record<string, DailyDevotional>>({});
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [day, setDay] = useState(now.getDate());
  const [timeTab, setTimeTab] = useState<'both' | 'morning' | 'evening'>('both');
  const [search, setSearch] = useState('');
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [mobileShowCalendar, setMobileShowCalendar] = useState(false);

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  useEffect(() => {
    loadDevotionals().then(setAllDevs);
    const loadProgress = () =>
      userDb.devotionalProgress.toArray().then((rows) => setCompleted(new Set(rows.map((r) => r.key))));
    loadProgress();
    window.addEventListener('ihs-userdb-synced', loadProgress);
    return () => window.removeEventListener('ihs-userdb-synced', loadProgress);
  }, []);

  const currentKey = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const activeDev = allDevs[currentKey];

  const toggleCompleted = async () => {
    if (completed.has(currentKey)) {
      await userDb.devotionalProgress.delete(currentKey);
      const next = new Set(completed);
      next.delete(currentKey);
      setCompleted(next);
    } else {
      await userDb.devotionalProgress.put({ key: currentKey, completedAt: new Date().toISOString() });
      setCompleted(new Set([...completed, currentKey]));
    }
  };

  const searchHits = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return [];
    const scored: Array<{ score: number; d: DailyDevotional }> = [];
    for (const d of Object.values(allDevs)) {
      const dateSc = scoreTextField(d.dateLabel, compiled, { exact: 1000, startWord: 900, prefix: 800, word: 700, wordPrefix: 550, allTokens: 500, substring: 300 });
      const refSc = Math.max(
        scoreTextField(d.morning.reference || '', compiled, { exact: 960, startWord: 880, prefix: 780, word: 680, wordPrefix: 520, allTokens: 480, substring: 280 }),
        scoreTextField(d.evening.reference || '', compiled, { exact: 960, startWord: 880, prefix: 780, word: 680, wordPrefix: 520, allTokens: 480, substring: 280 })
      );
      const quoteSc = Math.max(
        scoreTextField(d.morning.quote, compiled, { exact: 840, startWord: 760, prefix: 680, word: 620, wordPrefix: 460, allTokens: 440, substring: 220 }),
        scoreTextField(d.evening.quote, compiled, { exact: 840, startWord: 760, prefix: 680, word: 620, wordPrefix: 460, allTokens: 440, substring: 220 })
      );
      const bodySc =
        Math.max(dateSc, refSc, quoteSc) < 620
          ? Math.max(
              scoreTextField(d.morning.body, compiled, { exact: 520, startWord: 460, prefix: 400, word: 360, wordPrefix: 240, allTokens: 260, substring: 120 }),
              scoreTextField(d.evening.body, compiled, { exact: 520, startWord: 460, prefix: 400, word: 360, wordPrefix: 240, allTokens: 260, substring: 120 })
            )
          : 0;
      const best = Math.max(dateSc, refSc, quoteSc, bodySc);
      if (best > 0) scored.push({ score: best, d });
    }
    scored.sort((a, b) => b.score - a.score || a.d.key.localeCompare(b.d.key));
    return scored.slice(0, 40).map((x) => x.d);
  }, [allDevs, search]);

  const renderCard = (label: 'Morning' | 'Evening', reading: DailyDevotional['morning']) => {
    const refs = extractScriptureReferences(`${reading.reference} ${reading.quote} ${reading.body}`).slice(0, 6);
    return (
      <div className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 shadow-xs min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-[var(--bg-insight)] text-[var(--bronze-btn)]">
            {label} Reading · C. H. Spurgeon
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {activeDev && (
              <>
                <button
                  type="button"
                  onClick={() => onJournalDevotional(activeDev, label === 'Morning' ? 'morning' : 'evening')}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer"
                >
                  Journal Reflection
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskLocalAI(
                      `Reflect biblically on Spurgeon's ${activeDev.dateLabel} ${label} devotional (${reading.reference}): "${reading.quote}". Connect it to related Scripture.`
                    )
                  }
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white cursor-pointer"
                >
                  Reflect with Local AI
                </button>
              </>
            )}
          </div>
        </div>

        {reading.quote && (
          <blockquote
            className="border-l-4 border-[var(--bronze-btn)] bg-[var(--bg-insight)] px-3.5 sm:px-4 py-3 rounded-r-xl font-serif-editorial italic text-[var(--ink-primary)] break-words"
            style={{ fontSize }}
          >
            &ldquo;{reading.quote}&rdquo;
            {reading.reference && (
              <div className="not-italic text-xs font-bold text-[var(--bronze-btn)] mt-1">— {reading.reference}</div>
            )}
          </blockquote>
        )}

        {refs.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {refs.map((cid) => (
              <button
                key={cid}
                type="button"
                onClick={() => onNavigateVerse(cid)}
                className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] cursor-pointer"
              >
                {formatCanonicalRef(cid)} →
              </button>
            ))}
          </div>
        )}

        <RichEditorialPreview content={reading.body} fontSize={fontSize} onNavigateVerse={onNavigateVerse} onOpenWordStudy={onOpenWordStudy} />
      </div>
    );
  };

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      {/* Left Calendar & Search (Full screen on mobile when picking date; side pane on md+) */}
      <aside
        className={`${
          mobileShowCalendar ? 'flex' : 'hidden'
        } md:flex w-full md:w-[300px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] px-4 pt-4 safe-bottom-scroll flex-col gap-3 overflow-y-auto min-w-0`}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-serif-editorial text-lg font-bold flex items-center gap-2">
              <Sun className="w-4 h-4 text-[var(--bronze-btn)]" /> Morning &amp; Evening
            </h2>
            <p className="text-xs text-[var(--ink-secondary)]">
              Charles H. Spurgeon · {completed.size} / 366 days read
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileShowCalendar(false)}
            className="md:hidden px-4 py-2 min-h-[40px] rounded-xl bg-[var(--bronze-btn)] text-white text-sm font-bold cursor-pointer shrink-0 shadow-xs"
          >
            Done
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Month"
            value={month}
            onChange={(e) => {
              const m = Number(e.target.value);
              setMonth(m);
              setDay((d) => Math.min(d, DAYS_IN_MONTH[m - 1]));
            }}
            className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold"
          >
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setMonth(now.getMonth() + 1);
              setDay(now.getDate());
              setMobileShowCalendar(false);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold cursor-pointer"
          >
            Today
          </button>
        </div>

        {/* 7-Column Calendar Grid */}
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: DAYS_IN_MONTH[month - 1] }, (_, i) => i + 1).map((d) => {
            const k = `${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            const isSel = d === day;
            const isDone = completed.has(k);
            return (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setDay(d);
                  setMobileShowCalendar(false);
                }}
                className={`h-8 rounded-lg text-xs font-semibold flex flex-col items-center justify-center cursor-pointer border ${
                  isSel
                    ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                    : isDone
                      ? 'bg-emerald-500/15 border-emerald-600/40 text-[var(--ink-primary)]'
                      : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                }`}
              >
                {d}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--ink-secondary)]" />
          <input
            type="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search all 366 devotionals..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
          />
        </div>

        {search.trim() && (
          <div className="space-y-1.5">
            {searchHits.map((d) => (
              <button
                key={d.key}
                type="button"
                onClick={() => {
                  setMonth(d.month);
                  setDay(d.day);
                  setMobileShowCalendar(false);
                }}
                className="w-full text-left p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs cursor-pointer hover:border-[var(--bronze-btn)]"
              >
                <div className="font-bold text-[var(--bronze-btn)]">{d.dateLabel}</div>
                <div className="text-xs text-[var(--ink-secondary)] line-clamp-2">{d.morning.quote || d.evening.quote}</div>
              </button>
            ))}
          </div>
        )}
      </aside>

      {/* Right Reading Area */}
      <div className={`${mobileShowCalendar ? 'hidden' : 'flex'} md:flex flex-1 flex-col min-w-0 overflow-hidden`}>
        <div className="md:hidden px-3 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileShowCalendar(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--bronze-btn)] text-sm font-bold text-[var(--bronze-btn)] shadow-xs active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Pick Date (366 Days)</span>
          </button>
          <span className="text-xs font-semibold text-[var(--ink-secondary)]">{completed.size}/366 read</span>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 md:px-8 pt-3.5 sm:pt-6 md:pt-8 safe-bottom-scroll min-w-0">
          <div className="max-w-4xl mx-auto space-y-5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-warm)]">
              <div className="min-w-0">
                <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold">{activeDev?.dateLabel || `${MONTHS[month - 1]} ${day}`}</h1>
                <p className="text-xs text-[var(--ink-secondary)]">Spurgeon&apos;s Morning and Evening · 100% Offline</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold overflow-hidden">
                  {(['both', 'morning', 'evening'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTimeTab(t)}
                      className={`px-3 py-1.5 capitalize cursor-pointer ${
                        timeTab === t ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!activeDev) return;
                    const secs = [];
                    if (timeTab === 'both' || timeTab === 'morning') {
                      if (activeDev.morning.quote) {
                        secs.push({
                          kind: 'quote' as const,
                          heading: 'Morning Reading',
                          text: activeDev.morning.quote,
                          attribution: activeDev.morning.reference,
                        });
                      }
                      secs.push({ kind: 'markdown' as const, content: activeDev.morning.body });
                    }
                    if (timeTab === 'both' || timeTab === 'evening') {
                      if (activeDev.evening.quote) {
                        secs.push({
                          kind: 'quote' as const,
                          heading: 'Evening Reading',
                          text: activeDev.evening.quote,
                          attribution: activeDev.evening.reference,
                        });
                      }
                      secs.push({ kind: 'markdown' as const, content: activeDev.evening.body });
                    }
                    printStudyDocument({
                      title: `${activeDev.dateLabel} — Morning & Evening`,
                      subtitle: 'Charles H. Spurgeon · Daily Devotional',
                      sections: secs,
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border bg-[var(--bg-card)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={toggleCompleted}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                    completed.has(currentKey)
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {completed.has(currentKey) ? 'Read' : 'Mark Read'}
                </button>
              </div>
            </div>

            {activeDev ? (
              <div className="space-y-5">
                {(timeTab === 'both' || timeTab === 'morning') && renderCard('Morning', activeDev.morning)}
                {(timeTab === 'both' || timeTab === 'evening') && renderCard('Evening', activeDev.evening)}
              </div>
            ) : (
              <p className="text-sm text-[var(--ink-secondary)]">Loading devotional...</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. DISCOVER & UNIFIED SEARCH
// ============================================================================
export const DiscoverSearchView: React.FC<{
  primaryTranslation: string;
  onNavigateVerse: (cid: string) => void;
  onOpenTopic: (id: string) => void;
  onOpenPerson: (id: string) => void;
  onOpenPlace: (id: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenNote: (id: string) => void;
  onOpenLibraryDoc: (id: string) => void;
  onOpenStudySection?: (tab: StudySectionTab, itemId?: string, query?: string) => void;
}> = ({
  primaryTranslation,
  onNavigateVerse,
  onOpenTopic,
  onOpenPerson,
  onOpenPlace,
  onOpenWordStudy,
  onOpenNote,
  onOpenLibraryDoc,
  onOpenStudySection,
}) => {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<UnifiedSearchHit[]>([]);
  const [filter, setFilter] = useState<string>('all');
  const [loading, setLoading] = useState(false);

  const runSearch = async (q: string) => {
    const clean = q.trim();
    if (!clean) {
      setHits([]);
      return;
    }
    setLoading(true);
    const res = await runUnifiedLocalSearch(clean, primaryTranslation);
    setHits(res);
    setLoading(false);
  };

  const visible = filter === 'all' ? hits : hits.filter((h) => h.type === filter);

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      <div className="p-3.5 sm:p-5 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] space-y-3 min-w-0">
        <h1 className="font-serif-editorial text-xl sm:text-2xl font-bold">Discover &amp; Unified Local Search</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(query);
          }}
          className="flex flex-col sm:flex-row gap-2 min-w-0"
        >
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 absolute left-3 top-3 text-[var(--ink-secondary)]" />
            <input
              type="search"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search concepts, references ('John 3:16'), Strong's ('G2962'), people, places, notes..."
              className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[var(--bronze-btn)] text-white text-sm font-bold cursor-pointer shrink-0"
          >
            {loading ? 'Searching...' : 'Search'}
          </button>
        </form>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {['all', 'verse', 'study', 'topic', 'person', 'place', 'word', 'note', 'library'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-semibold capitalize cursor-pointer border shrink-0 ${
                filter === f
                  ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
              }`}
            >
              {f === 'study' ? 'Study Sections' : f} ({f === 'all' ? hits.length : hits.filter((h) => h.type === f).length})
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
        <div className="max-w-4xl mx-auto space-y-2.5 min-w-0">
          {hits.length === 0 && !loading && (
            <div className="text-center py-14 space-y-3 text-[var(--ink-secondary)]">
              <Search className="w-9 h-9 mx-auto text-[var(--gold-accent)]" />
              <p className="text-sm font-semibold text-[var(--ink-primary)]">
                Search across all 66 Bible books, Study Sections (Dictionary, Prayers, Harmony, Measures &amp; Prophecies), 14,197 Strong&apos;s words, 5,333 topics, people, places, notes &amp; library
              </p>
              <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                {["God's faithfulness", 'John 3:16', 'Abba', 'G5485', 'David', 'Jerusalem'].map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => {
                      setQuery(ex);
                      runSearch(ex);
                    }}
                    className="text-xs font-semibold px-3 py-1 rounded-full bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-[var(--bronze-btn)] cursor-pointer"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          )}
          {visible.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => {
                if (h.type === 'verse') onNavigateVerse(h.targetId);
                else if (h.type === 'topic') onOpenTopic(h.targetId);
                else if (h.type === 'person') onOpenPerson(h.targetId);
                else if (h.type === 'place') onOpenPlace(h.targetId);
                else if (h.type === 'word') onOpenWordStudy(h.targetId);
                else if (h.type === 'note') onOpenNote(h.targetId);
                else if (h.type === 'library') onOpenLibraryDoc(h.targetId);
                else if (h.type === 'study') onOpenStudySection?.(h.studyTab || 'dictionary', h.targetId);
              }}
              className="w-full text-left p-3.5 sm:p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer space-y-1 min-w-0 overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <span className="font-bold text-sm text-[var(--ink-primary)] break-words">{h.title}</span>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] shrink-0">
                  {h.subtitle}
                </span>
              </div>
              <p className="font-serif-editorial text-sm text-[var(--ink-secondary)] line-clamp-2 break-words">{h.snippet}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. STUDY ASSISTANT (Local WebGPU / Ollama / LM Studio / Deterministic)
// ============================================================================
export const StudyAssistantView: React.FC<{
  responses: LocalAIResponse[];
  aiConfig: LocalAIConfig;
  selectedVerseId: string;
  topics: BiblicalTopic[];
  fontSize: number;
  isRunningStudy: boolean;
  onAsk: (question: string, entireAppScope: boolean) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenTopic: (topicId: string) => void;
  onSaveResponseToNote: (res: LocalAIResponse) => void;
  onOpenSettings: () => void;
}> = ({
  responses,
  aiConfig,
  selectedVerseId,
  topics,
  fontSize,
  isRunningStudy,
  onAsk,
  onNavigateVerse,
  onOpenWordStudy,
  onOpenTopic,
  onSaveResponseToNote,
  onOpenSettings,
}) => {
  const [prompt, setPrompt] = useState('');
  const [entireAppScope, setEntireAppScope] = useState(true);

  const submit = (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setPrompt('');
    onAsk(clean, entireAppScope);
  };

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      <div className="p-3.5 sm:p-5 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-serif-editorial text-xl sm:text-2xl font-bold">Local Study Assistant</h1>
            <p className="text-xs text-[var(--ink-secondary)]">
              Open across all 66 Bible books, STEPBible Lexicon, Thompson Topics, Commentaries, Notes &amp; Research Library · Zero Cloud AI
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold overflow-hidden">
              <button
                type="button"
                onClick={() => setEntireAppScope(true)}
                className={`px-3 py-1.5 cursor-pointer ${entireAppScope ? 'bg-[var(--bronze-btn)] text-white' : ''}`}
              >
                Entire App
              </button>
              <button
                type="button"
                onClick={() => setEntireAppScope(false)}
                className={`px-3 py-1.5 cursor-pointer ${!entireAppScope ? 'bg-[var(--bronze-btn)] text-white' : ''}`}
              >
                {formatCanonicalRef(selectedVerseId)}
              </button>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 text-xs font-bold cursor-pointer border border-emerald-600/30"
            >
              {aiConfig.enabled ? `Local AI: ${aiConfig.provider.toUpperCase()}` : 'Deterministic Local Mode'}
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(prompt);
          }}
          className="flex flex-col sm:flex-row gap-2 min-w-0"
        >
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask a biblical question, compare Hebrew/Greek words, or synthesize a passage..."
            className="flex-1 min-w-0 px-3.5 sm:px-4 py-2.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
          />
          <button
            type="submit"
            disabled={!prompt.trim()}
            className="px-5 py-2.5 rounded-xl bg-[var(--bronze-btn)] text-white text-sm font-bold cursor-pointer disabled:opacity-50 shrink-0"
          >
            {isRunningStudy ? 'Queue Study' : 'Research'}
          </button>
        </form>

        <div className="flex gap-2 overflow-x-auto pb-0.5 sm:flex-wrap">
          {[
            "Summarize key biblical passages about God's steadfast faithfulness",
            'Explain Romans 10:13 with original Greek lexicon & OT background',
            'Trace Messianic prophecies fulfilled in the Gospels',
            'Compare grace (charis) and mercy (chesed) across covenants',
          ].map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => submit(q)}
              className="text-xs px-3 py-1 rounded-full bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer shrink-0 max-w-[85vw] truncate sm:max-w-none sm:whitespace-normal text-left"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
        <div className="max-w-4xl mx-auto space-y-5 min-w-0">
          {responses.length === 0 ? (
            <div className="text-center py-16 sm:py-20 space-y-2">
              <Sparkles className="w-10 h-10 mx-auto text-[var(--gold-accent)]" />
              <h2 className="font-serif-editorial text-xl font-bold">Your Private Biblical Research Companion</h2>
              <p className="text-sm text-[var(--ink-secondary)] max-w-lg mx-auto">
                Ask any question above or click <strong>Generate Full Study Synthesis</strong> on any verse in the Bible Reader. Jobs queue cleanly in the background so you can keep reading.
              </p>
            </div>
          ) : (
            responses.map((res) => (
              <div key={res.id} className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--border-warm)] min-w-0">
                  <div className="min-w-0 flex-1">
                    <h3 className="font-serif-editorial text-lg sm:text-xl font-bold break-words">{res.question}</h3>
                    <span className="text-xs font-semibold text-[var(--bronze-btn)]">{res.modelUsed}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSaveResponseToNote(res)}
                    className="px-3 py-1.5 rounded-lg bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer border border-[var(--border-warm)] shrink-0"
                  >
                    Save to Personal Notes
                  </button>
                </div>

                {res.warning && (
                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-600/30 text-xs text-amber-800 dark:text-amber-200 break-words">
                    {res.warning}
                  </div>
                )}

                <div className="space-y-4 min-w-0">
                  {res.sections.length > 0 ? (
                    res.sections.map((sec, idx) => (
                      <div key={idx} className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-paper)] border border-[var(--border-warm)] space-y-2 min-w-0 overflow-hidden">
                        <h4 className="font-serif-editorial font-bold text-base text-[var(--bronze-btn)] break-words">{sec.title}</h4>
                        <RichEditorialPreview
                          content={sec.body}
                          fontSize={fontSize}
                          onNavigateVerse={onNavigateVerse}
                          onOpenWordStudy={onOpenWordStudy}
                          topics={topics}
                          onOpenTopic={onOpenTopic}
                        />
                      </div>
                    ))
                  ) : (
                    <RichEditorialPreview
                      content={res.answer}
                      fontSize={fontSize}
                      onNavigateVerse={onNavigateVerse}
                      onOpenWordStudy={onOpenWordStudy}
                      topics={topics}
                      onOpenTopic={onOpenTopic}
                    />
                  )}
                </div>

                {res.citedRefs.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border-warm)]">
                    <CollapsibleLinksBar
                      refs={res.citedRefs}
                      resetKey={res.id}
                      refsLabel="Verified Scriptures"
                      onNavigateVerse={onNavigateVerse}
                    />
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4. PERSONAL NOTES (Opens in Enhanced Editorial Preview by Default!)
// ============================================================================
export const PersonalNotesView: React.FC<{
  notes: PersonalNote[];
  selectedNoteId: string | null;
  topics: BiblicalTopic[];
  fontSize: number;
  mobileInitialDetail?: boolean;
  onChangeFontSize: (delta: number) => void;
  onSelectNote: (id: string) => void;
  onCreateNote: () => void;
  onSaveNote: (note: PersonalNote) => void;
  onDeleteNote: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenTopic: (topicId: string) => void;
}> = ({
  notes,
  selectedNoteId,
  topics,
  fontSize,
  mobileInitialDetail = false,
  onChangeFontSize,
  onSelectNote,
  onCreateNote,
  onSaveNote,
  onDeleteNote,
  onNavigateVerse,
  onOpenWordStudy,
  onOpenTopic,
}) => {
  const [search, setSearch] = useState('');
  const [previewMode, setPreviewMode] = useState(true); // Default to Preview!
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedNoteId]);

  const filtered = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return notes;
    const scored: Array<{ score: number; n: PersonalNote }> = [];
    for (const n of notes) {
      const titleSc = scoreTextField(n.title, compiled, {
        exact: 1050,
        startWord: 940,
        prefix: 820,
        word: 720,
        wordPrefix: 560,
        allTokens: 520,
        substring: 340,
      });
      const folderSc = scoreTextField(n.folder, compiled, {
        exact: 560,
        startWord: 480,
        prefix: 420,
        word: 360,
        wordPrefix: 280,
        allTokens: 260,
        substring: 160,
      });
      const bodySc =
        titleSc < 720
          ? scoreTextField(n.content, compiled, {
              exact: 520,
              startWord: 460,
              prefix: 400,
              word: 360,
              wordPrefix: 240,
              allTokens: 260,
              substring: 130,
            })
          : 0;
      const best = Math.max(titleSc, folderSc, bodySc);
      if (best > 0) scored.push({ score: best, n });
    }
    scored.sort((a, b) => b.score - a.score || (b.n.updatedAt || '').localeCompare(a.n.updatedAt || ''));
    return scored.map((x) => x.n);
  }, [notes, search]);

  const active = notes.find((n) => n.id === selectedNoteId) || filtered[0] || null;
  const [title, setTitle] = useState(active?.title || '');
  const [folder, setFolder] = useState(active?.folder || 'General');
  const [content, setContent] = useState(active?.content || '');

  useEffect(() => {
    if (active) {
      setTitle(active.title);
      setFolder(active.folder);
      setContent(active.content);
    }
  }, [active?.id]);

  // Auto-save with accurate whole-word & verse-overlap Scripture & Topic linking
  useEffect(() => {
    if (!active) return;
    if (title === active.title && folder === active.folder && content === active.content) return;
    const t = setTimeout(() => {
      const refs = extractScriptureReferences(`${title}\n${content}`);
      const linkedTopicIds = matchRelevantTopicsForDocument(title, content, refs, topics, 10);
      onSaveNote({
        ...active,
        title: title || 'Untitled Note',
        folder: folder || 'General',
        content,
        linkedRefs: refs,
        linkedTopicIds,
        revision: (active.revision || 1) + 1,
        updatedAt: new Date().toISOString(),
      });
    }, 450);
    return () => clearTimeout(t);
  }, [title, folder, content]);

  const topicById = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  const activeLinkedTopics = useMemo(
    () =>
      active
        ? active.linkedTopicIds
            .map((id) => topicById.get(id))
            .filter((t): t is BiblicalTopic => Boolean(t))
        : [],
    [active, topicById]
  );

  const handleRefreshNoteTopics = () => {
    if (!active) return;
    const refs = extractScriptureReferences(`${title}\n${content}`);
    const linkedTopicIds = matchRelevantTopicsForDocument(title, content, refs, topics, 10);
    onSaveNote({
      ...active,
      linkedRefs: refs,
      linkedTopicIds,
      revision: (active.revision || 1) + 1,
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[290px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-3 min-w-0 overflow-hidden`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-serif-editorial text-lg font-bold">Personal Notes</h2>
            <p className="text-xs text-[var(--ink-secondary)]">{notes.length} note(s) · Local DB</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onCreateNote();
              setPreviewMode(false);
              setMobileShowDetail(true);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
          >
            + New
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--ink-secondary)]" />
          <input
            type="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 min-w-0 safe-bottom-scroll">
          {filtered.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                onSelectNote(n.id);
                setMobileShowDetail(true);
              }}
              className={`w-full text-left p-3 rounded-xl border cursor-pointer space-y-1 ${
                active?.id === n.id
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)]'
              }`}
            >
              <div className="text-xs font-bold text-[var(--ink-primary)] break-words leading-snug">{n.title}</div>
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {n.folder} · {n.linkedRefs.length} refs · rev {n.revision}
              </div>
              {n.content.trim() && (
                <div className="text-[11px] text-[var(--ink-secondary)]/90 font-serif-editorial line-clamp-3 leading-snug pt-0.5 break-words">
                  {n.content.replace(/^#+\s*/gm, '').trim()}
                </div>
              )}
            </button>
          ))}
        </div>
      </aside>

      <div className={`${mobileShowDetail ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 overflow-hidden bg-[var(--bg-paper)]`}>
        <div className="md:hidden px-3 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--bronze-btn)] text-sm font-bold text-[var(--bronze-btn)] shadow-xs active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>All Notes ({notes.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCreateNote();
              setPreviewMode(false);
            }}
            className="px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bronze-btn)] text-white text-sm font-bold cursor-pointer shadow-xs"
          >
            + New
          </button>
        </div>
        {active ? (
          <>
            <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-[var(--border-warm)] bg-[var(--bg-toolbar)] space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="flex-1 min-w-[180px] font-serif-editorial text-xl sm:text-2xl font-bold bg-transparent outline-none text-[var(--ink-primary)]"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="text"
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                    aria-label="Folder"
                    className="w-28 sm:w-32 px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteNote(active.id);
                      setMobileShowDetail(false);
                    }}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-500/10 cursor-pointer"
                    title="Delete Note"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewMode((p) => !p)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                      previewMode
                        ? 'bg-[var(--bg-card)] border-[var(--border-warm)] text-[var(--ink-primary)]'
                        : 'bg-[var(--bronze-btn)] border-[var(--bronze-btn)] text-white'
                    }`}
                  >
                    {previewMode ? <Pencil className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {previewMode ? 'Edit Markdown' : 'Reading Preview'}
                  </button>
                  <span className="text-xs text-[var(--ink-secondary)] hidden sm:inline">
                    {previewMode ? 'Reading Mode (Auto-links Scriptures)' : 'Markdown Editor'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      printStudyDocument({
                        title: title || active.title,
                        subtitle: `Personal Study Note · Folder: ${folder || active.folder} · ${active.linkedRefs.length} linked scriptures`,
                        sections: [
                          { kind: 'markdown', content },
                          ...(active.linkedRefs.length > 0
                            ? [{ kind: 'chips' as const, heading: 'Linked Scriptures', items: active.linkedRefs.map(formatCanonicalRef) }]
                            : []),
                          ...(activeLinkedTopics.length > 0
                            ? [{ kind: 'chips' as const, heading: 'Linked Thompson Chain Topics', items: activeLinkedTopics.map((t) => `#${t.chainNumber} ${t.name}`) }]
                            : []),
                        ],
                      })
                    }
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Print</span>
                  </button>
                  <div className="flex items-center gap-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs px-1">
                    <button type="button" onClick={() => onChangeFontSize(-1)} className="px-2 py-1 cursor-pointer">
                      A-
                    </button>
                    <button type="button" onClick={() => onChangeFontSize(1)} className="px-2 py-1 cursor-pointer font-bold">
                      A+
                    </button>
                  </div>
                </div>
              </div>

              {(active.linkedRefs.length > 0 || activeLinkedTopics.length > 0) && (
                <CollapsibleLinksBar
                  refs={active.linkedRefs}
                  topics={activeLinkedTopics}
                  resetKey={active.id}
                  onNavigateVerse={onNavigateVerse}
                  onOpenTopic={onOpenTopic}
                  onRefreshTopics={handleRefreshNoteTopics}
                />
              )}
            </div>

            <div className="flex-1 overflow-y-auto min-w-0">
              {previewMode ? (
                <div className="px-4 sm:px-8 pt-4 sm:pt-8 safe-bottom-scroll min-w-0">
                  <RichEditorialPreview
                    content={content}
                    fontSize={fontSize}
                    onNavigateVerse={onNavigateVerse}
                    onOpenWordStudy={onOpenWordStudy}
                    topics={topics}
                    onOpenTopic={onOpenTopic}
                  />
                </div>
              ) : (
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Write your study note in Markdown... Mention any Scripture like Genesis 1:1 or Romans 10:13 to auto-link!"
                  className="w-full h-full px-4 sm:px-6 pt-4 sm:pt-6 safe-bottom-scroll bg-[var(--bg-card)] outline-none resize-none leading-relaxed font-mono"
                  style={{ fontSize: Math.max(12, fontSize - 1) }}
                />
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-[var(--ink-secondary)] p-6">
            <FolderOpen className="w-10 h-10 text-[var(--gold-accent)]" />
            <p className="text-sm text-center">Select or create a personal study note.</p>
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 5. RESEARCH LIBRARY (Default Editorial Preview + Full & In-Document Search + Local OCR)
// ============================================================================
export const ResearchLibraryView: React.FC<{
  docs: LibraryDocument[];
  selectedDocId: string | null;
  topics: BiblicalTopic[];
  fontSize: number;
  mobileInitialDetail?: boolean;
  onChangeFontSize: (delta: number) => void;
  onSelectDoc: (id: string) => void;
  onQueueUploadFiles: (files: FileList) => void;
  onDeleteDoc: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenTopic: (topicId: string) => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({
  docs,
  selectedDocId,
  topics,
  fontSize,
  mobileInitialDetail = false,
  onChangeFontSize,
  onSelectDoc,
  onQueueUploadFiles,
  onDeleteDoc,
  onNavigateVerse,
  onOpenWordStudy,
  onOpenTopic,
  onAskLocalAI,
}) => {
  const [librarySearch, setLibrarySearch] = useState('');
  const [inDocSearch, setInDocSearch] = useState('');
  const [matchesOnly, setMatchesOnly] = useState(false);
  const [previewMode, setPreviewMode] = useState(true);
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedDocId]);

  const filteredDocs = useMemo(() => {
    const compiled = compileSearchQuery(librarySearch);
    if (!compiled.folded) return docs;
    const scored: Array<{ score: number; d: LibraryDocument }> = [];
    for (const d of docs) {
      const titleSc = scoreTextField(d.title, compiled, {
        exact: 1050,
        startWord: 940,
        prefix: 820,
        word: 720,
        wordPrefix: 560,
        allTokens: 520,
        substring: 340,
      });
      const fileSc = scoreTextField(d.fileName, compiled, {
        exact: 860,
        startWord: 760,
        prefix: 660,
        word: 580,
        wordPrefix: 440,
        allTokens: 400,
        substring: 260,
      });
      const bodySc =
        Math.max(titleSc, fileSc) < 660
          ? scoreTextField(d.extractedText, compiled, {
              exact: 520,
              startWord: 460,
              prefix: 400,
              word: 360,
              wordPrefix: 240,
              allTokens: 260,
              substring: 130,
            })
          : 0;
      const best = Math.max(titleSc, fileSc, bodySc);
      if (best > 0) scored.push({ score: best, d });
    }
    scored.sort((a, b) => b.score - a.score || (b.d.createdAt || '').localeCompare(a.d.createdAt || ''));
    return scored.map((x) => x.d);
  }, [docs, librarySearch]);

  const active = docs.find((d) => d.id === selectedDocId) || filteredDocs[0] || null;
  const activeQuery = inDocSearch.trim() || librarySearch.trim();
  const matchCount = useMemo(() => {
    if (!active || !activeQuery) return 0;
    const escaped = activeQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (active.extractedText.match(new RegExp(escaped, 'gi')) || []).length;
  }, [active, activeQuery]);

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[300px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-3 min-w-0 overflow-hidden`}
      >
        <div>
          <h2 className="font-serif-editorial text-lg font-bold">Research Library</h2>
          <p className="text-xs text-[var(--ink-secondary)]">{docs.length} document(s) · Local PDF &amp; OCR Queue</p>
        </div>

        <label className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer">
          <Upload className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Add PDF / Image / MD (Queue OCR)</span>
          <input
            type="file"
            multiple
            accept=".pdf,.txt,.md,.html,.htm,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) onQueueUploadFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </label>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--ink-secondary)]" />
          <input
            type="search"
            autoComplete="off"
            value={librarySearch}
            onChange={(e) => setLibrarySearch(e.target.value)}
            placeholder="Search all library documents..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 min-w-0 safe-bottom-scroll">
          {filteredDocs.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                onSelectDoc(d.id);
                setMobileShowDetail(true);
              }}
              className={`w-full text-left p-3 rounded-xl border cursor-pointer ${
                active?.id === d.id
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold truncate">{d.title}</span>
                {d.ocrUsed && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-teal-600 text-white shrink-0">OCR</span>
                )}
              </div>
              <div className="text-xs text-[var(--ink-secondary)] mt-0.5 truncate">
                {d.fileType} · {d.pageCount}p · {d.linkedRefs.length} Bible refs
              </div>
            </button>
          ))}
        </div>
      </aside>

      <div className={`${mobileShowDetail ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 overflow-hidden`}>
        <div className="md:hidden px-3 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--bronze-btn)] text-sm font-bold text-[var(--bronze-btn)] shadow-xs active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>All Library Docs ({docs.length})</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
          {active ? (
            <div className="max-w-4xl mx-auto space-y-5 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-warm)] min-w-0">
                <div className="min-w-0 flex-1">
                  <h1 className="font-serif-editorial text-xl sm:text-2xl font-bold break-words">{active.title}</h1>
                  <p className="text-xs text-[var(--ink-secondary)] break-words">
                    {active.fileName} · {active.pageCount} page(s) · {active.extractedText.length.toLocaleString()} chars indexed locally
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      printStudyDocument({
                        title: active.title,
                        subtitle: `${active.fileName} · ${active.pageCount} page(s) · Research Library`,
                        sections: [
                          { kind: 'markdown', content: active.extractedText },
                          ...(active.linkedRefs.length > 0
                            ? [{ kind: 'chips' as const, heading: 'Linked Scriptures', items: active.linkedRefs.map(formatCanonicalRef) }]
                            : []),
                        ],
                      })
                    }
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskLocalAI(
                        `Summarize the biblical themes and key Scripture references in my library document '${active.title}'. Excerpt:\n${active.extractedText.slice(0, 1200)}`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                  >
                    Ask Local AI
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteDoc(active.id);
                      setMobileShowDetail(false);
                    }}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-500/10 cursor-pointer"
                    title="Remove Document"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {(active.linkedRefs.length > 0 || active.linkedTopicIds.length > 0) && (
                <CollapsibleLinksBar
                  refs={active.linkedRefs}
                  topics={active.linkedTopicIds
                    .map((id) => topics.find((t) => t.id === id))
                    .filter((t): t is BiblicalTopic => Boolean(t))}
                  resetKey={active.id}
                  onNavigateVerse={onNavigateVerse}
                  onOpenTopic={onOpenTopic}
                />
              )}

              {/* Enhanced Document Reader + Find in Document */}
              <div className="p-3.5 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 overflow-hidden">
                <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-[var(--border-warm)]">
                  <span className="text-xs font-bold">Document Reader</span>
                  <div className="hidden sm:block flex-1" />
                  <div className="relative flex-1 sm:flex-none min-w-[140px]">
                    <Search className="w-3 h-3 absolute left-2.5 top-2 text-[var(--ink-secondary)]" />
                    <input
                      type="search"
                      autoComplete="off"
                      value={inDocSearch}
                      onChange={(e) => setInDocSearch(e.target.value)}
                      placeholder="Find in document..."
                      className="pl-7 pr-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs w-full sm:w-44"
                    />
                  </div>
                  {activeQuery && (
                    <>
                      <span className="text-xs font-bold text-[var(--bronze-btn)]">{matchCount} matches</span>
                      <button
                        type="button"
                        onClick={() => setMatchesOnly((m) => !m)}
                        className={`px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer border ${
                          matchesOnly ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]' : 'border-[var(--border-warm)]'
                        }`}
                      >
                        {matchesOnly ? 'Matches Only' : 'Show All'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewMode((p) => !p)}
                    className="px-2.5 py-1 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
                  >
                    {previewMode ? 'Preview' : 'Raw Text'}
                  </button>
                  <div className="flex rounded-lg border border-[var(--border-warm)] text-xs">
                    <button type="button" onClick={() => onChangeFontSize(-1)} className="px-2 py-1 cursor-pointer">
                      A-
                    </button>
                    <button type="button" onClick={() => onChangeFontSize(1)} className="px-2 py-1 cursor-pointer font-bold">
                      A+
                    </button>
                  </div>
                </div>

                {previewMode ? (
                  <RichEditorialPreview
                    content={active.extractedText}
                    fontSize={fontSize}
                    highlightQuery={activeQuery}
                    filterMatchesOnly={matchesOnly}
                    onNavigateVerse={onNavigateVerse}
                    onOpenWordStudy={onOpenWordStudy}
                    topics={topics}
                    onOpenTopic={onOpenTopic}
                  />
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--ink-primary)] overflow-x-auto">
                    {active.extractedText}
                  </pre>
                )}
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-[var(--ink-secondary)] p-6 text-center">
              <FilePlus className="w-10 h-10 text-[var(--gold-accent)]" />
              <p className="text-sm">Upload PDFs, images (local OCR), or Markdown study guides to index them offline.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 6. WORD STUDIES (14,197 Strong's + Exact STEPBible Occurrences!)
// ============================================================================
export const WordStudiesView: React.FC<{
  selectedStrongs: string;
  primaryTranslation: string;
  notes: PersonalNote[];
  mobileInitialDetail?: boolean;
  onSelectStrongs: (s: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenNote: (id: string) => void;
  onOpenStudySection?: (tab: StudySectionTab, itemId?: string, query?: string) => void;
  onAddNoteForWord: (word: LexiconWord, sampleRefs: string[]) => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({
  selectedStrongs,
  primaryTranslation,
  notes,
  mobileInitialDetail = false,
  onSelectStrongs,
  onNavigateVerse,
  onOpenNote,
  onOpenStudySection,
  onAddNoteForWord,
  onAskLocalAI,
}) => {
  const [words, setWords] = useState<LexiconWord[]>([]);
  const [occMap, setOccMap] = useState<Record<string, [string, number][]>>({});
  const [studyData, setStudyData] = useState<StudySectionsDataset>(EMPTY_STUDY_SECTIONS);
  const [query, setQuery] = useState('');
  const [lang, setLang] = useState<'ALL' | 'Hebrew' | 'Aramaic' | 'Greek'>('ALL');
  const [bookFilter, setBookFilter] = useState<string>('ALL');
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedStrongs]);

  useEffect(() => {
    loadStrongsLexicon().then((r) => setWords(r.list));
    loadStrongsOccurrences().then(setOccMap);
    loadStudySections().then(setStudyData).catch(() => {});
  }, []);

  const lexIndex = useMemo(() => buildLexiconSearchIndex(words), [words]);

  const occCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sn, rows] of Object.entries(occMap)) {
      let sum = 0;
      for (const [, c] of rows) sum += c;
      out[sn] = sum;
    }
    return out;
  }, [occMap]);

  const filtered = useMemo(() => {
    const compiled = compileSearchQuery(query);
    if (!compiled.folded) {
      return words
        .filter((w) => lang === 'ALL' || w.language.toLowerCase() === lang.toLowerCase())
        .slice(0, 180);
    }
    const scored: Array<{ score: number; occ: number; w: LexiconWord }> = [];
    for (const idx of lexIndex) {
      const w = idx.word;
      if (lang !== 'ALL' && w.language.toLowerCase() !== lang.toLowerCase()) continue;
      const occ = occCounts[w.strongsNumber] || 0;
      const score = scoreIndexedLexiconWord(idx, compiled, occ);
      if (score > 0) scored.push({ score, occ, w });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.occ !== a.occ) return b.occ - a.occ;
      if (a.w.transliteration.length !== b.w.transliteration.length) {
        return a.w.transliteration.length - b.w.transliteration.length;
      }
      return a.w.strongsNumber.localeCompare(b.w.strongsNumber);
    });
    return scored.slice(0, 180).map((x) => x.w);
  }, [words, lexIndex, occCounts, query, lang]);

  const active = words.find((w) => w.strongsNumber === selectedStrongs) || filtered[0];
  const rawOccs = active ? occMap[active.strongsNumber] || [] : [];
  const totalOccurrences = rawOccs.reduce((acc, [, cnt]) => acc + cnt, 0);

  const bookCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [cid, cnt] of rawOccs) {
      const bk = cid.split('.')[0];
      map[bk] = (map[bk] || 0) + cnt;
    }
    return Object.entries(map)
      .map(([bk, count]) => ({ bookId: bk, name: BOOK_BY_ID[bk]?.name || bk, count }))
      .sort((a, b) => b.count - a.count);
  }, [rawOccs]);

  const sortedOccVerses = useMemo(() => {
    return rawOccs
      .map(([cid, cnt]) => ({ cid, cnt }))
      .filter((x) => bookFilter === 'ALL' || x.cid.startsWith(`${bookFilter}.`))
      .sort((a, b) => compareCanonicalIds(a.cid, b.cid));
  }, [rawOccs, bookFilter]);

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[310px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-3 min-w-0 overflow-hidden`}
      >
        <div>
          <h2 className="font-serif-editorial text-lg font-bold flex items-center gap-2">
            <Languages className="w-4 h-4 text-[var(--bronze-btn)]" /> Strong&apos;s Lexicon
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">
            {words.length.toLocaleString()} words · Exact STEPBible occurrences
          </p>
        </div>

        <input
          type="search"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Strong's (G2962, H430, grace, lord)..."
          className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
        />

        <div className="grid grid-cols-4 gap-1 text-xs font-semibold">
          {(['ALL', 'Hebrew', 'Aramaic', 'Greek'] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              className={`py-1 rounded-lg cursor-pointer border ${
                lang === l ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 min-w-0 safe-bottom-scroll">
          {filtered.map((w) => (
            <button
              key={w.strongsNumber}
              type="button"
              onClick={() => {
                onSelectStrongs(w.strongsNumber);
                setBookFilter('ALL');
                setMobileShowDetail(true);
              }}
              className={`w-full text-left p-2.5 rounded-xl border cursor-pointer flex items-center justify-between gap-2 ${
                active?.strongsNumber === w.strongsNumber
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              <div className="min-w-0">
                <div className="font-bold text-sm truncate">{w.originalScript}</div>
                <div className="text-xs text-[var(--ink-secondary)] truncate">
                  {w.transliteration} · {w.shortDefinition}
                </div>
              </div>
              <span className="text-xs font-mono font-bold text-[var(--bronze-btn)] shrink-0">{w.strongsNumber}</span>
            </button>
          ))}
        </div>
      </aside>

      <div className={`${mobileShowDetail ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 overflow-hidden`}>
        <div className="md:hidden px-3 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--bronze-btn)] text-sm font-bold text-[var(--bronze-btn)] shadow-xs active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>All Strong&apos;s Words ({words.length.toLocaleString()})</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
          {active && (
            <div className="max-w-4xl mx-auto space-y-5 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-warm)] min-w-0">
                <div className="min-w-0">
                  <h1 className="text-2xl sm:text-3xl font-bold flex flex-wrap items-baseline gap-2.5">
                    <span>{active.originalScript}</span>
                    <span className="text-base font-mono text-[var(--bronze-btn)]">{active.strongsNumber}</span>
                  </h1>
                  <p className="text-sm text-[var(--ink-secondary)] break-words">
                    {active.transliteration} {active.pronunciation ? `(${active.pronunciation})` : ''} · {active.language} Lexicon
                  </p>
                  <span className="inline-block mt-2 px-3 py-1 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] text-xs font-bold">
                    {totalOccurrences.toLocaleString()} exact occurrences in {rawOccs.length.toLocaleString()} verses
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      printStudyDocument({
                        title: `${active.originalScript} (${active.strongsNumber}) — ${active.transliteration}`,
                        subtitle: `${active.language} Lexicon · ${totalOccurrences.toLocaleString()} exact occurrences in ${rawOccs.length.toLocaleString()} verses`,
                        sections: [
                          {
                            kind: 'meta',
                            heading: 'Lexical Summary',
                            items: [
                              { label: 'Short Definition', value: active.shortDefinition },
                              { label: 'Full Definition', value: active.fullDefinition || '' },
                              { label: 'Root / Derivation', value: active.rootWord || '' },
                              { label: 'Pronunciation', value: active.pronunciation || '' },
                            ],
                          },
                          {
                            kind: 'verses',
                            heading: `Scripture Occurrences (${sortedOccVerses.length}${bookFilter !== 'ALL' ? ` in ${BOOK_BY_ID[bookFilter]?.name || bookFilter}` : ''})`,
                            items: sortedOccVerses.slice(0, 150).map(({ cid, cnt }) => ({
                              ref: `${formatCanonicalRef(cid)}${cnt > 1 ? ` (${cnt}×)` : ''}`,
                              text: getVerseTextSync(primaryTranslation, cid) || '(Open in Bible Reader)',
                            })),
                          },
                        ],
                      })
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[var(--bronze-btn)]" /> Print
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddNoteForWord(active, sortedOccVerses.slice(0, 6).map((v) => v.cid))}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <StickyNote className="w-3.5 h-3.5 text-[var(--bronze-btn)]" /> Add Note
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskLocalAI(
                        `Provide a thorough biblical word study and theological synthesis for the ${active.language} word ${active.originalScript} (${active.transliteration}, ${active.strongsNumber}) meaning "${active.shortDefinition}". Full definition: ${active.fullDefinition || 'N/A'}. Root: ${active.rootWord || 'N/A'}. Total occurrences: ${totalOccurrences} across ${rawOccs.length} verses. Key verses: ${sortedOccVerses
                          .slice(0, 8)
                          .map((v) => formatCanonicalRef(v.cid))
                          .join(', ')}. Explain its nuance across Scripture and how it connects to related biblical themes.`
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                  </button>
                </div>
              </div>

              {(() => {
                const sLinks = getStudyLinksForStrongs(active.strongsNumber, studyData);
                if (!onOpenStudySection || (sLinks.dictionary.length === 0 && sLinks.measures.length === 0)) return null;
                return (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                      Linked Study Sections ({sLinks.dictionary.length + sLinks.measures.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sLinks.dictionary.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => onOpenStudySection('dictionary', d.id)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer"
                        >
                          <BookOpen className="w-3 h-3 text-[#DB2777]" /> Dictionary: {d.term} →
                        </button>
                      ))}
                      {sLinks.measures.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onOpenStudySection('measures', m.id)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer"
                        >
                          <BookOpen className="w-3 h-3 text-amber-600" /> Measure: {m.name} ({m.imperialDisplay}) →
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {(() => {
                const linked = notes.filter(
                  (n) =>
                    (n.linkedEntityIds || []).includes(active.strongsNumber) ||
                    n.title.includes(active.strongsNumber) ||
                    n.content.includes(active.strongsNumber)
                );
                if (linked.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                      Your Notes ({linked.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {linked.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => onOpenNote(n.id)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer"
                        >
                          <StickyNote className="w-3 h-3 text-[var(--bronze-btn)]" /> {n.title}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0 break-words">
                <div className="text-xs font-bold uppercase text-[var(--ink-secondary)]">Lexical Definition</div>
                <p className="text-base font-bold text-[var(--ink-primary)]">{active.shortDefinition}</p>
                {active.fullDefinition && <p className="text-sm text-[var(--ink-primary)]/90 leading-relaxed">{active.fullDefinition}</p>}
                {active.rootWord && <p className="text-xs text-[var(--ink-secondary)]">Root / Derivation: {active.rootWord}</p>}
              </div>

              {bookCounts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBookFilter('ALL')}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer border ${
                      bookFilter === 'ALL' ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                    }`}
                  >
                    All Books ({totalOccurrences})
                  </button>
                  {bookCounts.slice(0, 18).map((bc) => (
                    <button
                      key={bc.bookId}
                      type="button"
                      onClick={() => setBookFilter(bc.bookId)}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer border ${
                        bookFilter === bc.bookId ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                      }`}
                    >
                      {bc.name} ({bc.count})
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {sortedOccVerses.slice(0, 150).map(({ cid, cnt }) => {
                  const text = getVerseTextSync(primaryTranslation, cid);
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => onNavigateVerse(cid)}
                      className="w-full text-left p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer space-y-1 min-w-0 break-words"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--bronze-btn)]">{formatCanonicalRef(cid)}</span>
                        {cnt > 1 && <span className="text-xs font-mono text-[var(--ink-secondary)]">{cnt}× in verse</span>}
                      </div>
                      <p className="font-serif-editorial text-sm text-[var(--ink-primary)]">{text}</p>
                    </button>
                  );
                })}
                {sortedOccVerses.length > 150 && (
                  <p className="text-xs text-[var(--ink-secondary)] text-center py-2">
                    Showing first 150 of {sortedOccVerses.length} matching verses. Filter by book above to narrow results.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 7. BACKGROUND JOBS & QUEUE MONITOR
// ============================================================================
export const JobsView: React.FC<{
  jobs: AppJob[];
  onCancelJob: (id: string) => void;
  onClearFinished: () => void;
  onOpenJobResult: (job: AppJob) => void;
}> = ({ jobs, onCancelJob, onClearFinished, onOpenJobResult }) => {
  const running = jobs.find((j) => j.status === 'running');
  const queued = jobs.filter((j) => j.status === 'queued').reverse();
  const finished = jobs.filter((j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled');

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      <div className="p-3.5 sm:p-5 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif-editorial text-xl sm:text-2xl font-bold">Background Jobs &amp; Queue</h1>
          <p className="text-xs text-[var(--ink-secondary)]">
            Study Syntheses, Local AI queries, Document OCR, and Drive Sync run sequentially so the app stays responsive.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold">
            {running ? 1 : 0} Running · {queued.length} Queued · {finished.length} Finished
          </span>
          {finished.length > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-bold cursor-pointer"
            >
              Clear History
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
        <div className="max-w-4xl mx-auto space-y-6 min-w-0">
          {jobs.length === 0 ? (
            <div className="text-center py-20 text-[var(--ink-secondary)] space-y-2">
              <Clock className="w-10 h-10 mx-auto text-[var(--gold-accent)]" />
              <p className="font-bold text-[var(--ink-primary)]">No Background Jobs Yet</p>
              <p className="text-xs">Run a Full Study Synthesis, upload PDFs/images for OCR, or sync Google Drive.</p>
            </div>
          ) : (
            <>
              {running && (
                <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-insight)] border border-[var(--border-selected)] space-y-3 min-w-0">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="flex items-center gap-2 font-bold text-sm min-w-0 truncate">
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--bronze-btn)] shrink-0" />
                      <span className="truncate">{running.title}</span>
                    </span>
                    <span className="text-xs font-mono font-bold text-[var(--bronze-btn)] shrink-0">
                      {Math.round(running.progress * 100)}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[var(--border-warm)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--bronze-btn)] transition-all"
                      style={{ width: `${Math.max(8, running.progress * 100)}%` }}
                    />
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)] break-words">{running.statusMessage}</p>
                </div>
              )}

              {queued.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">Queued Next ({queued.length})</h3>
                  {queued.map((j, idx) => (
                    <div
                      key={j.id}
                      className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] flex flex-wrap items-center justify-between gap-3 min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold break-words">
                          #{idx + 1} · {j.title}
                        </div>
                        <div className="text-xs text-[var(--ink-secondary)] break-words">{j.statusMessage}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onCancelJob(j.id)}
                        className="px-3 py-1 rounded-lg bg-red-500/10 text-red-600 text-xs font-bold cursor-pointer shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {finished.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">Completed &amp; History</h3>
                  {finished.map((j) => (
                    <div
                      key={j.id}
                      className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] flex flex-wrap items-center justify-between gap-3 min-w-0"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {j.status === 'completed' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold break-words">{j.title}</div>
                          <div className="text-xs text-[var(--ink-secondary)] break-words">{j.statusMessage}</div>
                        </div>
                      </div>
                      {j.status === 'completed' && (
                        <button
                          type="button"
                          onClick={() => onOpenJobResult(j)}
                          className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          Open Result →
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 8. SERMONS ARCHIVE (Full 70,418 Sermons · 2,202 Speakers · Passage / Topics / Speakers)
// ============================================================================
export const SermonsView: React.FC<{
  selectedVerseId: string;
  selectedSermonId?: string;
  topics: BiblicalTopic[];
  fontSize: number;
  mobileInitialDetail?: boolean;
  onSelectSermon?: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenWordStudy: (strongs: string) => void;
  onOpenTopic: (topicId: string) => void;
  onCreateAndOpenTopic: (name: string, seedVerses: string[]) => Promise<void>;
  onJournalSermon: (s: SermonItem) => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({
  selectedVerseId,
  selectedSermonId,
  topics,
  fontSize,
  mobileInitialDetail = false,
  onSelectSermon,
  onNavigateVerse,
  onOpenWordStudy,
  onOpenTopic,
  onCreateAndOpenTopic,
  onJournalSermon,
  onAskLocalAI,
}) => {
  const [sermons, setSermons] = useState<SermonItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'passage' | 'topics' | 'speakers' | 'all'>('passage');
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<string | null>(null);
  const [selectedSpeakerFilter, setSelectedSpeakerFilter] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>(selectedSermonId || '');
  const [hydratedSermon, setHydratedSermon] = useState<SermonItem | null>(null);
  const [detailSource, setDetailSource] = useState<'offline_bundle' | 'cached_local' | 'sermonindex_v2' | 'catalog_only'>('offline_bundle');
  const [transcript, setTranscript] = useState<string>('');
  const [showTranscript, setShowTranscript] = useState<boolean>(true);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [transcriptSearch, setTranscriptSearch] = useState<string>('');
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);
  const [buildingTag, setBuildingTag] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (selectedSermonId) {
      setSelectedId(selectedSermonId);
      setMode('all');
    }
  }, [selectedSermonId]);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedSermonId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingCatalog(true);
    loadSermons().then((list) => {
      if (cancelled) return;
      setSermons(list);
      setLoadingCatalog(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentBookPrefix = selectedVerseId.split('.')[0] + '.';
  const currentChapPrefix = selectedVerseId.split('.').slice(0, 2).join('.') + '.';
  const currentRefLabel = formatCanonicalRef(selectedVerseId);

  // Aggregate 2,202 speakers & 14,971 sermon topics with counts
  const speakerDirectory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sermons) counts.set(s.speaker, (counts.get(s.speaker) || 0) + 1);
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [sermons]);

  const topicDirectory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sermons) {
      for (const t of s.topics) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [sermons]);

  const passageMatches = useMemo(() => {
    const exact: SermonItem[] = [];
    const chap: SermonItem[] = [];
    const book: SermonItem[] = [];
    for (const s of sermons) {
      let tier = 0;
      for (const r of s.refs) {
        if (r === selectedVerseId) { tier = 3; break; }
        if (tier < 2 && r.startsWith(currentChapPrefix)) tier = 2;
        else if (tier < 1 && r.startsWith(currentBookPrefix)) tier = 1;
      }
      if (tier === 3) exact.push(s);
      else if (tier === 2) chap.push(s);
      else if (tier === 1) book.push(s);
    }
    return { exact, all: [...exact, ...chap, ...book] };
  }, [sermons, selectedVerseId, currentChapPrefix, currentBookPrefix]);

  const filteredDirectorySpeakers = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return speakerDirectory.slice(0, 200);
    const scored: Array<{ score: number; sp: { name: string; count: number } }> = [];
    for (const sp of speakerDirectory) {
      const sc = scoreTextField(sp.name, compiled);
      if (sc > 0) scored.push({ score: sc, sp });
    }
    scored.sort((a, b) => b.score - a.score || b.sp.count - a.sp.count || a.sp.name.localeCompare(b.sp.name));
    return scored.slice(0, 200).map((x) => x.sp);
  }, [speakerDirectory, search]);

  const filteredDirectoryTopics = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return topicDirectory.slice(0, 200);
    const scored: Array<{ score: number; tp: { name: string; count: number } }> = [];
    for (const tp of topicDirectory) {
      const sc = scoreTextField(tp.name, compiled);
      if (sc > 0) scored.push({ score: sc, tp });
    }
    scored.sort((a, b) => b.score - a.score || b.tp.count - a.tp.count || a.tp.name.localeCompare(b.tp.name));
    return scored.slice(0, 200).map((x) => x.tp);
  }, [topicDirectory, search]);

  // Pre-folded lowercase metadata per sermon for instant full-archive relevance ranking across 70,418 sermons
  const sermonFoldedMeta = useMemo(() => {
    const map = new Map<string, { title: string; speaker: string; topics: string[] }>();
    for (const s of sermons) {
      map.set(s.id, {
        title: foldSearchText(s.title),
        speaker: foldSearchText(s.speaker),
        topics: s.topics.map((t) => foldSearchText(t)),
      });
    }
    return map;
  }, [sermons]);

  const filtered = useMemo(() => {
    const compiled = compileSearchQuery(search);
    let pool: SermonItem[] = sermons;
    if (mode === 'passage') {
      pool = passageMatches.all;
    } else if (mode === 'speakers' && selectedSpeakerFilter) {
      pool = sermons.filter((s) => s.speaker === selectedSpeakerFilter);
    } else if (mode === 'topics' && selectedTopicFilter) {
      pool = sermons.filter((s) => s.topics.includes(selectedTopicFilter));
    }

    if (!compiled.folded) return pool.slice(0, 200);

    const directRefs = new Set(extractScriptureReferences(search));
    const qFolded = compiled.folded;
    const scored: Array<{ score: number; s: SermonItem }> = [];

    for (const s of pool) {
      const meta = sermonFoldedMeta.get(s.id);
      const tLow = meta ? meta.title : foldSearchText(s.title);
      const spLow = meta ? meta.speaker : foldSearchText(s.speaker);
      const tpLows = meta ? meta.topics : s.topics.map((t) => foldSearchText(t));

      let best = 0;

      // 1. Direct Scripture passage match (e.g., searching "John 3:16" or "Romans 10:13")
      if (directRefs.size > 0) {
        for (const r of s.refs) {
          if (directRefs.has(r)) {
            best = 1150;
            break;
          }
        }
      }

      // 2. Fast pre-check before running regex-based field scoring
      const fastTitle = tLow.includes(qFolded) || (compiled.tokens.length >= 2 && compiled.tokens.every((tk) => tLow.includes(tk)));
      const fastSpeaker = spLow.includes(qFolded) || (compiled.tokens.length >= 2 && compiled.tokens.every((tk) => spLow.includes(tk)));
      const fastTopic = tpLows.some((tp) => tp.includes(qFolded));

      if (fastTitle) {
        best = Math.max(
          best,
          scoreFoldedField(tLow, compiled, {
            exact: 1080,
            startWord: 940,
            prefix: 840,
            word: 760,
            wordPrefix: 600,
            allTokens: 580,
            substring: 340,
          })
        );
      }
      if (fastSpeaker) {
        best = Math.max(
          best,
          scoreFoldedField(spLow, compiled, {
            exact: 1020,
            startWord: 900,
            prefix: 800,
            word: 740,
            wordPrefix: 580,
            allTokens: 540,
            substring: 310,
          })
        );
      }
      if (fastTopic) {
        for (const tp of tpLows) {
          if (!tp.includes(qFolded)) continue;
          best = Math.max(
            best,
            scoreFoldedField(tp, compiled, {
              exact: 960,
              startWord: 840,
              prefix: 740,
              word: 660,
              wordPrefix: 520,
              allTokens: 480,
              substring: 280,
            })
          );
        }
      }
      if (best === 0 && s.refs.length > 0) {
        for (const r of s.refs) {
          const refLow = formatCanonicalRef(r).toLowerCase();
          if (refLow.includes(qFolded)) {
            best = refLow === qFolded ? 1100 : refLow.startsWith(qFolded) ? 720 : 320;
            break;
          }
        }
      }

      if (best > 0) {
        // Gentle boost for full-transcript sermons within the same relevance tier
        if (s.hasTranscript) best += 12;
        scored.push({ score: best, s });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.s.title.length !== b.s.title.length) return a.s.title.length - b.s.title.length;
      return a.s.title.localeCompare(b.s.title);
    });
    return scored.slice(0, 200).map((x) => x.s);
  }, [sermons, sermonFoldedMeta, passageMatches, search, mode, selectedSpeakerFilter, selectedTopicFilter]);

  const baseActive = useMemo(() => {
    if (selectedId) {
      const found = sermons.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return filtered[0] || null;
  }, [sermons, selectedId, filtered]);

  const active = hydratedSermon && baseActive && hydratedSermon.id === baseActive.id ? hydratedSermon : baseActive;

  useEffect(() => {
    if (!baseActive) {
      setHydratedSermon(null);
      setTranscript('');
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setTranscriptSearch('');
    loadFullSermonDetail(baseActive).then((res) => {
      if (cancelled) return;
      setHydratedSermon(res.sermon);
      setTranscript(res.transcript);
      setDetailSource(res.source);
      setLoadingDetail(false);
    });
    return () => {
      cancelled = true;
    };
  }, [baseActive?.id]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate, active?.mp3Url]);

  const archiveStats = getSermonArchiveStats();
  const speakerCount = archiveStats.speakers || speakerDirectory.length;

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[330px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-2.5 min-w-0 overflow-hidden`}
      >
        <div>
          <h2 className="font-serif-editorial text-lg font-bold flex items-center gap-2">
            <Mic className="w-4 h-4 text-[var(--bronze-btn)]" /> Sermons Archive
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">
            {loadingCatalog
              ? 'Loading 70,418-sermon archive...'
              : `${sermons.length.toLocaleString()} sermons · ${speakerCount.toLocaleString()} speakers · v2`}
          </p>
        </div>

        {/* 4 Browse Modes matching Mac App: Passage, Topics, Speakers, All */}
        <div className="grid grid-cols-4 gap-1 text-xs font-semibold">
          {(
            [
              ['passage', 'Passage'],
              ['topics', 'Topics'],
              ['speakers', 'Speakers'],
              ['all', 'All'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                if (id !== 'topics') setSelectedTopicFilter(null);
                if (id !== 'speakers') setSelectedSpeakerFilter(null);
              }}
              className={`py-1.5 rounded-lg cursor-pointer border ${
                mode === id ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--ink-secondary)]" />
          <input
            type="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              mode === 'speakers' && !selectedSpeakerFilter
                ? 'Search 2,202 speakers (Tozer, Spurgeon, Ravenhill...)'
                : mode === 'topics' && !selectedTopicFilter
                  ? 'Search 14,971 sermon topics...'
                  : 'Search John 3:16, prayer, grace, Ravenhill...'
            }
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
          />
        </div>

        {/* Contextual sub-header */}
        {mode === 'passage' && (
          <div className="flex items-center justify-between text-xs px-0.5">
            <span className="font-semibold text-[var(--ink-secondary)] truncate">
              {currentRefLabel} ({passageMatches.exact.length > 0 ? passageMatches.exact.length : passageMatches.all.length})
            </span>
            <button
              type="button"
              onClick={() => setSearch('')}
              className="font-bold text-[var(--bronze-btn)] cursor-pointer shrink-0"
            >
              Current Verse
            </button>
          </div>
        )}

        {mode === 'speakers' && selectedSpeakerFilter && (
          <button
            type="button"
            onClick={() => setSelectedSpeakerFilter(null)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-selected)] text-xs font-bold text-[var(--bronze-btn)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> {selectedSpeakerFilter} · All Speakers
          </button>
        )}

        {mode === 'topics' && selectedTopicFilter && (
          <button
            type="button"
            onClick={() => setSelectedTopicFilter(null)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-selected)] text-xs font-bold text-[var(--bronze-btn)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> #{selectedTopicFilter} · All Sermon Topics
          </button>
        )}

        {/* Directory List (Speakers / Topics) OR Sermon Rows */}
        <div className="flex-1 overflow-y-auto space-y-1.5 safe-bottom-scroll">
          {loadingCatalog ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--ink-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--bronze-btn)]" /> Indexing 70,418 sermons...
            </div>
          ) : mode === 'speakers' && !selectedSpeakerFilter ? (
            filteredDirectorySpeakers.map((sp) => (
              <button
                key={sp.name}
                type="button"
                onClick={() => {
                  setSelectedSpeakerFilter(sp.name);
                  setSearch('');
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] cursor-pointer flex items-center justify-between gap-2"
              >
                <span className="text-xs font-bold truncate">{sp.name}</span>
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] shrink-0">
                  {sp.count.toLocaleString()}
                </span>
              </button>
            ))
          ) : mode === 'topics' && !selectedTopicFilter ? (
            filteredDirectoryTopics.map((tp) => (
              <button
                key={tp.name}
                type="button"
                onClick={() => {
                  setSelectedTopicFilter(tp.name);
                  setSearch('');
                }}
                className="w-full text-left px-3 py-2.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] cursor-pointer flex items-center justify-between gap-2"
              >
                <span className="text-xs font-bold truncate">#{tp.name}</span>
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] shrink-0">
                  {tp.count.toLocaleString()}
                </span>
              </button>
            ))
          ) : filtered.length === 0 ? (
            <p className="text-xs text-[var(--ink-secondary)] p-3 text-center">No sermons match this filter.</p>
          ) : (
            filtered.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSelectedId(s.id);
                  onSelectSermon?.(s.id);
                  setMobileShowDetail(true);
                }}
                className={`w-full text-left p-3 rounded-xl border cursor-pointer space-y-1 ${
                  active?.id === s.id
                    ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                    : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                }`}
              >
                <div className="text-xs font-bold text-[var(--ink-primary)] line-clamp-2">{s.title}</div>
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-secondary)]">
                  <span className="font-semibold text-[var(--bronze-btn)] truncate">{s.speaker}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {s.duration && <span className="font-mono text-[11px]">{s.duration}</span>}
                    {s.hasTranscript && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-insight)] border border-[var(--border-warm)] text-[10px] font-mono font-bold text-[var(--bronze-btn)]">
                        TXT
                      </span>
                    )}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      <div className={`${mobileShowDetail ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 overflow-hidden`}>
        <div className="md:hidden px-3 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--bronze-btn)] text-sm font-bold text-[var(--bronze-btn)] shadow-xs active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>All Sermons ({sermons.length.toLocaleString()})</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
          {active ? (
            <div className="max-w-4xl mx-auto space-y-5 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-warm)] min-w-0">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold">
                      {active.speaker} {active.duration ? `· ${active.duration}` : ''}
                    </span>
                    {!loadingDetail && (
                      <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                        {detailSource === 'offline_bundle'
                          ? '● Full Offline Bundle'
                          : detailSource === 'cached_local'
                            ? '● Saved Offline'
                            : detailSource === 'sermonindex_v2'
                              ? '● SermonIndex v2 · Cached Offline'
                              : 'Catalog Preview (Offline)'}
                      </span>
                    )}
                  </div>
                  <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold break-words">{active.title}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const secs: Array<Parameters<typeof printStudyDocument>[0]['sections'][number]> = [];
                      if (active.refs.length > 0) {
                        secs.push({ kind: 'chips', heading: 'Scripture Passages', items: active.refs.map(formatCanonicalRef) });
                      }
                      if (active.topics.length > 0) {
                        secs.push({ kind: 'chips', heading: 'Sermon Topics', items: active.topics.map((t) => `#${t}`) });
                      }
                      if (active.summary || active.description) {
                        secs.push({ kind: 'markdown', heading: 'Sermon Summary', content: [active.summary, active.description !== active.summary ? active.description : ''].filter(Boolean).join('\n\n') });
                      }
                      if (active.outline.length > 0) {
                        secs.push({
                          kind: 'markdown',
                          heading: 'Sermon Outline',
                          content: active.outline.map((sec) => `### ${sec.heading}\n${sec.points.map((pt) => `- ${pt}`).join('\n')}`).join('\n\n'),
                        });
                      }
                      if (active.quotes.length > 0) {
                        secs.push({ kind: 'list', heading: 'Notable Quotes', items: active.quotes.map((q) => `"${q}"`) });
                      }
                      if (active.applicationPoints.length > 0) {
                        secs.push({ kind: 'list', heading: 'Application', items: active.applicationPoints });
                      }
                      if (transcript && showTranscript) {
                        secs.push({ kind: 'markdown', heading: 'Full Transcript', content: transcript });
                      }
                      printStudyDocument({
                        title: active.title,
                        subtitle: `${active.speaker}${active.duration ? ` · ${active.duration}` : ''} · Sermons Archive`,
                        sections: secs,
                      });
                    }}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print
                  </button>
                  <button
                    type="button"
                    onClick={() => onJournalSermon(active)}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-bold cursor-pointer"
                  >
                    Save to Notes
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskLocalAI(
                        `Synthesize the biblical message of the sermon '${active.title}' by ${active.speaker}. Summary: ${active.summary || active.description || 'N/A'}. Key verses: ${active.refs.map(formatCanonicalRef).join(', ')}.${transcript ? ` Transcript excerpt: ${transcript.slice(0, 900)}` : ''}`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                  >
                    Study with Local AI
                  </button>
                </div>
              </div>

              {loadingDetail && (
                <div className="p-4 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-warm)] flex items-center gap-2 text-xs font-semibold text-[var(--bronze-btn)]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  Loading full sermon summary, outline, audio &amp; transcript from SermonIndex v2 (will be saved offline)...
                </div>
              )}

              {active.mp3Url && (
                <div className="p-3.5 sm:p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--bronze-btn)]">Audio Sermon Player (SermonIndex)</span>
                    <div className="flex items-center gap-1 text-xs font-bold">
                      {[1, 1.2, 1.5, 2].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setPlaybackRate(r)}
                          className={`px-2 py-0.5 rounded-md cursor-pointer border ${
                            playbackRate === r
                              ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                              : 'bg-[var(--bg-paper)] border-[var(--border-warm)] text-[var(--ink-secondary)]'
                          }`}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>
                  </div>
                  <audio ref={audioRef} controls preload="none" src={active.mp3Url} className="w-full max-w-full" />
                </div>
              )}

              {(active.refs.length > 0 || active.topics.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {active.refs.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0">
                      <div className="text-xs font-bold text-[var(--ink-secondary)]">
                        Scripture Passages ({active.refs.length})
                      </div>
                      {active.refs.length > 12 ? (
                        <CollapsibleLinksBar
                          refs={active.refs}
                          resetKey={active.id}
                          refsLabel="Passages"
                          onNavigateVerse={onNavigateVerse}
                        />
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {active.refs.map((cid) => (
                            <button
                              key={cid}
                              type="button"
                              onClick={() => onNavigateVerse(cid)}
                              className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] cursor-pointer"
                            >
                              {formatCanonicalRef(cid)} →
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {active.topics.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2">
                      <div className="text-xs font-bold text-[var(--ink-secondary)]">
                        Sermon Topics ({active.topics.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {active.topics.map((t) => {
                          const matched = findMatchingTopic(t, topics);
                          const isBuilding = buildingTag === t;
                          return matched ? (
                            <button
                              key={t}
                              type="button"
                              onClick={() => onOpenTopic(matched.id)}
                              title={`Open Thompson Chain #${matched.chainNumber}: ${matched.name}`}
                              className="text-xs font-semibold px-2.5 py-1 rounded-full bg-purple-500/12 text-purple-800 dark:text-purple-300 border border-purple-500/35 hover:border-[var(--bronze-btn)] cursor-pointer"
                            >
                              <span className="font-mono mr-1">#{matched.chainNumber}</span>
                              {t} →
                            </button>
                          ) : (
                            <button
                              key={t}
                              type="button"
                              disabled={Boolean(buildingTag)}
                              onClick={async () => {
                                setBuildingTag(t);
                                try {
                                  await onCreateAndOpenTopic(t, active.refs);
                                } finally {
                                  setBuildingTag(null);
                                }
                              }}
                              title={`Create topic '${t}' & auto-build Scripture + Topic chain`}
                              className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--bg-paper)] border border-dashed border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-[var(--ink-secondary)] hover:text-[var(--bronze-btn)] cursor-pointer disabled:opacity-60"
                            >
                              {isBuilding ? `Building #${t}...` : `#${t} +`}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(active.summary || active.description) && (
                <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0 break-words">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">Sermon Summary</h3>
                  {active.summary && <p className="font-serif-editorial text-sm font-semibold leading-relaxed">{active.summary}</p>}
                  {active.description && active.description !== active.summary && (
                    <p className="font-serif-editorial text-sm leading-relaxed text-[var(--ink-secondary)]">{active.description}</p>
                  )}
                </div>
              )}

              {(active.outline.length > 0 || active.quotes.length > 0 || active.applicationPoints.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {active.outline.length > 0 && (
                    <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0 break-words">
                      <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">Sermon Outline</h3>
                      {active.outline.map((sec, idx) => (
                        <div key={idx} className="space-y-1">
                          <div className="font-serif-editorial font-bold text-sm text-[var(--bronze-btn)]">{sec.heading}</div>
                          {sec.points.length > 0 && (
                            <ul className="list-disc pl-5 space-y-1 text-sm text-[var(--ink-primary)]">
                              {sec.points.map((pt, i) => (
                                <li key={i}>{pt}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {(active.quotes.length > 0 || active.applicationPoints.length > 0) && (
                    <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 break-words">
                      {active.quotes.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">Notable Quotes</h3>
                          {active.quotes.map((q, i) => (
                            <blockquote key={i} className="border-l-4 border-[var(--bronze-btn)] bg-[var(--bg-insight)] px-3.5 py-2 rounded-r-xl italic font-serif-editorial text-sm break-words">
                              &ldquo;{q}&rdquo;
                            </blockquote>
                          ))}
                        </div>
                      )}
                      {active.applicationPoints.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-bold uppercase text-emerald-700 dark:text-emerald-400">Application</h3>
                          <ul className="list-disc pl-5 space-y-1.5 text-sm font-serif-editorial">
                            {active.applicationPoints.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Full Transcript */}
              <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-warm)]">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                    Full Transcript {transcript ? `(${transcript.length.toLocaleString()} chars)` : ''}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    {transcript && showTranscript && (
                      <div className="relative flex-1 sm:flex-none sm:w-44">
                        <Search className="w-3 h-3 absolute left-2.5 top-2 text-[var(--ink-secondary)]" />
                        <input
                          type="search"
                          autoComplete="off"
                          value={transcriptSearch}
                          onChange={(e) => setTranscriptSearch(e.target.value)}
                          placeholder="Find in transcript..."
                          className="pl-7 pr-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs w-full"
                        />
                      </div>
                    )}
                    {transcript && (
                      <button
                        type="button"
                        onClick={() => setShowTranscript((v) => !v)}
                        className="px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-semibold cursor-pointer shrink-0"
                      >
                        {showTranscript ? 'Hide Transcript' : 'Show Transcript'}
                      </button>
                    )}
                  </div>
                </div>
                {loadingDetail ? (
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)] py-4">
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--bronze-btn)]" /> Loading sermon transcript...
                  </div>
                ) : transcript ? (
                  showTranscript && (
                    <RichEditorialPreview
                      content={transcript}
                      fontSize={fontSize}
                      highlightQuery={transcriptSearch}
                      onNavigateVerse={onNavigateVerse}
                      onOpenWordStudy={onOpenWordStudy}
                    />
                  )
                ) : (
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {detailSource === 'catalog_only'
                      ? 'Connect to the internet briefly to fetch this sermon’s full transcript from SermonIndex v2 (it will be cached offline afterward).'
                      : 'No written transcript available for this recording.'}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-[var(--ink-secondary)] p-6">
              Select a sermon to listen and study.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
