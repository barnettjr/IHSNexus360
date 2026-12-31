import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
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
  BiblicalEvent,
  BiblicalPerson,
  BiblicalPlace,
  BiblicalTopic,
  ColorSchemePreference,
  GoogleDriveSyncState,
  LibraryDocument,
  LocalAIConfig,
  LocalAIProvider,
  PersonalNote,
  SermonItem,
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
  loadTimelineEvents,
} from '../engines/dataLoader';
import { printStudyDocument } from '../engines/printHelper';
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
        <div className="flex items-center justify-between gap-2">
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
  onAddNoteForPerson,
  onAskLocalAI,
}) => {
  const [people, setPeople] = useState<BiblicalPerson[]>([]);
  const [search, setSearch] = useState('');
  const [matchedVerses, setMatchedVerses] = useState<Array<{ cid: string; text: string }>>([]);
  const [mobileShowDetail, setMobileShowDetail] = useState(mobileInitialDetail);

  useEffect(() => {
    if (mobileInitialDetail) setMobileShowDetail(true);
  }, [mobileInitialDetail, selectedPersonId]);

  useEffect(() => {
    loadPeople().then(setPeople);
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

              {(active.rels || []).length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase text-[var(--ink-secondary)]">
                    Biblical Relationships ({(active.rels || []).length})
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {(active.rels || []).map((r, i) => {
                      const target = people.find((p) => p.name.toLowerCase() === r.name.toLowerCase());
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => target && onSelectPerson(target.id)}
                          className="px-3 py-1.5 rounded-xl bg-[var(--bg-insight)] border border-[var(--border-warm)] text-xs cursor-pointer hover:border-[var(--bronze-btn)]"
                        >
                          <span className="font-bold text-[var(--ink-primary)]">{r.name}</span>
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
  onAddNoteForPlace,
  onAskLocalAI,
}) => {
  const [places, setPlaces] = useState<BiblicalPlace[]>([]);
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

// ============================================================================
// 4. INTERACTIVE KNOWLEDGE GRAPH (All 7 Categories: Scriptures, Topics, Notes, Library, People, Places & Lexicon!)
// ============================================================================
export const KnowledgeGraphView: React.FC<{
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
}> = ({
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
}) => {
  type GraphKind = 'verse' | 'topic' | 'note' | 'library' | 'person' | 'place' | 'lexicon';
  interface FocusedNode {
    kind: GraphKind;
    targetId: string;
    label: string;
    sub: string;
    color: string;
  }
  interface GraphItem {
    id: string;
    kind: GraphKind;
    targetId: string;
    label: string;
    sub: string;
    color: string;
  }

  const KIND_META: Record<GraphKind, { color: string; badge: string }> = {
    verse: { color: '#8E622B', badge: 'SCRIPTURE' },
    topic: { color: '#7C3AED', badge: 'TOPIC' },
    note: { color: '#B45309', badge: 'NOTE' },
    library: { color: '#0D9488', badge: 'LIBRARY' },
    person: { color: '#D97706', badge: 'PERSON' },
    place: { color: '#059669', badge: 'PLACE' },
    lexicon: { color: '#4F46E5', badge: 'LEXICON' },
  };

  const makeVerseFocus = (cid: string): FocusedNode => ({
    kind: 'verse',
    targetId: cid,
    label: formatCanonicalRef(cid),
    sub: 'Scripture Passage',
    color: KIND_META.verse.color,
  });

  const [focused, setFocused] = useState<FocusedNode>(() => makeVerseFocus(anchorVerseId));
  const [history, setHistory] = useState<FocusedNode[]>([]);
  const [mode, setMode] = useState<'Mind Map' | 'Radial' | 'Hierarchy'>('Mind Map');
  const [filterKind, setFilterKind] = useState<'ALL' | GraphKind>('ALL');
  const [search, setSearch] = useState('');
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, px: 0, py: 0 });
  const movedDuringDrag = useRef(false);
  const [allItems, setAllItems] = useState<GraphItem[]>([]);
  const [loadingNode, setLoadingNode] = useState(false);

  // Sync if the external active verse changes while user is on the anchor verse
  useEffect(() => {
    setFocused(makeVerseFocus(anchorVerseId));
    setHistory([]);
    setPan({ x: 0, y: 0 });
  }, [anchorVerseId]);

  // Clicking ANY outer node re-centers the graph on that node WITHOUT leaving Knowledge Graph!
  const focusInGraph = (item: GraphItem) => {
    if (movedDuringDrag.current) return;
    setHistory((prev) => [...prev.slice(-24), focused]);
    setFocused({
      kind: item.kind,
      targetId: item.targetId,
      label: item.label,
      sub: item.sub,
      color: KIND_META[item.kind].color,
    });
    setFilterKind('ALL');
    setSearch('');
    setPan({ x: 0, y: 0 });
  };

  // ONLY clicking the center focused circle opens that item in its workspace!
  const openFocusedInWorkspace = () => {
    if (movedDuringDrag.current) return;
    switch (focused.kind) {
      case 'verse':
        onNavigateVerse(focused.targetId);
        break;
      case 'topic':
        onOpenTopic(focused.targetId);
        break;
      case 'note':
        onOpenNote(focused.targetId);
        break;
      case 'library':
        onOpenLibraryDoc(focused.targetId);
        break;
      case 'person':
        onOpenPerson(focused.targetId);
        break;
      case 'place':
        onOpenPlace(focused.targetId);
        break;
      case 'lexicon':
        onOpenWordStudy(focused.targetId);
        break;
    }
  };

  // Dynamically load ALL real database connections for the currently focused entity (any of the 7 types!)
  useEffect(() => {
    let cancelled = false;
    setLoadingNode(true);

    (async () => {
      const items: GraphItem[] = [];
      const seen = new Set<string>();
      const push = (it: GraphItem) => {
        if (it.kind === focused.kind && it.targetId === focused.targetId) return;
        if (seen.has(it.id)) return;
        seen.add(it.id);
        items.push(it);
      };

      const [allPeople, allPlaces, bible, strongsData, occMap] = await Promise.all([
        loadPeople(),
        loadPlaces(),
        loadBibleTranslation(primaryTranslation),
        loadStrongsLexicon(),
        loadStrongsOccurrences(),
      ]);
      if (cancelled) return;

      const stopNames = new Set(['God', 'Lord', 'Man', 'Son', 'King', 'City', 'Land', 'East', 'West', 'North', 'South', 'One', 'All', 'Dan', 'Gad', 'Ram', 'Sin', 'Ai', 'Ar']);
      const topicById = new Map(topics.map((t) => [t.id, t]));
      const personByName = new Map(allPeople.map((p) => [p.name.toLowerCase(), p]));

      const addVerseNode = (cid: string, sub: string) =>
        push({ id: `v:${cid}`, kind: 'verse', targetId: cid, label: formatCanonicalRef(cid), sub, color: '#2563EB' });
      const addTopicNode = (t: BiblicalTopic, sub?: string) =>
        push({ id: `t:${t.id}`, kind: 'topic', targetId: t.id, label: `#${t.chainNumber} ${t.name}`, sub: sub || `${t.keyVerses.length} verses`, color: '#7C3AED' });
      const addNoteNode = (n: PersonalNote) =>
        push({ id: `n:${n.id}`, kind: 'note', targetId: n.id, label: n.title, sub: `Note · ${n.folder}`, color: '#B45309' });
      const addDocNode = (d: LibraryDocument) =>
        push({ id: `d:${d.id}`, kind: 'library', targetId: d.id, label: d.title, sub: `Library · ${d.fileType}`, color: '#0D9488' });
      const addPersonNode = (p: BiblicalPerson, sub?: string) =>
        push({ id: `p:${p.id}`, kind: 'person', targetId: p.id, label: p.name, sub: sub || `Person · ${(p.rels || []).length} rels`, color: '#D97706' });
      const addPlaceNode = (pl: BiblicalPlace, sub?: string) =>
        push({ id: `pl:${pl.id}`, kind: 'place', targetId: pl.id, label: pl.name, sub: sub || pl.type || 'Biblical Place', color: '#059669' });
      const addLexNode = (sn: string, orig?: string, gloss?: string) => {
        const w = strongsData.map.get(sn);
        push({
          id: `l:${sn}`,
          kind: 'lexicon',
          targetId: sn,
          label: `${orig || w?.originalScript || sn} (${sn})`,
          sub: gloss || w?.shortDefinition || w?.transliteration || sn,
          color: '#4F46E5',
        });
      };

      if (focused.kind === 'verse') {
        const cid = focused.targetId;
        const [bk, chStr] = cid.split('.');
        const chNum = Number(chStr) || 1;
        const chPref = `${bk}.${chNum}.`;
        const [connList, interlinear] = await Promise.all([
          getConnectionsForVerse(cid),
          loadStepBibleInterlinear(cid),
        ]);
        if (cancelled) return;

        for (const c of connList.slice(0, 10)) addVerseNode(c.otherRef, c.relationshipType.replace(/_/g, ' '));
        const exactT = topics.filter((t) => t.keyVerses.includes(cid));
        const chapT = topics.filter((t) => !exactT.some((e) => e.id === t.id) && t.keyVerses.some((v) => v.startsWith(chPref)));
        for (const t of [...exactT, ...chapT].slice(0, 8)) addTopicNode(t);
        for (const n of notes.filter((n) => n.linkedRefs.includes(cid) || n.linkedRefs.some((r) => r.startsWith(chPref))).slice(0, 6)) addNoteNode(n);
        for (const d of libraryDocs.filter((d) => d.linkedRefs.includes(cid) || d.linkedRefs.some((r) => r.startsWith(chPref))).slice(0, 6)) addDocNode(d);

        const chapText = (bible[bk]?.[chNum - 1] || []).join(' ');
        const verseText = getVerseTextSync(primaryTranslation, cid);
        let pCnt = 0;
        for (const p of allPeople) {
          const base = p.name.split('(')[0].trim();
          if (base.length < 3 || stopNames.has(base)) continue;
          const rx = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
          if (rx.test(verseText) || rx.test(chapText)) {
            addPersonNode(p);
            if (++pCnt >= 6) break;
          }
        }
        let plCnt = 0;
        for (const pl of allPlaces) {
          const base = pl.name.split('(')[0].trim();
          if (base.length < 4 || stopNames.has(base)) continue;
          const rx = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
          if (rx.test(verseText) || rx.test(chapText)) {
            addPlaceNode(pl);
            if (++plCnt >= 6) break;
          }
        }
        let lexCnt = 0;
        for (const tok of interlinear) {
          if (tok.strongsNumber) {
            addLexNode(tok.strongsNumber, tok.originalWord, tok.englishGloss || tok.transliteration);
            if (++lexCnt >= 7) break;
          }
        }
      } else if (focused.kind === 'topic') {
        const tp = topicById.get(focused.targetId);
        if (tp) {
          for (const cid of tp.keyVerses.slice(0, 12)) addVerseNode(cid, `Chain #${tp.chainNumber}`);
          for (const relId of tp.relatedTopics.slice(0, 10)) {
            const rel = topicById.get(relId);
            if (rel) addTopicNode(rel, 'Related Chain');
          }
          const vSet = new Set(tp.keyVerses);
          for (const n of notes.filter((n) => n.linkedTopicIds.includes(tp.id) || n.linkedRefs.some((r) => vSet.has(r))).slice(0, 6)) addNoteNode(n);
          for (const d of libraryDocs.filter((d) => d.linkedTopicIds.includes(tp.id) || d.linkedRefs.some((r) => vSet.has(r))).slice(0, 6)) addDocNode(d);
          const combinedText = tp.keyVerses.slice(0, 12).map((c) => getVerseTextSync(primaryTranslation, c)).join(' ');
          let pCnt = 0;
          for (const p of allPeople) {
            const base = p.name.split('(')[0].trim();
            if (base.length < 4 || stopNames.has(base)) continue;
            if (new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(combinedText)) {
              addPersonNode(p);
              if (++pCnt >= 5) break;
            }
          }
        }
      } else if (focused.kind === 'person') {
        const person = allPeople.find((p) => p.id === focused.targetId);
        if (person) {
          for (const rel of (person.rels || []).slice(0, 12)) {
            const target = personByName.get(rel.name.toLowerCase());
            if (target) addPersonNode(target, rel.rel);
          }
          const matchedV = await findVersesMentioningName(primaryTranslation, person.name, 10);
          if (cancelled) return;
          for (const v of matchedV) addVerseNode(v.cid, `Mentions ${person.name}`);
          const vSet = new Set(matchedV.map((v) => v.cid));
          for (const t of topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopicNode(t);
          const nameLow = person.name.toLowerCase();
          for (const n of notes.filter((n) => (n.linkedEntityIds || []).includes(person.id) || n.title.toLowerCase().includes(nameLow) || n.content.toLowerCase().includes(nameLow)).slice(0, 6)) addNoteNode(n);
          const bioAndVerses = `${person.bio || ''} ${matchedV.map((v) => v.text).join(' ')}`;
          let plCnt = 0;
          for (const pl of allPlaces) {
            const base = pl.name.split('(')[0].trim();
            if (base.length < 4 || stopNames.has(base)) continue;
            if (new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(bioAndVerses)) {
              addPlaceNode(pl);
              if (++plCnt >= 6) break;
            }
          }
        }
      } else if (focused.kind === 'place') {
        const place = allPlaces.find((pl) => pl.id === focused.targetId);
        if (place) {
          const matchedV = await findVersesMentioningName(primaryTranslation, place.name, 10);
          if (cancelled) return;
          for (const v of matchedV) addVerseNode(v.cid, `Mentions ${place.name}`);
          const vSet = new Set(matchedV.map((v) => v.cid));
          for (const t of topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopicNode(t);
          const nameLow = place.name.toLowerCase();
          for (const n of notes.filter((n) => (n.linkedEntityIds || []).includes(place.id) || n.title.toLowerCase().includes(nameLow) || n.content.toLowerCase().includes(nameLow)).slice(0, 6)) addNoteNode(n);
          // Nearby mapped biblical places
          if (place.lat != null && place.lon != null) {
            const nearby = allPlaces
              .filter((o) => o.id !== place.id && o.lat != null && o.lon != null)
              .map((o) => ({ o, d: Math.hypot((o.lat! - place.lat!), (o.lon! - place.lon!)) }))
              .sort((a, b) => a.d - b.d)
              .slice(0, 6);
            for (const { o, d } of nearby) addPlaceNode(o, `~${Math.round(d * 111)} km away`);
          }
          const descAndVerses = `${place.desc || ''} ${matchedV.map((v) => v.text).join(' ')}`;
          let pCnt = 0;
          for (const p of allPeople) {
            const base = p.name.split('(')[0].trim();
            if (base.length < 4 || stopNames.has(base)) continue;
            if (new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(descAndVerses)) {
              addPersonNode(p);
              if (++pCnt >= 6) break;
            }
          }
        }
      } else if (focused.kind === 'note') {
        const note = notes.find((n) => n.id === focused.targetId);
        if (note) {
          for (const cid of note.linkedRefs.slice(0, 12)) addVerseNode(cid, 'Cited in Note');
          for (const tid of note.linkedTopicIds.slice(0, 8)) {
            const tp = topicById.get(tid);
            if (tp) addTopicNode(tp);
          }
          const refSet = new Set(note.linkedRefs);
          const tpSet = new Set(note.linkedTopicIds);
          for (const other of notes) {
            if (other.id === note.id) continue;
            if (other.linkedRefs.some((r) => refSet.has(r)) || other.linkedTopicIds.some((t) => tpSet.has(t))) {
              addNoteNode(other);
              if (items.filter((x) => x.kind === 'note').length >= 6) break;
            }
          }
          for (const d of libraryDocs.filter((d) => d.linkedRefs.some((r) => refSet.has(r))).slice(0, 5)) addDocNode(d);
          for (const sp of findStrongsRefSpans(note.content).slice(0, 8)) addLexNode(sp.strongsNumber);
          for (const eid of note.linkedEntityIds || []) {
            const p = allPeople.find((x) => x.id === eid);
            if (p) addPersonNode(p);
            const pl = allPlaces.find((x) => x.id === eid);
            if (pl) addPlaceNode(pl);
            if (/^[HG]\d+$/i.test(eid)) addLexNode(eid.toUpperCase());
          }
        }
      } else if (focused.kind === 'library') {
        const doc = libraryDocs.find((d) => d.id === focused.targetId);
        if (doc) {
          for (const cid of doc.linkedRefs.slice(0, 12)) addVerseNode(cid, 'Cited in Document');
          for (const tid of doc.linkedTopicIds.slice(0, 8)) {
            const tp = topicById.get(tid);
            if (tp) addTopicNode(tp);
          }
          const refSet = new Set(doc.linkedRefs);
          for (const n of notes.filter((n) => n.linkedRefs.some((r) => refSet.has(r))).slice(0, 6)) addNoteNode(n);
          for (const sp of findStrongsRefSpans(doc.extractedText.slice(0, 15000)).slice(0, 6)) addLexNode(sp.strongsNumber);
        }
      } else if (focused.kind === 'lexicon') {
        const sn = focused.targetId;
        const w = strongsData.map.get(sn);
        const occRows = occMap[sn] || [];
        for (const [cid, cnt] of occRows.slice(0, 12)) {
          addVerseNode(cid, cnt > 1 ? `${cnt}× in verse` : `Uses ${sn}`);
        }
        const vSet = new Set(occRows.slice(0, 60).map(([c]) => c));
        for (const t of topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopicNode(t);
        for (const n of notes.filter((n) => (n.linkedEntityIds || []).includes(sn) || n.content.includes(sn) || n.title.includes(sn)).slice(0, 6)) addNoteNode(n);
        if (w?.rootWord) {
          for (const sp of findStrongsRefSpans(w.rootWord).slice(0, 6)) addLexNode(sp.strongsNumber);
        }
      }

      if (!cancelled) {
        setAllItems(items);
        setLoadingNode(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [focused, primaryTranslation, topics, notes, libraryDocs]);

  const visibleItems = useMemo(() => {
    const compiled = compileSearchQuery(search);
    const pool = allItems.filter((it) => filterKind === 'ALL' || it.kind === filterKind);
    if (!compiled.folded) return pool;
    const scored: Array<{ score: number; it: GraphItem }> = [];
    for (const it of pool) {
      const sc = Math.max(
        scoreTextField(it.label, compiled),
        scoreTextField(it.sub, compiled, { exact: 600, startWord: 520, prefix: 460, word: 400, wordPrefix: 320, allTokens: 300, substring: 180 })
      );
      if (sc > 0) scored.push({ score: sc, it });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.it);
  }, [allItems, filterKind, search]);

  const W = 1360;
  const H = Math.max(760, Math.ceil(visibleItems.length / 2) * 74 + 140);
  const cx = W / 2;
  const cy = H / 2;
  const centerY = mode === 'Hierarchy' ? 115 : cy;

  const placedNodes = useMemo(() => {
    const out: Array<GraphItem & { x: number; y: number }> = [];
    if (mode === 'Mind Map') {
      const leftKinds = new Set<GraphKind>(['verse', 'note', 'person', 'lexicon']);
      const left = visibleItems.filter((i) => leftKinds.has(i.kind));
      const right = visibleItems.filter((i) => !leftKinds.has(i.kind));
      left.forEach((item, i) => {
        const y = left.length === 1 ? cy : 75 + (i * (H - 150)) / Math.max(1, left.length - 1);
        out.push({ ...item, x: 220, y });
      });
      right.forEach((item, i) => {
        const y = right.length === 1 ? cy : 75 + (i * (H - 150)) / Math.max(1, right.length - 1);
        out.push({ ...item, x: W - 220, y });
      });
    } else if (mode === 'Radial') {
      const rX = Math.min(500, W * 0.36);
      const rY = Math.min(310, H * 0.38);
      visibleItems.forEach((item, i) => {
        const angle = (i / Math.max(1, visibleItems.length)) * Math.PI * 2 - Math.PI / 2;
        out.push({ ...item, x: cx + Math.cos(angle) * rX, y: cy + Math.sin(angle) * rY });
      });
    } else {
      const cols = Math.min(6, Math.max(1, visibleItems.length));
      visibleItems.forEach((item, i) => {
        const row = Math.floor(i / cols);
        const col = i % cols;
        const rowCount = Math.min(cols, visibleItems.length - row * cols);
        const x = 150 + (col * (W - 300)) / Math.max(1, rowCount - 1);
        out.push({ ...item, x: rowCount === 1 ? cx : x, y: 275 + row * 95 });
      });
    }
    return out;
  }, [mode, visibleItems, cx, cy, H]);

  const countByKind = (k: GraphKind) => allItems.filter((it) => it.kind === k).length;
  const filterButtons: Array<{ id: 'ALL' | GraphKind; label: string; count: number; dot: string }> = [
    { id: 'ALL', label: 'All Connections', count: allItems.length, dot: '#8E622B' },
    { id: 'verse', label: 'Scriptures', count: countByKind('verse'), dot: '#2563EB' },
    { id: 'topic', label: 'Topics & Chains', count: countByKind('topic'), dot: '#7C3AED' },
    { id: 'note', label: 'Personal Notes', count: countByKind('note'), dot: '#B45309' },
    { id: 'library', label: 'Library Docs', count: countByKind('library'), dot: '#0D9488' },
    { id: 'person', label: 'People', count: countByKind('person'), dot: '#D97706' },
    { id: 'place', label: 'Places', count: countByKind('place'), dot: '#059669' },
    { id: 'lexicon', label: 'Lexicon', count: countByKind('lexicon'), dot: '#4F46E5' },
  ];

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      {/* Top Toolbar with History Breadcrumbs + Always-Visible Zoom In/Out/Fit Controls */}
      <div className="px-3.5 sm:px-5 py-3 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] flex flex-wrap items-center justify-between gap-2.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const prev = history[history.length - 1];
                setHistory((h) => h.slice(0, -1));
                setFocused(prev);
                setPan({ x: 0, y: 0 });
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--bronze-btn)] bg-[var(--bg-card)] text-[var(--bronze-btn)] text-xs font-bold cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}
          <div className="min-w-0">
            <h1 className="font-serif-editorial text-lg sm:text-xl font-bold truncate">
              Knowledge Graph · {focused.label}
            </h1>
            <p className="text-xs text-[var(--ink-secondary)] truncate">
              {loadingNode
                ? 'Loading connections...'
                : `${allItems.length} connections · Tap any node to focus inside graph · Tap center circle to open`}
            </p>
          </div>
          {(focused.kind !== 'verse' || focused.targetId !== anchorVerseId) && (
            <button
              type="button"
              onClick={() => {
                setFocused(makeVerseFocus(anchorVerseId));
                setHistory([]);
                setPan({ x: 0, y: 0 });
              }}
              className="px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--bronze-btn)] hover:border-[var(--bronze-btn)] cursor-pointer shrink-0"
            >
              Reset to {formatCanonicalRef(anchorVerseId)}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <input
            type="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter graph..."
            className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs flex-1 sm:flex-none sm:w-40 min-w-[110px]"
          />

          <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold overflow-hidden shrink-0">
            {(['Mind Map', 'Radial', 'Hierarchy'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className={`px-2.5 sm:px-3 py-1.5 cursor-pointer ${mode === m ? 'bg-[var(--bronze-btn)] text-white' : ''}`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs shrink-0">
            <button type="button" onClick={() => setZoom((z) => Math.max(0.35, +(z - 0.2).toFixed(2)))} className="p-1 cursor-pointer" title="Zoom Out">
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={0.35}
              max={3.0}
              step={0.05}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-16 sm:w-24 accent-[var(--bronze-btn)]"
            />
            <span className="font-mono font-bold w-9 text-center">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom((z) => Math.min(3.0, +(z + 0.2).toFixed(2)))} className="p-1 cursor-pointer" title="Zoom In">
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="pl-2 border-l border-[var(--border-warm)] font-bold text-[var(--bronze-btn)] cursor-pointer"
            >
              Fit
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: Horizontal Filter Pills on Mobile / Left Sidebar on Desktop + Touch/Mouse Pan Canvas */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0 min-w-0 overflow-hidden">
        <aside className="w-full md:w-[215px] shrink-0 border-b md:border-b-0 md:border-r border-[var(--border-warm)] bg-[var(--bg-inspector)] p-2 md:p-3 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto">
          <div className="hidden md:block text-xs font-bold uppercase text-[var(--ink-secondary)] px-2 pb-1">Filter By Category</div>
          {filterButtons.map((fb) => {
            const active = filterKind === fb.id;
            return (
              <button
                key={fb.id}
                type="button"
                onClick={() => setFilterKind(fb.id)}
                className={`w-auto md:w-full shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 md:py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  active ? 'bg-[var(--bg-selected)] text-[var(--ink-primary)] border border-[var(--border-selected)]' : 'bg-[var(--bg-card)] md:bg-transparent border border-[var(--border-warm)] md:border-transparent hover:bg-[var(--bg-card)] text-[var(--ink-secondary)]'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: fb.dot }} />
                  {fb.label}
                </span>
                <span className="font-mono text-xs font-bold">{fb.count}</span>
              </button>
            );
          })}
        </aside>

        <div
          className="flex-1 min-w-0 overflow-hidden relative select-none touch-none cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            setDragging(true);
            movedDuringDrag.current = false;
            dragStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
          }}
          onMouseMove={(e) => {
            if (!dragging) return;
            const dx = e.clientX - dragStart.current.x;
            const dy = e.clientY - dragStart.current.y;
            if (Math.hypot(dx, dy) > 5) movedDuringDrag.current = true;
            setPan({ x: dragStart.current.px + dx, y: dragStart.current.py + dy });
          }}
          onMouseUp={() => setDragging(false)}
          onMouseLeave={() => setDragging(false)}
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              setDragging(true);
              movedDuringDrag.current = false;
              dragStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, px: pan.x, py: pan.y };
            }
          }}
          onTouchMove={(e) => {
            if (!dragging || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - dragStart.current.x;
            const dy = e.touches[0].clientY - dragStart.current.y;
            if (Math.hypot(dx, dy) > 6) movedDuringDrag.current = true;
            setPan({ x: dragStart.current.px + dx, y: dragStart.current.py + dy });
          }}
          onTouchEnd={() => setDragging(false)}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              setZoom((z) => Math.min(3.0, Math.max(0.35, +(z - e.deltaY * 0.002).toFixed(2))));
            }
          }}
        >
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: 'center center' }}
          >
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full">
              {placedNodes.map((n) => (
                <path
                  key={`e-${n.id}`}
                  d={
                    mode === 'Hierarchy'
                      ? `M ${cx} ${centerY} C ${cx} ${(centerY + n.y) / 2}, ${n.x} ${(centerY + n.y) / 2}, ${n.x} ${n.y}`
                      : `M ${cx} ${centerY} C ${(cx + n.x) / 2} ${centerY}, ${(cx + n.x) / 2} ${n.y}, ${n.x} ${n.y}`
                  }
                  fill="none"
                  stroke={n.color}
                  strokeOpacity={0.5}
                  strokeWidth={2.2}
                />
              ))}

              {/* Center Focused Medallion — ONLY clicking this circle opens the item outside the graph */}
              <g className="cursor-pointer" onClick={openFocusedInWorkspace}>
                <title>{`Click circle to open ${focused.label}`}</title>
                <circle cx={cx} cy={centerY} r={72} fill={focused.color} stroke="#E7C67A" strokeWidth={3.5} />
                <text x={cx} y={centerY - 22} textAnchor="middle" fill="#FDE68A" fontSize="9.5" fontWeight="700" letterSpacing="1">
                  {KIND_META[focused.kind].badge}
                </text>
                <text x={cx} y={centerY + 2} textAnchor="middle" fill="#FFFFFF" fontSize="13.5" fontWeight="700">
                  {focused.label.length > 18 ? `${focused.label.slice(0, 17)}…` : focused.label}
                </text>
                <text x={cx} y={centerY + 24} textAnchor="middle" fill="#FEF3C7" fontSize="9.5" fontWeight="600">
                  Click circle to open ↗
                </text>
              </g>

              {/* Connected Multi-Entity Nodes — clicking re-centers graph on this item without leaving */}
              {placedNodes.map((n) => (
                <g key={n.id} className="cursor-pointer" onClick={() => focusInGraph(n)}>
                  <title>{`Click to explore connections for ${n.label} inside Knowledge Graph`}</title>
                  <rect
                    x={n.x - 106}
                    y={n.y - 24}
                    width={212}
                    height={48}
                    rx={12}
                    fill="var(--bg-card)"
                    stroke={n.color}
                    strokeWidth={1.6}
                  />
                  <text x={n.x} y={n.y - 3} textAnchor="middle" fill="var(--ink-primary)" fontSize="11.5" fontWeight="700">
                    {n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label}
                  </text>
                  <text x={n.x} y={n.y + 13} textAnchor="middle" fill={n.color} fontSize="10" fontWeight="600">
                    {n.sub.length > 28 ? `${n.sub.slice(0, 27)}…` : n.sub}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. INTERACTIVE ZOOMABLE TIMELINE (Preserves Zoom When Clicking Any Event!)
// ============================================================================
export const TimelineView: React.FC<{
  selectedEventId: string;
  onSelectEvent: (id: string) => void;
  onNavigateVerse: (cid: string) => void;
  onCreateEvent: (ev: Omit<BiblicalEvent, 'id' | 'isUserCreated'>) => Promise<void>;
  onAskLocalAI: (prompt: string) => void;
}> = ({ selectedEventId, onSelectEvent, onNavigateVerse, onCreateEvent, onAskLocalAI }) => {
  const [events, setEvents] = useState<BiblicalEvent[]>([]);
  const [zoom, setZoom] = useState(1.8);
  const [category, setCategory] = useState('ALL');
  const [search, setSearch] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [newTitle, setNewTitle] = useState('');
  const [newYear, setNewYear] = useState(-586);
  const [newCat, setNewCat] = useState('Personal');
  const [newDesc, setNewDesc] = useState('');

  const reload = () => loadTimelineEvents().then(setEvents);
  useEffect(() => {
    reload();
  }, []);

  const categories = ['ALL', 'Creation', 'Patriarchs', 'Exodus', 'Judges', 'Kingdom', 'Prophecy', 'Exile', 'Intertestamental', 'Gospels', 'Early Church', 'Personal'];

  const categoryColor = (cat: string): string => {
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
      case 'Personal': return '#29945C';
      default: return '#8E622B';
    }
  };

  const eraBands: Array<{ label: string; startY: number; endY: number; color: string }> = [
    { label: 'Primeval', startY: -4100, endY: -2150, color: '#388570' },
    { label: 'Patriarchs', startY: -2150, endY: -1500, color: '#B87A29' },
    { label: 'Exodus & Judges', startY: -1500, endY: -1050, color: '#C75C33' },
    { label: 'Kingdom & Prophets', startY: -1050, endY: -600, color: '#8F52AD' },
    { label: 'Exile & Return', startY: -600, endY: -400, color: '#9E5747' },
    { label: 'Intertestamental', startY: -400, endY: -10, color: '#736E61' },
    { label: 'Gospels & Early Church', startY: -10, endY: 150, color: '#2E80AD' },
  ];

  const tickStep = zoom >= 7 ? 25 : zoom >= 4 ? 50 : zoom >= 2.2 ? 100 : zoom >= 1.2 ? 250 : 500;
  const tickYears = useMemo(() => {
    const arr: number[] = [];
    for (let y = -4000; y <= 100; y += tickStep) arr.push(y);
    return arr;
  }, [tickStep]);

  const { filtered, relevanceOrdered } = useMemo(() => {
    const compiled = compileSearchQuery(search);
    const catFiltered = events.filter((ev) => category === 'ALL' || ev.category.toLowerCase() === category.toLowerCase());
    if (!compiled.folded) {
      return { filtered: catFiltered, relevanceOrdered: catFiltered };
    }
    const scored: Array<{ score: number; ev: BiblicalEvent }> = [];
    for (const ev of catFiltered) {
      const titleSc = scoreTextField(ev.title, compiled);
      const dateSc = scoreTextField(ev.dateDisplay, compiled, {
        exact: 920,
        startWord: 820,
        prefix: 740,
        word: 660,
        wordPrefix: 500,
        allTokens: 460,
        substring: 260,
      });
      const descSc =
        Math.max(titleSc, dateSc) < 660
          ? scoreTextField(ev.description, compiled, {
              exact: 480,
              startWord: 420,
              prefix: 360,
              word: 320,
              wordPrefix: 220,
              allTokens: 240,
              substring: 110,
            })
          : 0;
      const best = Math.max(titleSc, dateSc, descSc);
      if (best > 0) scored.push({ score: best, ev });
    }
    const rel = [...scored].sort((a, b) => b.score - a.score || a.ev.yearNumeric - b.ev.yearNumeric).map((x) => x.ev);
    // Keep horizontal timeline track chronological while ordering the card grid & focus by relevance
    const chrono = scored.map((x) => x.ev);
    return { filtered: chrono, relevanceOrdered: rel };
  }, [events, category, search]);

  const active = filtered.find((e) => e.id === selectedEventId) || relevanceOrdered[0] || filtered[0];
  const minYear = -4100;
  const maxYear = 150;
  const trackWidth = Math.max(1200, 1500 * zoom);
  const xPos = (yr: number) => 80 + ((Math.min(maxYear, Math.max(minYear, yr)) - minYear) / (maxYear - minYear)) * (trackWidth - 160);

  // Smoothly center the selected event WITHOUT changing zoom!
  useEffect(() => {
    if (!active || !scrollRef.current) return;
    const x = xPos(active.yearNumeric);
    const targetLeft = Math.max(0, x - scrollRef.current.clientWidth / 2);
    scrollRef.current.scrollTo({ left: targetLeft, behavior: 'smooth' });
  }, [active?.id, zoom]);

  const activeIdx = active ? filtered.findIndex((e) => e.id === active.id) : -1;

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      <div className="px-3.5 sm:px-5 py-3 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] flex flex-wrap items-center gap-2.5 min-w-0">
        <div className="min-w-0">
          <h1 className="font-serif-editorial text-lg sm:text-xl font-bold">Interactive Biblical Timeline</h1>
          <p className="text-xs text-[var(--ink-secondary)]">{filtered.length} chronological events · Click any event to center at current zoom</p>
        </div>
        <div className="hidden lg:block flex-1" />
        <input
          type="search"
          autoComplete="off"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search events, years..."
          className="px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs flex-1 sm:flex-none sm:w-44 min-w-[120px]"
        />
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs shrink-0">
          <button type="button" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.5).toFixed(1)))} className="p-1 cursor-pointer">
            <Minus className="w-3.5 h-3.5" />
          </button>
          <input type="range" min={0.6} max={10} step={0.2} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-16 sm:w-24 accent-[var(--bronze-btn)]" />
          <span className="font-mono font-bold w-10 text-center">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(10, +(z + 0.5).toFixed(1)))} className="p-1 cursor-pointer">
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => setZoom(1.2)} className="pl-2 border-l border-[var(--border-warm)] font-bold text-[var(--bronze-btn)] cursor-pointer">
            Fit
          </button>
        </div>
        <button
          type="button"
          onClick={() =>
            printStudyDocument({
              title: category === 'ALL' ? 'Biblical Chronological Timeline' : `Biblical Timeline — ${category}`,
              subtitle: `${filtered.length} historical events${active ? ` · Highlighted: ${active.title} (${active.dateDisplay})` : ''}`,
              sections: [
                ...(active
                  ? [
                      {
                        kind: 'meta' as const,
                        heading: `Selected Event: ${active.title}`,
                        items: [
                          { label: 'Era', value: active.category },
                          { label: 'Date', value: `${active.dateDisplay} (${active.dateBasis === 'explicit_scripture' ? 'Explicit Biblical Anchor' : 'Estimated Historical'})` },
                          { label: 'Chronological Basis', value: active.dateExplanation },
                          { label: 'Key Scriptures', value: active.keyVerses.map(formatCanonicalRef).join(', ') },
                        ],
                      },
                      { kind: 'markdown' as const, content: active.description },
                    ]
                  : []),
                {
                  kind: 'list' as const,
                  heading: `Chronological Events (${filtered.length})`,
                  items: filtered.map(
                    (ev) =>
                      `${ev.dateDisplay} [${ev.category}] — ${ev.title}: ${ev.description}${
                        ev.keyVerses.length ? ` (${ev.keyVerses.slice(0, 4).map(formatCanonicalRef).join(', ')})` : ''
                      }`
                  ),
                },
              ],
            })
          }
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer shrink-0"
        >
          <Printer className="w-3.5 h-3.5" /> Print
        </button>
        <button
          type="button"
          onClick={() => dialogRef.current?.showModal()}
          className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
        >
          + Post Event
        </button>
      </div>

      {/* Color-Coded Era Filter Pills */}
      <div className="flex gap-1.5 px-3.5 sm:px-5 py-2 overflow-x-auto bg-[var(--bg-subtoolbar)] border-b border-[var(--border-warm)] shrink-0">
        {categories.map((c) => {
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
              {c !== 'ALL' && !isAct && (
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: col }} />
              )}
              {c === 'ALL' ? 'All Eras' : c}
            </button>
          );
        })}
      </div>

      {/* Horizontal Zoomable Track with Era Bands, Ruler Ticks & Color-Coded Event Pins */}
      <div ref={scrollRef} className="overflow-x-auto border-b border-[var(--border-warm)] bg-[var(--bg-paper)] shrink-0">
        <div className="relative h-[300px]" style={{ width: trackWidth }}>
          {/* Era Background Bands + Dashed Separators + Era Headers */}
          {eraBands.map((band) => {
            const x1 = xPos(band.startY);
            const x2 = xPos(band.endY);
            const w = Math.max(2, x2 - x1);
            return (
              <div
                key={band.label}
                className="absolute top-0 bottom-0 pointer-events-none"
                style={{
                  left: x1,
                  width: w,
                  backgroundColor: `${band.color}12`,
                  borderLeft: `1px dashed ${band.color}44`,
                }}
              >
                <span
                  className="absolute top-2 left-2 text-[10px] font-bold uppercase tracking-wider truncate max-w-full pr-2"
                  style={{ color: band.color }}
                >
                  {band.label}
                </span>
              </div>
            );
          })}

          {/* Main Bronze Chronological Axis */}
          <div className="absolute left-10 right-10 top-[150px] h-1 rounded-full bg-[var(--bronze-btn)]/75" />

          {/* Adaptive Year Ruler Ticks */}
          {tickYears.map((yr) => {
            const tx = xPos(yr);
            return (
              <div key={yr} className="absolute pointer-events-none" style={{ left: tx, top: 143 }}>
                <div className="w-[1.5px] h-3.5 bg-[var(--bronze-btn)]/55 -translate-x-1/2" />
                <div className="text-[9px] font-mono text-[var(--ink-secondary)] -translate-x-1/2 mt-0.5 whitespace-nowrap">
                  {yr < 0 ? `${Math.abs(yr)} BC` : yr === 0 ? '1 AD' : `AD ${yr}`}
                </div>
              </div>
            );
          })}

          {/* Color-Coded Event Pins */}
          {filtered.map((ev, idx) => {
            const x = xPos(ev.yearNumeric);
            const isSel = ev.id === active?.id;
            const col = categoryColor(ev.category);
            const tier = idx % 4;
            const topPx = tier === 0 ? 30 : tier === 1 ? 218 : tier === 2 ? 82 : 174;
            const stemTop = Math.min(150, topPx + 18);
            const stemHeight = Math.abs(150 - (topPx + 18));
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
                    top: 151,
                    width: isSel ? 14 : 10,
                    height: isSel ? 14 : 10,
                    backgroundColor: isSel ? '#8E622B' : col,
                  }}
                />
                <button
                  type="button"
                  onClick={() => onSelectEvent(ev.id)}
                  style={{
                    left: x,
                    top: topPx,
                    borderColor: isSel ? '#8E622B' : `${col}99`,
                    borderWidth: isSel ? 2 : 1,
                  }}
                  className={`absolute -translate-x-1/2 max-w-[195px] px-2.5 py-1 rounded-lg text-left cursor-pointer shadow-xs flex items-center gap-1.5 ${
                    isSel ? 'bg-[var(--bg-selected)] z-10 shadow-md' : 'bg-[var(--bg-card)]'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: col }} />
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold truncate">{ev.title}</div>
                    <div className="text-[9px] font-mono font-semibold" style={{ color: col }}>
                      {ev.yearNumeric < 0 ? `${Math.abs(ev.yearNumeric)} BC` : `AD ${ev.yearNumeric}`}
                    </div>
                  </div>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Selected Event Inspector + Color-Coded Chronological Grid */}
      <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-3.5 sm:pt-6 safe-bottom-scroll space-y-5 min-w-0">
        {active && (
          <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className="px-2.5 py-0.5 rounded-full text-white font-bold uppercase text-xs"
                    style={{ backgroundColor: categoryColor(active.category) }}
                  >
                    {active.category}
                  </span>
                  <span className="font-bold text-[var(--bronze-btn)]">{active.dateDisplay}</span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">
                    {active.dateBasis === 'explicit_scripture' ? 'Explicit Biblical Anchor' : 'Estimated Historical'}
                  </span>
                </div>
                <h2 className="font-serif-editorial text-xl sm:text-2xl font-bold mt-1 break-words">{active.title}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={activeIdx <= 0}
                  onClick={() => activeIdx > 0 && onSelectEvent(filtered[activeIdx - 1].id)}
                  className="p-1.5 rounded-lg border border-[var(--border-warm)] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono px-1">
                  {activeIdx + 1} / {filtered.length}
                </span>
                <button
                  type="button"
                  disabled={activeIdx + 1 >= filtered.length}
                  onClick={() => activeIdx + 1 < filtered.length && onSelectEvent(filtered[activeIdx + 1].id)}
                  className="p-1.5 rounded-lg border border-[var(--border-warm)] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskLocalAI(
                      `Explain the biblical and historical significance of '${active.title}' (${active.dateDisplay}). Key verses: ${active.keyVerses.map(formatCanonicalRef).join(', ')}.`
                    )
                  }
                  className="ml-2 flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Ask Local AI
                </button>
              </div>
            </div>
            <p className="font-serif-editorial text-sm leading-relaxed">{active.description}</p>
            <p className="text-xs text-[var(--ink-secondary)]">Chronological Basis: {active.dateExplanation}</p>
            <div className="flex flex-wrap gap-1.5">
              {active.keyVerses.map((cid) => (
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
          {relevanceOrdered.map((ev) => {
            const col = categoryColor(ev.category);
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev.id)}
                className={`text-left p-3 rounded-xl border cursor-pointer flex items-center gap-2.5 ${
                  ev.id === active?.id ? 'bg-[var(--bg-selected)] border-[var(--bronze-btn)]' : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                }`}
              >
                <span
                  className="px-2 py-0.5 rounded text-white text-[10px] font-mono font-bold shrink-0"
                  style={{ backgroundColor: col }}
                >
                  {ev.yearNumeric < 0 ? `${Math.abs(ev.yearNumeric)} BC` : `AD ${ev.yearNumeric}`}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">{ev.title}</div>
                  <div className="text-[10px] font-semibold" style={{ color: col }}>
                    {ev.category}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Native <dialog> Post Custom Event */}
      <dialog ref={dialogRef} aria-labelledby="post-event-title">
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h1 id="post-event-title" className="font-serif-editorial text-xl font-bold">
              Post Event to Timeline
            </h1>
            <button type="button" onClick={() => dialogRef.current?.close()} className="p-1 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-3">
            <input
              type="text"
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Event Title..."
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={newYear}
                onChange={(e) => setNewYear(Number(e.target.value))}
                placeholder="Year (-586 = 586 BC)"
                className="px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              />
              <select
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
              >
                {categories.filter((c) => c !== 'ALL').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Description & historical notes..."
              rows={3}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => dialogRef.current?.close()} className="px-4 py-2 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              disabled={!newTitle.trim()}
              onClick={async () => {
                await onCreateEvent({
                  title: newTitle.trim(),
                  category: newCat,
                  description: newDesc.trim() || 'Personal timeline note.',
                  dateDisplay: newYear < 0 ? `c. ${Math.abs(newYear)} BC` : `c. AD ${newYear}`,
                  yearNumeric: newYear,
                  dateBasis: 'estimated_historical',
                  dateExplanation: 'User-posted chronological study event.',
                  keyVerses: [],
                });
                setNewTitle('');
                setNewDesc('');
                await reload();
                dialogRef.current?.close();
              }}
              className="px-4 py-2 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              Save Event
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
};

// ============================================================================
// 6. SETTINGS VIEW (Per-User Google Drive E2EE Sync + Local AI Manager + Dark/Light/System Theme)
// ============================================================================
export const SettingsView: React.FC<{
  colorScheme: ColorSchemePreference;
  fontSize: number;
  useSerif: boolean;
  aiConfig: LocalAIConfig;
  driveState: GoogleDriveSyncState;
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
  onUpdatePassphrase,
  onConnectGoogleDrive,
  onSyncGoogleDriveNow,
  onDisconnectGoogleDrive,
  onReloadUserData,
}) => {
  const [aiStatus, setAiStatus] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const [bibleStatus, setBibleStatus] = useState('');
  const [customBibles, setCustomBibles] = useState<CustomTranslationRecord[]>([]);

  const reloadCustomBibles = () => userDb.customTranslations.toArray().then(setCustomBibles);
  useEffect(() => {
    reloadCustomBibles();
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
                Personal End-to-End Encryption Passphrase (Never leaves your device)
              </label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => onUpdatePassphrase(e.target.value)}
                placeholder="Enter a strong recovery passphrase (6+ chars)..."
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs"
              />
            </div>
          </div>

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
                  <RefreshCw className="w-3.5 h-3.5" /> Sync Encrypted Notes Now
                </button>
                <button
                  type="button"
                  onClick={onDisconnectGoogleDrive}
                  className="px-4 py-2 rounded-lg border border-[var(--border-warm)] text-xs font-semibold cursor-pointer"
                >
                  Disconnect
                </button>
              </>
            )}
          </div>

          {driveState.lastSyncedAt && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400">
              Last encrypted Drive sync: {new Date(driveState.lastSyncedAt).toLocaleString()}
            </p>
          )}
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
