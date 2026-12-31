import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Hash, RefreshCw, Search } from 'lucide-react';
import { compareCanonicalIds, formatCanonicalRef } from '../data/books';
import { compileSearchQuery, scoreTextField } from '../engines/searchRanking';
import type { BiblicalTopic } from '../types/models';

interface Props {
  refs: string[];
  topics?: BiblicalTopic[];
  /** Changes when switching notes/docs/sermons so the tray auto-collapses cleanly */
  resetKey?: string;
  onNavigateVerse: (canonicalId: string) => void;
  onOpenTopic?: (topicId: string) => void;
  onRefreshTopics?: () => void;
  refsLabel?: string;
}

/**
 * Compact 1-line summary bar ("196 Scriptures · 8 Topics ▾") that expands into a bounded,
 * scrollable, filterable tray so notes and documents with dozens or hundreds of linked
 * references never crowd out the reading area.
 */
export const CollapsibleLinksBar: React.FC<Props> = ({
  refs,
  topics = [],
  resetKey,
  onNavigateVerse,
  onOpenTopic,
  onRefreshTopics,
  refsLabel = 'Scriptures',
}) => {
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<'all' | 'refs' | 'topics'>('all');
  const [filter, setFilter] = useState('');
  const [canonicalSort, setCanonicalSort] = useState(true);

  useEffect(() => {
    setExpanded(false);
    setFilter('');
    setTab('all');
  }, [resetKey]);

  const totalCount = refs.length + topics.length;

  const sortedRefs = useMemo(() => {
    const base = canonicalSort ? [...refs].sort(compareCanonicalIds) : refs;
    const q = compileSearchQuery(filter);
    if (!q.folded) return base;
    const scored: Array<{ score: number; cid: string }> = [];
    for (const cid of base) {
      const label = formatCanonicalRef(cid);
      const sc = Math.max(scoreTextField(label, q), scoreTextField(cid, q));
      if (sc > 0) scored.push({ score: sc, cid });
    }
    scored.sort((a, b) => b.score - a.score || compareCanonicalIds(a.cid, b.cid));
    return scored.map((x) => x.cid);
  }, [refs, filter, canonicalSort]);

  const filteredTopics = useMemo(() => {
    const q = compileSearchQuery(filter);
    if (!q.folded) return topics;
    const scored: Array<{ score: number; t: BiblicalTopic }> = [];
    for (const t of topics) {
      const sc = Math.max(
        scoreTextField(t.name, q),
        scoreTextField(`#${t.chainNumber}`, q),
        scoreTextField(t.category, q, { exact: 500, startWord: 440, prefix: 380, word: 340, wordPrefix: 260, allTokens: 240, substring: 140 })
      );
      if (sc > 0) scored.push({ score: sc, t });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((x) => x.t);
  }, [topics, filter]);

  if (totalCount === 0) return null;

  const showRefs = tab === 'all' || tab === 'refs';
  const showTopics = tab === 'all' || tab === 'topics';
  const shownCount = (showRefs ? sortedRefs.length : 0) + (showTopics ? filteredTopics.length : 0);

  return (
    <div className="min-w-0">
      {/* Compact 1-Line Summary Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
          {refs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (expanded && tab === 'refs') setExpanded(false);
                else {
                  setTab(topics.length > 0 ? 'refs' : 'all');
                  setExpanded(true);
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer shrink-0"
            >
              <BookOpen className="w-3 h-3 shrink-0" />
              <span>
                {refs.length.toLocaleString()} {refs.length === 1 ? refsLabel.replace(/s$/, '') : refsLabel}
              </span>
            </button>
          )}
          {topics.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (expanded && tab === 'topics') setExpanded(false);
                else {
                  setTab('topics');
                  setExpanded(true);
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-purple-500/10 text-purple-800 dark:text-purple-300 border border-purple-500/25 hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer shrink-0"
            >
              <Hash className="w-3 h-3 shrink-0" />
              <span>
                {topics.length} {topics.length === 1 ? 'Topic' : 'Topics'}
              </span>
            </button>
          )}
          <span className="hidden md:inline text-[11px] text-[var(--ink-secondary)] truncate pl-1">
            Inline links active in text
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold text-[var(--bronze-btn)] hover:bg-[var(--bg-insight)] cursor-pointer shrink-0"
        >
          <span>{expanded ? 'Hide' : 'Show all'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Expandable Bounded, Scrollable & Filterable Tray */}
      {expanded && (
        <div className="mt-2 p-2.5 sm:p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            {refs.length > 0 && topics.length > 0 && (
              <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-semibold overflow-hidden shrink-0">
                {(
                  [
                    ['all', `All (${totalCount})`],
                    ['refs', `Scriptures (${refs.length})`],
                    ['topics', `Topics (${topics.length})`],
                  ] as const
                ).map(([id, lbl]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`px-2.5 py-1 cursor-pointer ${
                      tab === id ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            {totalCount > 8 && (
              <div className="relative flex-1 min-w-[150px]">
                <Search className="w-3 h-3 absolute left-2.5 top-2 text-[var(--ink-secondary)]" />
                <input
                  type="search"
                  autoComplete="off"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter references or topics (e.g. Daniel, Rev)..."
                  className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs"
                />
              </div>
            )}

            {refs.length > 1 && showRefs && (
              <button
                type="button"
                onClick={() => setCanonicalSort((v) => !v)}
                className="px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] text-xs font-semibold text-[var(--ink-secondary)] hover:border-[var(--bronze-btn)] cursor-pointer shrink-0"
                title="Toggle between Canonical Bible order (Genesis → Revelation) and Order in Note"
              >
                {canonicalSort ? 'Sort: Canonical' : 'Sort: In Text'}
              </button>
            )}

            {onRefreshTopics && (
              <button
                type="button"
                onClick={onRefreshTopics}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-insight)] text-[var(--bronze-btn)] text-xs font-semibold hover:border-[var(--bronze-btn)] cursor-pointer shrink-0"
                title="Re-scan note for accurate whole-word & verse-matched topics"
              >
                <RefreshCw className="w-3 h-3" />
                Re-scan Topics
              </button>
            )}
          </div>

          <div className="max-h-44 sm:max-h-52 overflow-y-auto pr-1 flex flex-wrap gap-1.5">
            {shownCount === 0 ? (
              <p className="text-xs text-[var(--ink-secondary)] py-1">
                No linked items match &ldquo;{filter}&rdquo;.
              </p>
            ) : (
              <>
                {showRefs &&
                  sortedRefs.map((cid) => (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => onNavigateVerse(cid)}
                      className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:bg-[var(--bronze-btn)] hover:text-white hover:border-[var(--bronze-btn)] transition-colors cursor-pointer"
                    >
                      {formatCanonicalRef(cid)} →
                    </button>
                  ))}
                {showTopics &&
                  onOpenTopic &&
                  filteredTopics.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onOpenTopic(t.id)}
                      className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-purple-500/10 text-purple-800 dark:text-purple-300 border border-purple-500/25 hover:border-[var(--bronze-btn)] transition-colors cursor-pointer"
                    >
                      #{t.chainNumber} {t.name}
                    </button>
                  ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
