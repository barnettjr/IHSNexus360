import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  HelpCircle,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Minus,
  Navigation,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Trash2,
  Type,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { findStrongsRefSpans, formatCanonicalRef } from '../data/books';
import type {
  BiblicalPerson,
  BiblicalPlace,
  BiblicalTopic,
  ColorSchemePreference,
  DriveSyncRuntimeStatus,
  GoogleDriveSyncState,
  LibraryDocument,
  LocalAIConfig,
  LocalAIProvider,
  PersonalNote,
  SermonItem,
  StudySectionsDataset,
  StudySectionTab,
  SynchronologyEntry,
} from '../types/models';
import {
  findVersesMentioningName,
  getConnectionsForVerse,
  getVerseTextSync,
  loadBibleTranslation,
  loadPeople,
  loadPlaces,
  loadSermons,
  loadStepBibleInterlinear,
  loadStrongsLexicon,
  loadStrongsOccurrences,
} from '../engines/dataLoader';
import {
  DANIEL_KINGDOM_STYLE,
  STREAM_BY_ID,
  formatYearRange,
  getContemporariesForPerson,
  getHistoricalEmpiresForPlace,
  getSynchronologyForVerse,
  loadSynchronologyEntries,
} from '../engines/synchronologyEngine';
import {
  EMPTY_STUDY_SECTIONS,
  findStudyItemById,
  formatFulfillmentLabel,
  getBookOverviewById,
  getStudyLinksForPerson,
  getStudyLinksForPlace,
  getStudyLinksForStrongs,
  getStudyLinksForTopic,
  getStudyLinksForVerse,
  loadBookOverviews,
  loadStudySections,
} from '../engines/studySectionsEngine';
import { printStudyDocument } from '../engines/printHelper';
export { TimelineView } from './TimelineWorkspace';
export { KnowledgeGraphWorkspace as KnowledgeGraphView } from './KnowledgeGraphWorkspace';
import { normalizeTopicKey } from '../engines/topicChainEngine';
import {
  compileSearchQuery,
  scorePerson,
  scorePlace,
  scoreTextField,
  scoreTopic,
} from '../engines/searchRanking';
import { testLocalLLMConnection } from '../engines/localAIEngine';
import { exportUserSnapshot, mergeUserSnapshot, userDb, type CustomTranslationRecord, type UserBackupPayload } from '../db/storage';
import { decryptPayload, encryptPayload, type EncryptedEnvelope } from '../engines/cryptoAndDriveSync';

// ============================================================================
// 1. THOMPSON CHAIN TOPICS (Authentic Numbers, Relevance Search, <dialog> Add, No Delete)
// ============================================================================
export const TopicsView: React.FC<{
  topics: BiblicalTopic[];
  selectedTopicId: string;
  primaryTranslation: string;
  notes: PersonalNote[];
  mobileInitialDetail?: boolean;
  onSelectTopic: (id: string) => void;
  onCreateTopic: (name: string, category: string, description: string) => Promise<void>;
  onRebuildTopicConnections: (topic: BiblicalTopic) => Promise<void>;
  onNavigateVerse: (cid: string) => void;
  onOpenNote: (id: string) => void;
  onOpenSermon: (sermonId: string) => void;
  onAddNoteForTopic: (topic: BiblicalTopic) => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({
  topics,
  selectedTopicId,
  primaryTranslation,
  notes,
  mobileInitialDetail = false,
  onSelectTopic,
  onCreateTopic,
  onRebuildTopicConnections,
  onNavigateVerse,
  onOpenNote,
  onOpenSermon,
  onAddNoteForTopic,
  onAskLocalAI,
}) => {
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Theology');
  const [newDesc, setNewDesc] = useState('');
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [sermons, setSermons] = useState<SermonItem[]>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    loadSermons().then(setSermons);
  }, []);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedTopicId]);

  const filtered = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return topics.slice(0, 200);

    const scored: Array<{ score: number; t: BiblicalTopic }> = [];
    for (const t of topics) {
      const score = scoreTopic(t, compiled);
      if (score > 0) scored.push({ score, t });
    }
    scored.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.t.keyVerses.length !== b.t.keyVerses.length) return b.t.keyVerses.length - a.t.keyVerses.length;
      if (a.t.name.length !== b.t.name.length) return a.t.name.length - b.t.name.length;
      return a.t.chainNumber - b.t.chainNumber;
    });
    return scored.slice(0, 200).map((x) => x.t);
  }, [topics, search]);

  const active = topics.find((t) => t.id === selectedTopicId) || filtered[0];
  const duplicateTopic = useMemo(() => {
    const norm = newName.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm) return null;
    return topics.find((t) => t.name.trim().toLowerCase().replace(/\s+/g, ' ') === norm) || null;
  }, [topics, newName]);

  const relatedObjs = useMemo(() => {
    if (!active) return [];
    const set = new Set(active.relatedTopics);
    return topics.filter((t) => set.has(t.id));
  }, [topics, active]);

  const linkedSermons = useMemo(() => {
    if (!active || sermons.length === 0) return [];
    const norm = normalizeTopicKey(active.name);
    const verseSet = new Set(active.keyVerses);
    const scored: Array<{ s: SermonItem; score: number }> = [];
    for (const s of sermons) {
      let score = 0;
      for (const t of s.topics) {
        const tl = t.toLowerCase();
        if (tl === norm) { score += 100; break; }
        if (tl.includes(norm) || (norm.length >= 5 && norm.includes(tl))) { score += 60; break; }
      }
      if (score === 0 && s.title.toLowerCase().includes(norm)) score += 45;
      if (verseSet.size > 0 && s.refs.length > 0) {
        let shared = 0;
        for (const r of s.refs) if (verseSet.has(r)) shared++;
        if (shared > 0) score += shared * 20;
      }
      if (score >= 40) {
        scored.push({ s, score });
        if (scored.length >= 80 && score >= 100) break;
      }
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, 10).map((x) => x.s);
  }, [active, sermons]);

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[300px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-3 min-w-0 overflow-hidden`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-serif-editorial text-lg font-bold">Thompson Topics</h2>
            <p className="text-xs text-[var(--ink-secondary)]">{topics.length.toLocaleString()} topic chains</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewName('');
              setNewDesc('');
              dialogRef.current?.showModal();
            }}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Add Topic
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--ink-secondary)]" />
          <input
            type="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search topics or #chain..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 min-w-0 safe-bottom-scroll">
          {filtered.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                onSelectTopic(t.id);
                setMobileShowDetail(true);
              }}
              className={`w-full text-left p-2.5 rounded-xl border cursor-pointer flex items-center gap-2.5 ${
                active?.id === t.id
                  ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              <span
                className={`text-xs font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                  active?.id === t.id ? 'bg-[var(--bronze-btn)] text-white' : 'bg-[var(--bg-insight)] text-[var(--bronze-btn)]'
                }`}
              >
                #{t.chainNumber}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">{t.name}</div>
                <div className="text-xs text-[var(--ink-secondary)] truncate">
                  {t.category} · {t.keyVerses.length} verses
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <div className={`${mobileShowDetail ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 overflow-hidden`}>
        <div className="md:hidden px-3 py-2 bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--bronze-btn)] text-sm font-bold text-[var(--bronze-btn)] shadow-xs active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>All Topics ({topics.length.toLocaleString()})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNewName('');
              setNewDesc('');
              dialogRef.current?.showModal();
            }}
            className="inline-flex items-center gap-1 px-3.5 py-2 min-h-[42px] rounded-xl bg-[var(--bronze-btn)] text-white text-sm font-bold cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" /> Add
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
          {active && (
            <div className="max-w-4xl mx-auto space-y-5 min-w-0">
              <div className="space-y-2 pb-4 border-b border-[var(--border-warm)] min-w-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--bronze-btn)] text-white text-xs font-mono font-bold">
                        CHAIN #{active.chainNumber}
                      </span>
                      <span className="text-xs font-semibold text-[var(--ink-secondary)]">{active.category}</span>
                    </div>
                    <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold break-words">{active.name}</h1>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={rebuilding}
                      onClick={async () => {
                        setRebuilding(true);
                        try {
                          await onRebuildTopicConnections(active);
                        } finally {
                          setRebuilding(false);
                        }
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--bronze-btn)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer disabled:opacity-55"
                      title="Automatically discover & link Scriptures, related Thompson topics, notes, and sermons locally"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${rebuilding ? 'animate-spin' : ''}`} />
                      {rebuilding ? 'Building Chain...' : active.keyVerses.length === 0 ? 'Auto-Build Chain' : 'Expand Chain'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        printStudyDocument({
                          title: `Thompson Chain #${active.chainNumber}: ${active.name}`,
                          subtitle: `${active.category} · ${active.keyVerses.length} Canonical Scriptures`,
                          sections: [
                            ...(active.description ? [{ kind: 'markdown' as const, content: active.description }] : []),
                            ...(relatedObjs.length > 0
                              ? [{ kind: 'chips' as const, heading: 'Related Thompson Chains', items: relatedObjs.map((r) => `#${r.chainNumber} ${r.name}`) }]
                              : []),
                            {
                              kind: 'verses' as const,
                              heading: `Canonical Scripture Chain (${active.keyVerses.length} verses)`,
                              items: active.keyVerses.map((cid) => ({
                                ref: formatCanonicalRef(cid),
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
                      onClick={() => onAddNoteForTopic(active)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                    >
                      <StickyNote className="w-3.5 h-3.5 text-[var(--bronze-btn)]" /> Add Note
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAskLocalAI(
                          `Synthesize the biblical theme and Thompson Chain Topic #${active.chainNumber}: "${active.name}" (${active.category}). Description: ${active.description}. Key scriptures in this chain: ${active.keyVerses
                            .slice(0, 12)
                            .map(formatCanonicalRef)
                            .join(', ')}. Related topics: ${relatedObjs
                            .slice(0, 6)
                            .map((r) => `#${r.chainNumber} ${r.name}`)
                            .join(', ')}. Trace how this theme develops from the Old Testament to the New Testament and highlight key cross-references.`
                        )
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                    </button>
                  </div>
                </div>
                <p className="text-sm text-[var(--ink-secondary)] break-words">{active.description}</p>
              </div>

              {(() => {
                const linked = notes.filter((n) => (n.linkedTopicIds || []).includes(active.id));
                if (linked.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                      Your Notes on this Topic ({linked.length})
                    </h3>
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

              {relatedObjs.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                    Related Thompson Chains ({relatedObjs.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {relatedObjs.map((rel) => (
                      <button
                        key={rel.id}
                        type="button"
                        onClick={() => onSelectTopic(rel.id)}
                        className="px-3 py-1 rounded-full bg-[var(--bg-insight)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-semibold cursor-pointer"
                      >
                        <span className="font-mono text-[var(--bronze-btn)] mr-1">#{rel.chainNumber}</span>
                        {rel.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {linkedSermons.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                    Related Sermons ({linkedSermons.length})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {linkedSermons.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onOpenSermon(s.id)}
                        className="text-left p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer flex items-start gap-2.5 min-w-0"
                      >
                        <Mic className="w-4 h-4 text-[var(--bronze-btn)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--ink-primary)] truncate">{s.title}</div>
                          <div className="text-xs text-[var(--ink-secondary)] truncate">
                            {s.speaker} {s.duration ? `· ${s.duration}` : ''}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                  Canonical Scripture Chain ({active.keyVerses.length} verses)
                </h3>
                {active.keyVerses.length === 0 ? (
                  <div className="p-5 rounded-2xl bg-[var(--bg-insight)] border border-[var(--border-selected)] text-center space-y-3">
                    <p className="text-sm text-[var(--ink-primary)] font-semibold">
                      No verses linked to &ldquo;{active.name}&rdquo; yet.
                    </p>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Click below to automatically scan your local Bible, 5,333 Thompson Topics, Sermons, and Notes to build this topic&apos;s Scripture chain.
                    </p>
                    <button
                      type="button"
                      disabled={rebuilding}
                      onClick={async () => {
                        setRebuilding(true);
                        try {
                          await onRebuildTopicConnections(active);
                        } finally {
                          setRebuilding(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer disabled:opacity-55"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${rebuilding ? 'animate-spin' : ''}`} />
                      {rebuilding ? 'Building Chain...' : 'Auto-Build Scripture & Topic Chain'}
                    </button>
                  </div>
                ) : (
                  active.keyVerses.map((cid, idx) => (
                    <button
                      key={`${cid}-${idx}`}
                      type="button"
                      onClick={() => onNavigateVerse(cid)}
                      className="w-full text-left p-3.5 sm:p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer flex items-start gap-3 min-w-0 overflow-hidden"
                    >
                      <span className="w-6 h-6 rounded-full bg-[var(--gold-accent)] text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="text-xs font-bold text-sky-800 dark:text-sky-300">{formatCanonicalRef(cid)}</span>
                          {idx + 1 < active.keyVerses.length && (
                            <span className="text-xs text-[var(--ink-secondary)]">
                              Next → {formatCanonicalRef(active.keyVerses[idx + 1])}
                            </span>
                          )}
                        </div>
                        <p className="font-serif-editorial text-sm text-[var(--ink-primary)] break-words">
                          &ldquo;{getVerseTextSync(primaryTranslation, cid) || 'Open verse in Bible Reader'}&rdquo;
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Native <dialog> Modal for Adding a Topic (with live duplicate guard!) */}
      <dialog ref={dialogRef} aria-labelledby="add-topic-title">
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h1 id="add-topic-title" className="font-serif-editorial text-xl font-bold">
              Add New Thompson Chain Topic
            </h1>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close"
              className="p-1 rounded-lg hover:bg-[var(--bg-toolbar)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Topic Name</label>
              <input
                type="text"
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Perseverance, Humility..."
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
            </div>

            {duplicateTopic && (
              <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-600/40 flex items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-bold">Topic Already Exists</div>
                  <div className="text-[var(--ink-secondary)]">
                    &lsquo;{duplicateTopic.name}&rsquo; (Chain #{duplicateTopic.chainNumber}) is already in your library.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectTopic(duplicateTopic.id);
                    dialogRef.current?.close();
                  }}
                  className="px-3 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  Open Topic →
                </button>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Category</label>
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Description (Optional)</label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Brief summary of this study chain..."
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="px-4 py-2 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!newName.trim() || Boolean(duplicateTopic) || creatingTopic}
              onClick={async () => {
                setCreatingTopic(true);
                try {
                  await onCreateTopic(newName.trim(), newCategory.trim() || 'Theology', newDesc.trim());
                  setMobileShowDetail(true);
                  dialogRef.current?.close();
                } finally {
                  setCreatingTopic(false);
                }
              }}
              className="px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              {creatingTopic ? 'Building Topic Chain...' : 'Create & Build Chain'}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
};

// ============================================================================
// 2. BIBLICAL PEOPLE (2,621 Deduplicated People + Verified Relationships)
// ============================================================================
export const PeopleView: React.FC<{
  selectedPersonId: string;
  primaryTranslation: string;
  notes: PersonalNote[];
  mobileInitialDetail?: boolean;
  onSelectPerson: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenNote: (id: string) => void;
  onOpenTimelineAtYear?: (year: number, syncId?: string) => void;
  onOpenStudySection?: (tab: StudySectionTab, itemId?: string, query?: string) => void;
  onAddNoteForPerson: (person: BiblicalPerson, sampleRefs: string[]) => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({
  selectedPersonId,
  primaryTranslation,
  notes,
  mobileInitialDetail = false,
  onSelectPerson,
  onNavigateVerse,
  onOpenNote,
  onOpenTimelineAtYear,
  onOpenStudySection,
  onAddNoteForPerson,
  onAskLocalAI,
}) => {
  const [people, setPeople] = useState<BiblicalPerson[]>([]);
  const [syncEntries, setSyncEntries] = useState<SynchronologyEntry[]>([]);
  const [studyData, setStudyData] = useState<StudySectionsDataset>(EMPTY_STUDY_SECTIONS);
  const [search, setSearch] = useState('');
  const [matchedVerses, setMatchedVerses] = useState<Array<{ cid: string; text: string }>>([]);
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedPersonId]);

  useEffect(() => {
    loadPeople().then(setPeople);
    loadSynchronologyEntries().then(setSyncEntries).catch(() => {});
    loadStudySections().then(setStudyData).catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return people.slice(0, 160);
    const scored: Array<{ score: number; p: BiblicalPerson }> = [];
    for (const p of people) {
      const score = scorePerson(p, compiled);
      if (score > 0) scored.push({ score, p });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.p.name.length !== b.p.name.length) return a.p.name.length - b.p.name.length;
      return a.p.name.localeCompare(b.p.name);
    });
    return scored.slice(0, 160).map((x) => x.p);
  }, [people, search]);

  const active = people.find((p) => p.id === selectedPersonId) || filtered[0];
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    findVersesMentioningName(primaryTranslation, active.name, 25).then((res) => {
      if (!cancelled) setMatchedVerses(res);
    });
    return () => {
      cancelled = true;
    };
  }, [active?.id, primaryTranslation]);

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[290px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-3 min-w-0 overflow-hidden`}
      >
        <div>
          <h2 className="font-serif-editorial text-lg font-bold flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--bronze-btn)]" /> Biblical People
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">{people.length.toLocaleString()} deduplicated people</p>
        </div>
        <input
          type="search"
          autoComplete="off"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search Job, Eliphaz, David, Paul..."
          className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
        />
        <div className="flex-1 overflow-y-auto space-y-1.5 min-w-0 safe-bottom-scroll">
          {filtered.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelectPerson(p.id);
                setMobileShowDetail(true);
              }}
              className={`w-full text-left p-2.5 rounded-xl border cursor-pointer ${
                active?.id === p.id ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              <div className="text-xs font-bold truncate">{p.name}</div>
              <div className="text-xs text-[var(--ink-secondary)] truncate">
                {(p.vc ?? p.verses?.length ?? 0).toLocaleString()} verses · {(p.rels || []).length} relationships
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
            <span>All People ({people.length.toLocaleString()})</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll min-w-0">
          {active && (
            <div className="max-w-4xl mx-auto space-y-5 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-warm)] min-w-0">
                <div className="min-w-0">
                  <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold break-words">{active.name}</h1>
                  {(active.alt || []).length > 0 && (
                    <p className="text-xs text-[var(--ink-secondary)] mt-1 break-words">Also known as: {(active.alt || []).join(', ')}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      printStudyDocument({
                        title: active.name,
                        subtitle: `Biblical Person${(active.alt || []).length ? ` · Also known as ${(active.alt || []).join(', ')}` : ''}`,
                        sections: [
                          ...(active.bio ? [{ kind: 'markdown' as const, heading: 'Biography', content: active.bio }] : []),
                          ...((active.rels || []).length > 0
                            ? [{ kind: 'chips' as const, heading: 'Biblical Relationships', items: (active.rels || []).map((r) => `${r.name} (${r.rel})`) }]
                            : []),
                          {
                            kind: 'verses' as const,
                            heading: `Scripture References (${matchedVerses.length})`,
                            items: matchedVerses.map((v) => ({ ref: formatCanonicalRef(v.cid), text: v.text })),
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
                    onClick={() => onAddNoteForPerson(active, matchedVerses.slice(0, 6).map((v) => v.cid))}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <StickyNote className="w-3.5 h-3.5 text-[var(--bronze-btn)]" /> Add Note
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskLocalAI(
                        `Provide a comprehensive biblical biography and theological significance study of ${active.name}${
                          (active.alt || []).length ? ` (also known as ${(active.alt || []).join(', ')})` : ''
                        }. Bio: ${active.bio || 'N/A'}. Known biblical relationships: ${
                          (active.rels || [])
                            .slice(0, 10)
                            .map((r) => `${r.name} (${r.rel})`)
                            .join(', ') || 'None listed'
                        }. Key passages: ${matchedVerses
                          .slice(0, 10)
                          .map((v) => formatCanonicalRef(v.cid))
                          .join(', ')}. Summarize their role in redemptive history and lessons from their life.`
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                  </button>
                </div>
              </div>

              {(() => {
                const linked = notes.filter((n) => (n.linkedEntityIds || []).includes(active.id));
                if (linked.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                      Your Notes ({linked.length})
                    </h3>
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

              {active.bio && (
                <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] font-serif-editorial text-sm leading-relaxed break-words">
                  {active.bio}
                </div>
              )}

              {/* Adams Synchronology, Ruling Empires & Biblical Contemporaries */}
              {(() => {
                const sync = getContemporariesForPerson(active.name, syncEntries, 'historical', active.id, active.alt || []);
                if (sync.matchedEntries.length === 0) return null;
                return (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold uppercase text-[var(--bronze-btn)]">
                          <Clock className="w-3.5 h-3.5" /> Adams Synchronology &amp; Contemporaries
                        </span>
                        {sync.lifespanYears != null && (
                          <span className="px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-800 dark:text-teal-300 text-[11px] font-bold">
                            Lifespan: {sync.lifespanYears} yrs
                          </span>
                        )}
                      </div>
                      {onOpenTimelineAtYear && sync.anchorYear !== null && (
                        <button
                          type="button"
                          onClick={() => onOpenTimelineAtYear(sync.anchorYear!, sync.matchedEntries[0]?.id)}
                          className="text-xs font-bold px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer"
                        >
                          View on Stream of Time →
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      {sync.historicalSpan && (
                        <span>
                          <strong className="text-[var(--ink-secondary)]">Historical:</strong>{' '}
                          <span className="font-mono font-bold">
                            {formatYearRange(sync.historicalSpan.start, sync.historicalSpan.end)}
                          </span>
                        </span>
                      )}
                      {sync.ussherSpan && (
                        <span>
                          <strong className="text-[var(--ink-secondary)]">Adams / Ussher:</strong>{' '}
                          <span className="font-mono font-bold text-[var(--bronze-btn)]">
                            {formatYearRange(sync.ussherSpan.start, sync.ussherSpan.end)}
                          </span>
                        </span>
                      )}
                      {sync.danielKingdoms.map((dk) => (
                        <span
                          key={dk}
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                          style={{
                            backgroundColor: DANIEL_KINGDOM_STYLE[dk].bg,
                            color: DANIEL_KINGDOM_STYLE[dk].fg,
                            borderColor: DANIEL_KINGDOM_STYLE[dk].border,
                          }}
                        >
                          {DANIEL_KINGDOM_STYLE[dk].short}
                        </span>
                      ))}
                    </div>

                    {sync.matchedEntries.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)]">
                          Stream of Time Records ({sync.matchedEntries.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sync.matchedEntries.slice(0, 8).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() =>
                                onOpenTimelineAtYear?.(
                                  Math.round((item.historicalStart + item.historicalEnd) / 2),
                                  item.id
                                )
                              }
                              className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer text-left"
                              style={{ borderLeftWidth: 3, borderLeftColor: STREAM_BY_ID[item.stream].color }}
                            >
                              <span className="font-bold">{item.title}</span>
                              <span className="text-[10px] font-mono text-[var(--ink-secondary)] ml-1.5">
                                ({formatYearRange(item.historicalStart, item.historicalEnd)})
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {sync.rulingEmpires.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)]">
                          Parallel World Empires During Lifetime
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sync.rulingEmpires.slice(0, 6).map((emp) => (
                            <button
                              key={emp.id}
                              type="button"
                              onClick={() => onOpenTimelineAtYear?.(Math.round((emp.historicalStart + emp.historicalEnd) / 2), emp.id)}
                              className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer text-left"
                              style={{ borderLeftWidth: 3, borderLeftColor: STREAM_BY_ID[emp.stream].color }}
                            >
                              <span className="font-bold">{emp.title.split('(')[0].trim()}</span>
                              <span className="text-[10px] font-mono text-[var(--ink-secondary)] ml-1.5">
                                ({formatYearRange(emp.historicalStart, emp.historicalEnd)})
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {sync.contemporaries.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)]">
                          Contemporaries Alive in the Same Era ({sync.contemporaries.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sync.contemporaries.slice(0, 18).map((c) => {
                            const target =
                              (c.personId ? peopleById.get(c.personId) : undefined) ||
                              people.find((p) => p.name.toLowerCase() === c.name.toLowerCase());
                            return (
                              <button
                                key={`${c.personId || c.name}-${c.stream}`}
                                type="button"
                                disabled={!target}
                                onClick={() => target && onSelectPerson(target.id)}
                                title={`${c.entryTitle} (${c.yearRange})`}
                                className={`text-xs px-2.5 py-1 rounded-full border ${
                                  target
                                    ? 'bg-[var(--bg-insight)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)] font-semibold cursor-pointer'
                                    : 'bg-[var(--bg-paper)] border-[var(--border-warm)] text-[var(--ink-secondary)] cursor-default'
                                }`}
                              >
                                <span
                                  className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle"
                                  style={{ backgroundColor: STREAM_BY_ID[c.stream].color }}
                                />
                                {c.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Linked Prayers & Prophecies from Study Sections */}
              {(() => {
                const pLinks = getStudyLinksForPerson(active.id, active.name, studyData);
                if (!onOpenStudySection || (pLinks.prayers.length === 0 && pLinks.prophecies.length === 0)) return null;
                return (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-[#DB2777]">
                      <BookOpen className="w-3.5 h-3.5" /> Study Sections: Prayers &amp; Prophecies ({pLinks.prayers.length + pLinks.prophecies.length})
                    </div>
                    {pLinks.prayers.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)]">
                          Prayers Offered ({pLinks.prayers.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {pLinks.prayers.map((pr) => (
                            <button
                              key={pr.id}
                              type="button"
                              onClick={() => onOpenStudySection('prayers', pr.id)}
                              className="text-xs px-2.5 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-700 hover:border-[#DB2777] font-semibold cursor-pointer"
                            >
                              {pr.title} ({formatCanonicalRef(pr.startRef)}) →
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {pLinks.prophecies.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-[var(--ink-secondary)]">
                          Prophecies &amp; Fulfillments ({pLinks.prophecies.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {pLinks.prophecies.map((pr) => (
                            <button
                              key={pr.id}
                              type="button"
                              onClick={() => onOpenStudySection('prophecies', pr.id)}
                              className="text-xs px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 border border-rose-300 dark:border-rose-700 hover:border-[#DB2777] font-semibold cursor-pointer"
                            >
                              {pr.title} ({formatFulfillmentLabel(pr.fulfillmentType)}) →
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {(active.rels || []).length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                    Biblical Relationships ({(active.rels || []).length})
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {(active.rels || []).map((r, i) => {
                      const target =
                        (r.id ? peopleById.get(r.id) : undefined) ||
                        people.find((p) => p.name.toLowerCase() === r.name.toLowerCase());
                      return (
                        <button
                          key={r.id || i}
                          type="button"
                          onClick={() => target && onSelectPerson(target.id)}
                          className="px-3 py-1.5 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-warm)] text-xs cursor-pointer hover:border-[var(--bronze-btn)]"
                        >
                          <span className="font-bold text-[var(--ink-primary)]">{target?.name || r.name}</span>
                          <span className="text-[var(--bronze-btn)] ml-1.5">({r.rel})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                  Scripture References ({(active.vc ?? matchedVerses.length).toLocaleString()} mentions · showing {matchedVerses.length})
                </h3>
                {matchedVerses.map(({ cid, text }) => (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => onNavigateVerse(cid)}
                    className="w-full text-left p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer space-y-1 min-w-0 break-words"
                  >
                    <div className="text-xs font-bold text-[var(--bronze-btn)]">{formatCanonicalRef(cid)}</div>
                    <p className="font-serif-editorial text-sm">{text}</p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. BIBLICAL PLACES (Interactive English Map + Non-Obstructive Local Maps Bar)
// ============================================================================
export const PlacesView: React.FC<{
  selectedPlaceId: string;
  primaryTranslation: string;
  notes: PersonalNote[];
  mobileInitialDetail?: boolean;
  onSelectPlace: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onOpenNote: (id: string) => void;
  onOpenTimelineAtYear?: (year: number, syncId?: string) => void;
  onOpenStudySection?: (tab: StudySectionTab, itemId?: string, query?: string) => void;
  onAddNoteForPlace: (place: BiblicalPlace, sampleRefs: string[]) => void;
  onAskLocalAI: (prompt: string) => void;
}> = ({
  selectedPlaceId,
  primaryTranslation,
  notes,
  mobileInitialDetail = false,
  onSelectPlace,
  onNavigateVerse,
  onOpenNote,
  onOpenTimelineAtYear,
  onOpenStudySection,
  onAddNoteForPlace,
  onAskLocalAI,
}) => {
  const [places, setPlaces] = useState<BiblicalPlace[]>([]);
  const [syncEntries, setSyncEntries] = useState<SynchronologyEntry[]>([]);
  const [studyData, setStudyData] = useState<StudySectionsDataset>(EMPTY_STUDY_SECTIONS);
  const [search, setSearch] = useState('');
  const [matchedVerses, setMatchedVerses] = useState<Array<{ cid: string; text: string }>>([]);
  const [mapStyle, setMapStyle] = useState<'english' | 'satellite'>('english');
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayersRef = useRef<L.TileLayer[]>([]);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const activeRef = useRef<BiblicalPlace | undefined>(undefined);
  const mapStyleRef = useRef<'english' | 'satellite'>('english');

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedPlaceId]);

  useEffect(() => {
    loadPlaces().then(setPlaces);
    loadSynchronologyEntries().then(setSyncEntries).catch(() => {});
    loadStudySections().then(setStudyData).catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const compiled = compileSearchQuery(search);
    if (!compiled.folded) return places.slice(0, 180);
    const scored: Array<{ score: number; pl: BiblicalPlace }> = [];
    for (const pl of places) {
      const score = scorePlace(pl, compiled);
      if (score > 0) scored.push({ score, pl });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.pl.name.length !== b.pl.name.length) return a.pl.name.length - b.pl.name.length;
      return a.pl.name.localeCompare(b.pl.name);
    });
    return scored.slice(0, 180).map((x) => x.pl);
  }, [places, search]);

  const active = places.find((p) => p.id === selectedPlaceId) || filtered[0];
  activeRef.current = active;
  mapStyleRef.current = mapStyle;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    findVersesMentioningName(primaryTranslation, active.name, 25).then((res) => {
      if (!cancelled) setMatchedVerses(res);
    });
    return () => {
      cancelled = true;
    };
  }, [active?.id, primaryTranslation]);

  const applyTileLayer = (map: L.Map, style: 'english' | 'satellite') => {
    for (const lyr of tileLayersRef.current) lyr.remove();
    tileLayersRef.current = [];

    if (style === 'english') {
      const esriEn = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri (English Labels)',
          maxZoom: 19,
        }
      ).addTo(map);
      tileLayersRef.current.push(esriEn);
    } else {
      const sat = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Imagery &copy; Esri',
          maxZoom: 19,
        }
      ).addTo(map);
      const labels = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Labels &copy; Esri',
          maxZoom: 19,
        }
      ).addTo(map);
      tileLayersRef.current.push(sat, labels);
    }
  };

  const syncMarkerAndCenter = (map: L.Map, place: BiblicalPlace | undefined, animate: boolean) => {
    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
    if (!place || place.lat == null || place.lon == null) return;
    const { lat, lon } = place;
    map.setView([lat, lon], 9, { animate });
    markerRef.current = L.circleMarker([lat, lon], {
      radius: 9,
      color: '#8E622B',
      fillColor: '#E0B262',
      fillOpacity: 0.92,
      weight: 3,
    })
      .bindTooltip(place.name, { direction: 'top', offset: [0, -10] })
      .addTo(map);
  };

  // Lazily initialize & resize Leaflet ONLY when map container has real non-zero dimensions (fixes blank map on mobile!)
  useEffect(() => {
    const el = mapElRef.current;
    if (!el) return;

    const ensureVisibleMap = () => {
      if (el.clientWidth === 0 || el.clientHeight === 0) return;
      if (!mapRef.current) {
        const p = activeRef.current;
        const initLat = p?.lat ?? 31.777;
        const initLon = p?.lon ?? 35.235;
        const map = L.map(el).setView([initLat, initLon], p?.lat != null ? 9 : 7);
        mapRef.current = map;
        applyTileLayer(map, mapStyleRef.current);
        syncMarkerAndCenter(map, p, false);
      } else {
        mapRef.current.invalidateSize({ animate: false });
        syncMarkerAndCenter(mapRef.current, activeRef.current, false);
      }
    };

    ensureVisibleMap();
    const ro = new ResizeObserver(() => {
      ensureVisibleMap();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      tileLayersRef.current = [];
      markerRef.current = null;
    };
  }, []);

  // Re-check size immediately after toggling mobile detail view
  useEffect(() => {
    if (!mobileShowDetail) return;
    const raf = requestAnimationFrame(() => {
      const el = mapElRef.current;
      if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
      if (!mapRef.current) {
        const p = activeRef.current;
        const map = L.map(el).setView([p?.lat ?? 31.777, p?.lon ?? 35.235], p?.lat != null ? 9 : 7);
        mapRef.current = map;
        applyTileLayer(map, mapStyleRef.current);
        syncMarkerAndCenter(map, p, false);
      } else {
        mapRef.current.invalidateSize({ animate: false });
        syncMarkerAndCenter(mapRef.current, activeRef.current, false);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [mobileShowDetail]);

  // Switch tile layers cleanly (English Map / Satellite EN)
  useEffect(() => {
    if (!mapRef.current) return;
    applyTileLayer(mapRef.current, mapStyle);
  }, [mapStyle]);

  // Update marker & center when active place changes
  useEffect(() => {
    const el = mapElRef.current;
    if (!mapRef.current || !el || el.clientWidth === 0 || el.clientHeight === 0) return;
    mapRef.current.invalidateSize({ animate: false });
    syncMarkerAndCenter(mapRef.current, active, true);
  }, [active]);

  return (
    <div className="flex flex-col md:flex-row h-full min-w-0 overflow-hidden">
      <aside
        className={`${
          mobileShowDetail ? 'hidden' : 'flex'
        } md:flex w-full md:w-[290px] flex-1 md:flex-none shrink-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-4 flex-col gap-3 min-w-0 overflow-hidden`}
      >
        <div>
          <h2 className="font-serif-editorial text-lg font-bold flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[var(--bronze-btn)]" /> Biblical Places
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">{places.length.toLocaleString()} mapped locations</p>
        </div>
        <input
          type="search"
          autoComplete="off"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search Jerusalem, Galilee, Babylon..."
          className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
        />
        <div className="flex-1 overflow-y-auto space-y-1.5 min-w-0 safe-bottom-scroll">
          {filtered.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => {
                onSelectPlace(pl.id);
                setMobileShowDetail(true);
              }}
              className={`w-full text-left p-2.5 rounded-xl border cursor-pointer ${
                active?.id === pl.id ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
              }`}
            >
              <div className="text-xs font-bold truncate">{pl.name}</div>
              <div className="text-xs text-[var(--ink-secondary)] truncate">
                {pl.type || 'Place'} · {(pl.vc ?? pl.verses?.length ?? 0).toLocaleString()} verses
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
            <span>All Places ({places.length.toLocaleString()})</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll space-y-5 min-w-0">
          <div className="max-w-4xl mx-auto space-y-4 min-w-0">
            {active && (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold break-words">{active.name}</h1>
                  {active.lat != null && active.lon != null && (
                    <span className="text-xs font-mono text-[var(--bronze-btn)]">
                      {active.lat.toFixed(4)}° N, {active.lon.toFixed(4)}° E{active.type ? ` · ${active.type}` : ''}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      printStudyDocument({
                        title: active.name,
                        subtitle: `Biblical Place${active.type ? ` · ${active.type}` : ''}${
                          active.lat != null && active.lon != null ? ` · ${active.lat.toFixed(4)}° N, ${active.lon.toFixed(4)}° E` : ''
                        }`,
                        sections: [
                          ...(active.desc ? [{ kind: 'markdown' as const, heading: 'Historical & Geographical Setting', content: active.desc }] : []),
                          {
                            kind: 'verses' as const,
                            heading: `Scripture Passages (${matchedVerses.length})`,
                            items: matchedVerses.map((v) => ({ ref: formatCanonicalRef(v.cid), text: v.text })),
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
                    onClick={() => onAddNoteForPlace(active, matchedVerses.slice(0, 6).map((v) => v.cid))}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
                  >
                    <StickyNote className="w-3.5 h-3.5 text-[var(--bronze-btn)]" /> Add Note
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskLocalAI(
                        `Provide a historical, geographical, and biblical significance study of the biblical place ${active.name}${
                          active.type ? ` (${active.type})` : ''
                        }${
                          active.lat != null && active.lon != null
                            ? ` located at ${active.lat.toFixed(3)}°N, ${active.lon.toFixed(3)}°E`
                            : ''
                        }. Description: ${active.desc || 'N/A'}. Key scripture passages: ${matchedVerses
                          .slice(0, 10)
                          .map((v) => formatCanonicalRef(v.cid))
                          .join(', ')}. Explain the major biblical events that occurred here and their significance.`
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                  </button>
                </div>
              </div>
            )}

            {active &&
              (() => {
                const linked = notes.filter((n) => (n.linkedEntityIds || []).includes(active.id));
                if (linked.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                      Your Notes ({linked.length})
                    </h3>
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

            {/* Unobstructed English Map Card + Clean Local Maps Bar Below */}
            <div className="rounded-2xl border border-[var(--border-warm)] bg-[var(--bg-card)] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] text-xs">
                <span className="font-semibold text-[var(--ink-secondary)] flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[var(--bronze-btn)]" />
                  {active?.lat != null && active?.lon != null
                    ? `${active.lat.toFixed(4)}° N, ${active.lon.toFixed(4)}° E`
                    : 'Biblical Atlas (English Labels)'}
                </span>
                <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] overflow-hidden font-semibold shrink-0">
                  {(
                    [
                      ['english', 'English Map'],
                      ['satellite', 'Satellite (EN)'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setMapStyle(id)}
                      className={`px-2.5 py-1 cursor-pointer ${
                        mapStyle === id ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div ref={mapElRef} className="w-full h-[270px] sm:h-[340px] z-0" />

              {active?.lat != null && active?.lon != null && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[var(--bg-subtoolbar)] border-t border-[var(--border-warm)] text-xs">
                  <span className="font-semibold text-[var(--ink-secondary)] flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-[var(--bronze-btn)]" /> Open in Local Maps:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={`https://maps.apple.com/?ll=${active.lat},${active.lon}&q=${encodeURIComponent(active.name)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bronze-btn)] text-white font-bold no-underline"
                    >
                      Apple Maps <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${active.lat},${active.lon}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-[var(--ink-primary)] font-bold no-underline"
                    >
                      Google Maps <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`geo:${active.lat},${active.lon}?q=${active.lat},${active.lon}(${encodeURIComponent(active.name)})`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)] text-[var(--bronze-btn)] font-semibold no-underline"
                    >
                      Device Maps
                    </a>
                  </div>
                </div>
              )}
            </div>

            {active && (
              <>
                {active.desc && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] font-serif-editorial text-sm leading-relaxed break-words">
                    {active.desc}
                  </div>
                )}

                {/* Historical Empires & Stream of Time Chronology for this Place */}
                {(() => {
                  const placeSync = getHistoricalEmpiresForPlace(active.name, syncEntries, 'historical');
                  if (placeSync.entries.length === 0) return null;
                  return (
                    <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold uppercase text-[var(--bronze-btn)]">
                          <Clock className="w-3.5 h-3.5" /> Historical Empires &amp; Timeline Eras ({placeSync.entries.length})
                        </span>
                        {onOpenTimelineAtYear && placeSync.earliestYear !== null && (
                          <button
                            type="button"
                            onClick={() => onOpenTimelineAtYear(placeSync.earliestYear!, placeSync.entries[0]?.id)}
                            className="text-xs font-bold px-2.5 py-1 rounded-lg bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer"
                          >
                            View on Stream of Time →
                          </button>
                        )}
                      </div>

                      {placeSync.danielKingdoms.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {placeSync.danielKingdoms.map((dk) => (
                            <span
                              key={dk}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                              style={{
                                backgroundColor: DANIEL_KINGDOM_STYLE[dk].bg,
                                color: DANIEL_KINGDOM_STYLE[dk].fg,
                                borderColor: DANIEL_KINGDOM_STYLE[dk].border,
                              }}
                            >
                              {DANIEL_KINGDOM_STYLE[dk].short}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {placeSync.entries.slice(0, 12).map((item) => {
                          const st = STREAM_BY_ID[item.stream];
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => onOpenTimelineAtYear?.(Math.round((item.historicalStart + item.historicalEnd) / 2), item.id)}
                              className="text-left p-2.5 rounded-xl bg-[var(--bg-paper)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer min-w-0 overflow-hidden break-words"
                              style={{ borderLeftWidth: 3.5, borderLeftColor: st.color }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px]">
                                <span className="font-bold uppercase" style={{ color: st.color }}>
                                  {st.shortLabel}
                                </span>
                                <span className="font-mono font-semibold text-[var(--ink-secondary)] shrink-0">
                                  {formatYearRange(item.historicalStart, item.historicalEnd)}
                                </span>
                              </div>
                              <div className="text-xs font-bold text-[var(--ink-primary)] truncate mt-0.5">{item.title}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Linked Gospel Harmony Events at This Location */}
                {(() => {
                  const plLinks = getStudyLinksForPlace(active.id, active.name, studyData);
                  if (!onOpenStudySection || plLinks.harmony.length === 0) return null;
                  return (
                    <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-[#DB2777]">
                        <BookOpen className="w-3.5 h-3.5" /> Harmony of the Gospels at {active.name} ({plLinks.harmony.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {plLinks.harmony.map((h) => {
                          const gCount = [h.matthew, h.mark, h.luke, h.john].filter((g) => g.length > 0).length;
                          return (
                            <button
                              key={h.id}
                              type="button"
                              onClick={() => onOpenStudySection('harmony', h.id)}
                              className="text-xs px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200 border border-sky-300 dark:border-sky-700 hover:border-[#DB2777] font-semibold cursor-pointer text-left"
                            >
                              #{h.order} {h.title} ({gCount} Gospel{gCount === 1 ? '' : 's'}) →
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                    Scripture Passages ({(active.vc ?? matchedVerses.length).toLocaleString()} mentions · showing {matchedVerses.length})
                  </h3>
                  {matchedVerses.map(({ cid, text }) => (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => onNavigateVerse(cid)}
                      className="w-full text-left p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] cursor-pointer space-y-1 min-w-0 break-words"
                    >
                      <div className="text-xs font-bold text-[var(--bronze-btn)]">{formatCanonicalRef(cid)}</div>
                      <p className="font-serif-editorial text-sm">{text}</p>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// KnowledgeGraphView is now implemented in ./KnowledgeGraphWorkspace.tsx (Option A Constellation + Mini-Map + Option C Live Preview & Custom Links) and re-exported at top of file.

// TimelineView is now implemented in ./TimelineWorkspace.tsx (Adams Stream of Time + Event Track) and re-exported at top of file.

// ============================================================================
// 6. SETTINGS VIEW (Per-User Google Drive E2EE Sync + Local AI Manager + Dark/Light/System Theme)
// ============================================================================
export const SettingsView: React.FC<{
  colorScheme: ColorSchemePreference;
  fontSize: number;
  useSerif: boolean;
  aiConfig: LocalAIConfig;
  driveState: GoogleDriveSyncState;
  driveSyncStatus: DriveSyncRuntimeStatus;
  driveSyncMessage: string;
  pendingSyncCount: number;
  passphrase: string;
  primaryTranslation: string;
  onChangeFontSize: (delta: number) => void;
  onSetFontSize: (size: number) => void;
  onToggleSerif: () => void;
  onSetPrimaryTranslation: (code: string) => void;
  onImportCustomBibleFiles: (files: FileList | File[]) => Promise<string[]>;
  onDeleteCustomBible: (code: string) => Promise<void>;
  onSetColorScheme: (pref: ColorSchemePreference) => void;
  onUpdateAIConfig: (next: LocalAIConfig) => void;
  onUpdateDriveClientId: (clientId: string) => void;
  onToggleAutoSync: (enabled: boolean) => void;
  onToggleRememberPassphrase: (remember: boolean) => void;
  onUpdatePassphrase: (pass: string) => void;
  onConnectGoogleDrive: () => void;
  onSyncGoogleDriveNow: () => void;
  onDisconnectGoogleDrive: () => void;
  onReloadUserData: () => void;
}> = ({
  colorScheme,
  fontSize,
  useSerif,
  aiConfig,
  driveState,
  driveSyncStatus,
  driveSyncMessage,
  pendingSyncCount,
  passphrase,
  primaryTranslation,
  onChangeFontSize,
  onSetFontSize,
  onToggleSerif,
  onSetPrimaryTranslation,
  onImportCustomBibleFiles,
  onDeleteCustomBible,
  onSetColorScheme,
  onUpdateAIConfig,
  onUpdateDriveClientId,
  onToggleAutoSync,
  onToggleRememberPassphrase,
  onUpdatePassphrase,
  onConnectGoogleDrive,
  onSyncGoogleDriveNow,
  onDisconnectGoogleDrive,
  onReloadUserData,
}) => {
  const [aiStatus, setAiStatus] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const [bibleStatus, setBibleStatus] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);
  const [customBibles, setCustomBibles] = useState<CustomTranslationRecord[]>([]);
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://barnettjr.github.io';

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 2000);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  const reloadCustomBibles = () => userDb.customTranslations.toArray().then(setCustomBibles);
  useEffect(() => {
    reloadCustomBibles();
    const onSynced = () => {
      reloadCustomBibles();
    };
    window.addEventListener('ihs-userdb-synced', onSynced);
    return () => window.removeEventListener('ihs-userdb-synced', onSynced);
  }, [primaryTranslation]);

  const BUILTIN_BIBLES = [
    { code: 'KJV', name: 'King James Version (1769)', license: 'Public Domain' },
    { code: 'BSB', name: 'Berean Standard Bible', license: 'Public Domain (CC0)' },
    { code: 'WEB', name: 'World English Bible', license: 'Public Domain' },
    { code: 'ASV', name: 'American Standard Version (1901)', license: 'Public Domain' },
    { code: 'LSV', name: 'Literal Standard Version (2020)', license: 'CC BY-SA 4.0 · Covenant Press' },
  ];

  const countVersesInBible = (data: unknown): number => {
    if (!data || typeof data !== 'object') return 0;
    let total = 0;
    for (const chs of Object.values(data as Record<string, unknown>)) {
      if (Array.isArray(chs)) {
        for (const vs of chs) {
          if (Array.isArray(vs)) total += vs.length;
        }
      }
    }
    return total;
  };

  const handleFullLocalExport = async () => {
    const snap = await exportUserSnapshot();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ihs-nexus-360-full-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupStatus(
      `Exported full local backup: ${snap.notes.length} notes, ${snap.highlights.length} highlights, ${snap.bookmarks.length} bookmarks, ${snap.customTopics.length} custom topics, ${snap.libraryDocuments.length} library docs, ${(snap.customTranslations || []).length} custom Bibles, and all settings.`
    );
  };

  const handleEncryptedExport = async () => {
    if (passphrase.length < 6) {
      setBackupStatus('Enter an encryption passphrase (6+ chars) in the Google Drive section first.');
      return;
    }
    const snap = await exportUserSnapshot();
    const env = await encryptPayload(snap, passphrase);
    const blob = new Blob([JSON.stringify(env, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ihs-nexus-360-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupStatus(
      `Exported AES-256-GCM encrypted backup (${snap.notes.length} notes, ${snap.libraryDocuments.length} docs, ${(snap.customTranslations || []).length} custom Bibles).`
    );
  };

  const handleAnyBackupImport = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as EncryptedEnvelope | UserBackupPayload;
      let payload: UserBackupPayload;
      if ('format' in parsed && parsed.format === 'scriptura-e2ee-v1') {
        if (passphrase.length < 6) {
          setBackupStatus('This is an encrypted backup — enter your decryption passphrase first.');
          return;
        }
        payload = await decryptPayload(parsed, passphrase);
      } else {
        payload = parsed as UserBackupPayload;
      }
      const res = await mergeUserSnapshot(payload);
      onReloadUserData();
      reloadCustomBibles();
      setBackupStatus(
        `Restored & merged ${res.mergedNotes} note(s), ${res.mergedTopics} custom topic(s), ${res.mergedDocs} library doc(s), and ${res.mergedTranslations} custom Bible(s).`
      );
    } catch (err) {
      setBackupStatus(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-3.5 sm:px-6 md:px-8 pt-3.5 sm:pt-6 md:pt-8 safe-bottom-scroll bg-[var(--bg-paper)] min-w-0">
      <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6 min-w-0">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-bold break-words">Settings, Bible Versions, Backup &amp; Local AI</h1>
          <p className="text-xs text-[var(--ink-secondary)]">
            IHS Nexus 360 · 100% Local-First Web App · Zero Cloud AI · Local Full Backup &amp; Per-User Encrypted Google Drive Sync
          </p>
        </div>

        {/* GLOBAL TEXT SIZE & TYPOGRAPHY */}
        <section className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-base flex items-center gap-2">
                <Type className="w-5 h-5 text-[var(--bronze-btn)]" /> Global Text Size &amp; Typography
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                Adjusts text size across the entire app: Bible Reader, Insight Panels, Commentaries, Lexicon, Study Assistant, Notes, Devotionals, Sermons, Topics, People &amp; Places.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-mono font-bold shrink-0">
              {fontSize}px ({Math.round((fontSize / 16) * 100)}%)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onChangeFontSize(-1)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-bold cursor-pointer"
            >
              A- Smaller
            </button>
            <input
              type="range"
              min={12}
              max={24}
              step={0.5}
              value={fontSize}
              onChange={(e) => onSetFontSize(Number(e.target.value))}
              className="flex-1 min-w-[120px] max-w-xs accent-[var(--bronze-btn)]"
            />
            <button
              type="button"
              onClick={() => onChangeFontSize(1)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-bold cursor-pointer"
            >
              A+ Larger
            </button>
            <button
              type="button"
              onClick={() => onSetFontSize(16.5)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onToggleSerif}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer"
            >
              Bible Font: {useSerif ? 'Serif' : 'Sans'}
            </button>
          </div>
        </section>

        {/* 0. BIBLE VERSIONS & TRANSLATION MANAGER */}
        <section className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="font-bold text-base flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[var(--bronze-btn)] shrink-0" /> Bible Versions &amp; Custom Translations
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5 break-words">
                Includes 5 open-licensed offline Bibles (KJV, BSB, WEB, ASV, LSV). Select one or multiple personal Bible JSON files (e.g. ESV, NIV, NKJV, NLT, CSB, AMP) at once to store them permanently in your private IndexedDB and sync via encrypted Google Drive or Local Backup without publishing copyrighted texts online.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href="https://github.com/thiagobodruk/bible/tree/master/json"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--bronze-btn)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold no-underline hover:opacity-90"
              >
                <Download className="w-3.5 h-3.5" /> Get Bible JSONs (GitHub) <ExternalLink className="w-3 h-3" />
              </a>
              <label className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Upload Bible JSON(s)
                <input
                  type="file"
                  multiple
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      setBibleStatus(`Importing ${e.target.files.length} Bible file(s)...`);
                      const codes = await onImportCustomBibleFiles(e.target.files);
                      await reloadCustomBibles();
                      setBibleStatus(
                        codes.length > 0
                          ? `Imported ${codes.length} translation(s) into private local IndexedDB: ${codes.join(', ')}.`
                          : 'No valid Bible JSON files were imported.'
                      );
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {BUILTIN_BIBLES.map((b) => {
              const isActive = primaryTranslation === b.code;
              return (
                <div
                  key={b.code}
                  className={`p-3.5 rounded-xl border flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 min-w-0 ${
                    isActive ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]' : 'bg-[var(--bg-paper)] border-[var(--border-warm)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold flex flex-wrap items-center gap-2">
                      <span className="font-mono px-1.5 py-0.5 rounded bg-[var(--bg-insight)] text-[var(--bronze-btn)] shrink-0">{b.code}</span>
                      <span className="truncate">{b.name}</span>
                    </div>
                    <div className="text-xs text-[var(--ink-secondary)] mt-0.5">{b.license} · Built-in Offline</div>
                  </div>
                  {isActive ? (
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[var(--bronze-btn)] text-white shrink-0">Active</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSetPrimaryTranslation(b.code)}
                      className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] cursor-pointer hover:border-[var(--bronze-btn)] shrink-0"
                    >
                      Use
                    </button>
                  )}
                </div>
              );
            })}

            {customBibles.map((cb) => {
              const isActive = primaryTranslation === cb.code;
              const vCount = countVersesInBible(cb.data);
              return (
                <div
                  key={cb.code}
                  className={`p-3.5 rounded-xl border flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 min-w-0 ${
                    isActive ? 'bg-[var(--bg-selected)] border-[var(--border-selected)]' : 'bg-[var(--bg-paper)] border-[var(--border-warm)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold flex flex-wrap items-center gap-2">
                      <span className="font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                        {cb.code}
                      </span>
                      <span className="truncate">{cb.name}</span>
                    </div>
                    <div className="text-xs text-[var(--ink-secondary)] mt-0.5">
                      Custom Imported · {vCount.toLocaleString()} verses
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isActive ? (
                      <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[var(--bronze-btn)] text-white">Active</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSetPrimaryTranslation(cb.code)}
                        className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] cursor-pointer"
                      >
                        Use
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteCustomBible(cb.code);
                        await reloadCustomBibles();
                        setBibleStatus(`Removed custom Bible version '${cb.code}'.`);
                      }}
                      title={`Remove ${cb.code}`}
                      className="p-1.5 rounded-lg text-red-600 hover:bg-red-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {bibleStatus && <p className="text-xs text-[var(--bronze-btn)] break-words">{bibleStatus}</p>}
        </section>

        {/* 1. FULL LOCAL BACKUP & IMPORT EVERYTHING */}
        <section className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 overflow-hidden">
          <div>
            <h2 className="font-bold text-base flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-[var(--bronze-btn)] shrink-0" /> Full Local Backup &amp; Restore (Everything)
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
              Export or restore a complete snapshot of <strong>everything</strong> in your personal library: all Personal Notes, Highlights, Bookmarks, Custom Topics, Custom Connections, Custom Timeline Events, Research Library Docs, Devotional Progress, Custom Bible Versions, and App Preferences.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleFullLocalExport}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Download Full Backup (JSON)
            </button>
            <button
              type="button"
              onClick={handleEncryptedExport}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-semibold cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" /> Download Encrypted Backup
            </button>
            <label className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[var(--bronze-btn)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Import / Restore Backup File
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleAnyBackupImport(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          {backupStatus && <p className="text-xs text-[var(--bronze-btn)] break-words">{backupStatus}</p>}
        </section>

        {/* 2. PER-USER PERSONAL GOOGLE DRIVE ENCRYPTED SYNC */}
        <section className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="font-bold text-base flex items-center gap-2">
                <Cloud className="w-5 h-5 text-[var(--bronze-btn)] shrink-0" /> Personal Google Drive Sync (Unique Per User)
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5 break-words">
                Each user signs into their own Google account. Notes, highlights, bookmarks, custom topics, and timeline events are encrypted locally with <strong>AES-256-GCM</strong> before upload to your private Google Drive <code>appDataFolder</code>. Never used for AI inference.
              </p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold shrink-0 max-w-full truncate ${
                driveState.connectedEmail
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[var(--bg-insight)] text-[var(--ink-secondary)]'
              }`}
            >
              {driveState.connectedEmail ? `Connected: ${driveState.connectedEmail}` : 'Not Connected'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                Google OAuth Web Client ID (Authorized for your GitHub Pages URL)
              </label>
              <input
                type="text"
                value={driveState.clientId}
                onChange={(e) => onUpdateDriveClientId(e.target.value)}
                placeholder="1234567890-xxxxx.apps.googleusercontent.com"
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-mono"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">
                <Lock className="w-3 h-3 inline mr-1" />
                Personal End-to-End Encryption Passphrase (Stored locally in device vault)
              </label>
              <div className="relative">
                <input
                  type={showPassphrase ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={passphrase}
                  onChange={(e) => onUpdatePassphrase(e.target.value)}
                  placeholder="Enter a strong recovery passphrase (6+ chars)..."
                  className="w-full pl-3 pr-9 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassphrase((v) => !v)}
                  aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {passphrase.length >= 6 && driveState.rememberPassphrase !== false && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  Saved in this device&apos;s encrypted vault — stays unlocked when you reopen the app.
                </p>
              )}
            </div>
          </div>

          {/* Active Auto-Sync & Device Passphrase Persistence Controls */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-paper)] border border-[var(--border-warm)] space-y-2.5">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={driveState.autoSync}
                onChange={(e) => onToggleAutoSync(e.target.checked)}
                className="mt-0.5 accent-[var(--bronze-btn)]"
              />
              <div>
                <div className="font-bold text-[var(--ink-primary)]">
                  Active Real-Time Auto-Sync (Recommended)
                </div>
                <div className="text-[11px] text-[var(--ink-secondary)]">
                  Automatically encrypts and syncs every note, highlight, bookmark, custom topic, timeline pin, library document, devotional checkmark, custom Bible, and deletion within ~2.5 seconds of changes—plus pulls updates from your other devices when you open or return to the app.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 text-xs cursor-pointer pt-2 border-t border-[var(--border-warm)]/70">
              <input
                type="checkbox"
                checked={driveState.rememberPassphrase !== false}
                onChange={(e) => onToggleRememberPassphrase(e.target.checked)}
                className="mt-0.5 accent-[var(--bronze-btn)]"
              />
              <div>
                <div className="font-bold text-[var(--ink-primary)]">
                  Remember encryption passphrase on this device
                </div>
                <div className="text-[11px] text-[var(--ink-secondary)]">
                  Wraps your passphrase with a non-extractable WebCrypto device key in an isolated local IndexedDB vault so active sync runs automatically across app restarts. Your passphrase is never included in cloud uploads or backup files.
                </div>
              </div>
            </label>
          </div>

          {/* Live Sync Runtime Status Banner */}
          {driveState.connectedEmail && (
            <div
              className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                driveSyncStatus === 'auth_needed'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                  : driveSyncStatus === 'error'
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-700 text-red-900 dark:text-red-200'
                    : 'bg-[var(--bg-insight)] border-[var(--border-warm)] text-[var(--ink-primary)]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {driveSyncStatus === 'syncing' ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--bronze-btn)] shrink-0" />
                ) : driveSyncStatus === 'auth_needed' || driveSyncStatus === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-bold">
                    {driveSyncStatus === 'syncing'
                      ? 'Syncing with Google Drive...'
                      : driveSyncStatus === 'auth_needed'
                        ? 'Google Session Refresh Needed'
                        : driveSyncStatus === 'offline'
                          ? 'Offline — Changes Safely Queued Locally'
                          : driveSyncStatus === 'pending'
                            ? `${pendingSyncCount} Change${pendingSyncCount === 1 ? '' : 's'} Queued for Auto-Sync`
                            : driveSyncStatus === 'error'
                              ? 'Sync Error'
                              : 'Active Sync Ready'}
                  </div>
                  {driveSyncMessage && <div className="text-[11px] opacity-90 break-words">{driveSyncMessage}</div>}
                </div>
              </div>
              {driveSyncStatus === 'auth_needed' && (
                <button
                  type="button"
                  onClick={onConnectGoogleDrive}
                  className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  Reconnect &amp; Sync Now
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {!driveState.connectedEmail ? (
              <button
                type="button"
                onClick={onConnectGoogleDrive}
                className="px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
              >
                Sign In to Personal Google Drive
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onSyncGoogleDriveNow}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Sync Now
                </button>
                <button
                  type="button"
                  onClick={onDisconnectGoogleDrive}
                  className="px-4 py-2 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
                >
                  Disconnect &amp; Clear Saved Passphrase
                </button>
              </>
            )}
          </div>

          {driveState.lastSyncedAt && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400">
              Last encrypted Drive sync: {new Date(driveState.lastSyncedAt).toLocaleString()}
              {pendingSyncCount > 0 ? ` · ${pendingSyncCount} local change(s) pending` : ''}
            </p>
          )}

          {/* Expandable Step-by-Step Google Drive Setup Instructions (Collapsed by default) */}
          <details className="group rounded-xl border border-[var(--border-warm)] bg-[var(--bg-paper)] overflow-hidden">
            <summary className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-bold text-[var(--ink-primary)] cursor-pointer select-none list-none hover:bg-[var(--bg-insight)]/70 transition-colors [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2 min-w-0">
                <HelpCircle className="w-4 h-4 text-[var(--bronze-btn)] shrink-0" />
                <span className="break-words">How to Connect Google Drive Sync (Step-by-Step Instructions)</span>
              </span>
              <ChevronDown className="w-4 h-4 text-[var(--ink-secondary)] shrink-0 transition-transform duration-200 group-open:rotate-180" />
            </summary>

            <div className="px-3.5 sm:px-4 pb-4 pt-3 border-t border-[var(--border-warm)] space-y-4 text-xs leading-relaxed text-[var(--ink-primary)]">
              {/* Part A: Everyday User / Family Member Quick Start */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                  Quick Start (If You Already Have a Google OAuth Client ID)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[var(--ink-secondary)]">
                  <li>
                    Paste the <strong className="text-[var(--ink-primary)]">Google OAuth Web Client ID</strong> into the left box above (ends with{' '}
                    <code className="px-1 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-warm)] text-[11px]">.apps.googleusercontent.com</code>).
                  </li>
                  <li>
                    Create your own <strong className="text-[var(--ink-primary)]">Personal End-to-End Encryption Passphrase</strong> (6+ characters) in the right box. Write it down safely—you will enter the exact same passphrase on your phone, tablet, or other computers.
                  </li>
                  <li>
                    Leave <strong className="text-[var(--ink-primary)]">Active Real-Time Auto-Sync</strong> and <strong className="text-[var(--ink-primary)]">Remember encryption passphrase</strong> checked so sync runs automatically after reopening the app.
                  </li>
                  <li>
                    Click <strong className="text-[var(--ink-primary)]">Sign In to Personal Google Drive</strong>, pick your own Google account, and approve access. IHS Nexus 360 can only access its own hidden app folder—never your other Drive files.
                  </li>
                </ol>
              </div>

              {/* Part B: First-Time Free Google Cloud OAuth Setup */}
              <div className="space-y-2 pt-3 border-t border-[var(--border-warm)]/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                    First-Time Setup: Create a Free Google OAuth Client ID (Once Per Site)
                  </div>
                  <a
                    href="https://console.cloud.google.com/apis/dashboard"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--bronze-btn)] hover:underline"
                  >
                    Open Google Cloud Console <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <ol className="list-decimal list-inside space-y-1.5 text-[var(--ink-secondary)]">
                  <li>
                    Sign in to <strong className="text-[var(--ink-primary)]">Google Cloud Console</strong> and create a free project (for example, <em>IHS Nexus 360 Sync</em> — no billing card required).
                  </li>
                  <li>
                    Open <strong className="text-[var(--ink-primary)]">APIs &amp; Services → Library</strong>, search for <strong className="text-[var(--ink-primary)]">Google Drive API</strong>, and click <strong className="text-[var(--ink-primary)]">Enable</strong>.
                  </li>
                  <li>
                    Open <strong className="text-[var(--ink-primary)]">Google Auth Platform → Branding / OAuth consent screen</strong>:
                    <ul className="list-disc list-inside ml-4 mt-1 space-y-0.5">
                      <li>Choose <strong className="text-[var(--ink-primary)]">External</strong> user type and enter an app name &amp; contact email.</li>
                      <li>
                        Under <strong className="text-[var(--ink-primary)]">Data Access (Scopes)</strong>, add these two minimal scopes:{' '}
                        <code className="px-1 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-warm)] text-[10px] break-all">
                          https://www.googleapis.com/auth/drive.appdata
                        </code>{' '}
                        and{' '}
                        <code className="px-1 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-warm)] text-[10px] break-all">
                          https://www.googleapis.com/auth/userinfo.email
                        </code>
                        .
                      </li>
                      <li>
                        Under <strong className="text-[var(--ink-primary)]">Audience → Test users</strong>, add each person&apos;s Gmail address who will sync with this site (up to 100 family/friends for free, no Google verification needed).
                      </li>
                    </ul>
                  </li>
                  <li>
                    Open <strong className="text-[var(--ink-primary)]">Clients → Create Client → Application type: Web application</strong>:
                    <div className="mt-1.5 ml-4 p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5">
                      <div className="text-[11px] font-semibold text-[var(--ink-primary)]">
                        Add this exact URL under <strong>Authorized JavaScript origins</strong> (domain only — no trailing slash or repo path):
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="px-2 py-1 rounded bg-[var(--bg-insight)] border border-[var(--border-warm)] font-mono text-[11px] text-[var(--bronze-btn)] break-all">
                          {currentOrigin}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyOrigin}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--border-warm)] bg-[var(--bg-paper)] hover:border-[var(--bronze-btn)] text-[11px] font-bold cursor-pointer"
                        >
                          {copiedOrigin ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> Copy Origin
                            </>
                          )}
                        </button>
                      </div>
                      <div className="text-[11px] text-[var(--ink-secondary)]">
                        Leave <em>Authorized redirect URIs</em> blank — Google Identity Services uses an inline sign-in popup.
                      </div>
                    </div>
                  </li>
                  <li>
                    Copy the generated <strong className="text-[var(--ink-primary)]">Client ID</strong>, paste it above, enter your personal encryption passphrase, and click <strong className="text-[var(--ink-primary)]">Sign In to Personal Google Drive</strong>.
                  </li>
                </ol>
              </div>

              {/* Part C: Multi-Device & Privacy Notes */}
              <div className="p-3 rounded-lg bg-[var(--bg-insight)] border border-[var(--border-warm)] space-y-1 text-[11px] text-[var(--ink-secondary)]">
                <div className="font-bold text-[var(--ink-primary)]">Syncing Multiple Devices &amp; Privacy Tips</div>
                <p>
                  • <strong className="text-[var(--ink-primary)]">iPhone, iPad &amp; Desktop:</strong> Enter the same Client ID, sign into the same Google account, and use the exact same Encryption Passphrase on every device.
                </p>
                <p>
                  • <strong className="text-[var(--ink-primary)]">100% Private Per Person:</strong> Family members can share the same Client ID while keeping completely separate, individually encrypted vaults in their own Google accounts.
                </p>
                <p>
                  • <strong className="text-[var(--ink-primary)]">Session Refresh:</strong> Google browser sign-in tokens expire periodically (~1 hour). If you see &ldquo;Google Session Refresh Needed,&rdquo; tap <strong>Reconnect</strong> once—your passphrase remains safely unlocked in your device vault.
                </p>
              </div>
            </div>
          </details>
        </section>

        {/* 2. LOCAL AI MODEL MANAGER (ZERO CLOUD AI) */}
        <section className="p-4 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-4 min-w-0 overflow-hidden">
          <div>
            <h2 className="font-bold text-base flex items-center gap-2">
              <Cpu className="w-5 h-5 text-[var(--bronze-btn)] shrink-0" /> Local AI Model Manager (100% Free &amp; Local — Zero Cloud AI)
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
              Choose <strong>Deterministic Local Engine</strong> (instant &amp; recommended on mobile phones), in-browser <strong>WebGPU</strong> (desktop/supported GPU), OR your local <strong>Ollama / LM Studio / llama.cpp</strong> loopback server. If a local LLM is unreachable, IHS Nexus 360 automatically falls back to Deterministic Local Synthesis within seconds—never cloud AI.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={aiConfig.enabled}
                onChange={(e) => onUpdateAIConfig({ ...aiConfig, enabled: e.target.checked })}
                className="accent-[var(--bronze-btn)]"
              />
              Enable Local AI
            </label>

            <select
              aria-label="Local AI Provider"
              value={aiConfig.provider}
              onChange={(e) => {
                const p = e.target.value as LocalAIProvider;
                const defaultEndpoints: Record<LocalAIProvider, string> = {
                  deterministic: '',
                  webgpu: '',
                  ollama: 'http://127.0.0.1:11434',
                  lmstudio: 'http://127.0.0.1:1234',
                  llamacpp: 'http://127.0.0.1:8080',
                };
                onUpdateAIConfig({ ...aiConfig, provider: p, endpoint: defaultEndpoints[p] });
              }}
              className="w-full sm:w-auto max-w-full px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-semibold"
            >
              <option value="deterministic">Deterministic Local Engine Only (Instant · Best for Mobile)</option>
              <option value="webgpu">In-Browser WebGPU Local Model (Zero Server)</option>
              <option value="ollama">Local Ollama (127.0.0.1:11434)</option>
              <option value="lmstudio">Local LM Studio (127.0.0.1:1234)</option>
              <option value="llamacpp">Local llama.cpp Server (127.0.0.1:8080)</option>
            </select>
          </div>

          {aiConfig.provider === 'webgpu' && (
            <div className="space-y-2">
              <label className="block text-xs font-bold text-[var(--ink-secondary)]">In-Browser WebGPU Model (Cached locally in Browser Storage)</label>
              <select
                value={aiConfig.webgpuModel}
                onChange={(e) => onUpdateAIConfig({ ...aiConfig, webgpuModel: e.target.value })}
                className="w-full md:w-96 max-w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-mono"
              >
                <option value="Qwen2.5-0.5B-Instruct-q4f16_1-MLC">Qwen 2.5 0.5B Instruct (Ultra-Light WebGPU)</option>
                <option value="Qwen2.5-1.5B-Instruct-q4f16_1-MLC">Qwen 2.5 1.5B Instruct (Light WebGPU)</option>
                <option value="gemma-2-2b-it-q4f16_1-MLC">Gemma 2 2B Instruct (4-bit WebGPU — Desktop)</option>
                <option value="Llama-3.2-3B-Instruct-q4f16_1-MLC">Llama 3.2 3B Instruct (4-bit WebGPU — Desktop)</option>
                <option value="Qwen2.5-3B-Instruct-q4f16_1-MLC">Qwen 2.5 3B Instruct (4-bit WebGPU — Desktop)</option>
              </select>
            </div>
          )}

          {(aiConfig.provider === 'ollama' || aiConfig.provider === 'lmstudio' || aiConfig.provider === 'llamacpp') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Loopback Endpoint</label>
                <input
                  type="text"
                  value={aiConfig.endpoint}
                  onChange={(e) => onUpdateAIConfig({ ...aiConfig, endpoint: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-mono"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-bold text-[var(--ink-secondary)] mb-1">Local Model Name</label>
                <input
                  type="text"
                  value={aiConfig.model}
                  onChange={(e) => onUpdateAIConfig({ ...aiConfig, model: e.target.value })}
                  placeholder="gemma3:4b or gemma-4-12b-it-mlx-4bit"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-mono"
                />
              </div>
              <p className="md:col-span-2 text-xs text-[var(--ink-secondary)]">
                Tip for GitHub Pages → Localhost: In Ollama set <code>OLLAMA_ORIGINS=&quot;*&quot;</code>; in LM Studio enable <strong>CORS</strong> in Local Server settings.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={async () => {
                setAiStatus('Checking local runtime...');
                const res = await testLocalLLMConnection(aiConfig);
                setAiStatus(res.message);
              }}
              className="px-4 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-bold cursor-pointer shrink-0"
            >
              Verify Local AI
            </button>
            {aiStatus && <span className="text-xs text-[var(--bronze-btn)] break-words">{aiStatus}</span>}
          </div>
        </section>

        {/* 3. APPEARANCE & PRIVACY */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0">
            <h2 className="font-bold text-sm">Appearance (Color Scheme)</h2>
            <p className="text-xs text-[var(--ink-secondary)]">
              Follows your OS preference by default, or pin Light / Dark mode explicitly.
            </p>
            <div className="flex flex-wrap gap-2">
              {(['system', 'light', 'dark'] as const).map((pref) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => onSetColorScheme(pref)}
                  className={`px-4 py-2 rounded-lg text-xs font-bold capitalize cursor-pointer border ${
                    colorScheme === pref
                      ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                      : 'bg-[var(--bg-paper)] border-[var(--border-warm)]'
                  }`}
                >
                  {pref}
                </button>
              ))}
            </div>
          </section>

          <section className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0">
            <h2 className="font-bold text-sm flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4 shrink-0" /> Strict Privacy &amp; Zero Cloud AI Guarantee
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              <code>PrivacyGuard</code> blocks OpenAI, Anthropic, Gemini API, and all hosted AI endpoints. All Bible text, STEPBible interlinear, Thompson Topics, and Personal Notes live locally in IndexedDB and work offline as an installable PWA.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};
