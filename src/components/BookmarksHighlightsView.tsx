import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Highlighter,
  Pencil,
  Printer,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  BOOK_BY_ID,
  compareCanonicalIds,
  formatCanonicalRef,
  parseVerseEmbeddedReferences,
} from '../data/books';
import {
  DEFAULT_HIGHLIGHT_LEGEND,
  HIGHLIGHT_PALETTE,
  type HighlightColorKey,
} from '../data/highlights';
import { loadBibleTranslation } from '../engines/dataLoader';
import { printStudyDocument } from '../engines/printHelper';
import { compileSearchQuery, scoreTextField } from '../engines/searchRanking';
import { userDb, type BookmarkRecord, type HighlightRecord } from '../db/storage';

interface Props {
  primaryTranslation: string;
  highlightLegend: Record<HighlightColorKey, string>;
  onUpdateHighlightLegend: (next: Record<HighlightColorKey, string>) => void;
  onNavigateVerse: (canonicalId: string) => void;
}

interface CombinedMark {
  canonicalId: string;
  bookId: string;
  chapter: number;
  verse: number;
  refLabel: string;
  verseText: string;
  highlight?: HighlightRecord;
  bookmark?: BookmarkRecord;
  updatedAt: string;
}

export const BookmarksHighlightsView: React.FC<Props> = ({
  primaryTranslation,
  highlightLegend,
  onUpdateHighlightLegend,
  onNavigateVerse,
}) => {
  const [highlights, setHighlights] = useState<HighlightRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [bibleData, setBibleData] = useState<Record<string, string[][]>>({});
  const [tab, setTab] = useState<'all' | 'highlights' | 'bookmarks'>('all');
  const [colorFilter, setColorFilter] = useState<'ALL' | HighlightColorKey>('ALL');
  const [bookFilter, setBookFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<'canonical' | 'recent'>('canonical');
  const [editingLegend, setEditingLegend] = useState(false);
  const [draftLegend, setDraftLegend] = useState<Record<HighlightColorKey, string>>(highlightLegend);

  useEffect(() => {
    setDraftLegend(highlightLegend);
  }, [highlightLegend]);

  const reload = async () => {
    const [hl, bm] = await Promise.all([userDb.highlights.toArray(), userDb.bookmarks.toArray()]);
    setHighlights(hl);
    setBookmarks(bm);
  };

  useEffect(() => {
    reload();
    const onSynced = () => {
      reload();
    };
    window.addEventListener('ihs-userdb-synced', onSynced);
    return () => window.removeEventListener('ihs-userdb-synced', onSynced);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadBibleTranslation(primaryTranslation).then((d) => {
      if (!cancelled) setBibleData(d);
    });
    return () => {
      cancelled = true;
    };
  }, [primaryTranslation]);

  const colorCounts = useMemo(() => {
    const counts: Record<HighlightColorKey, number> = {
      gold: 0,
      green: 0,
      blue: 0,
      purple: 0,
      rose: 0,
    };
    for (const h of highlights) {
      if (h.color in counts) counts[h.color as HighlightColorKey]++;
    }
    return counts;
  }, [highlights]);

  const combined = useMemo<CombinedMark[]>(() => {
    const map = new Map<string, { hl?: HighlightRecord; bm?: BookmarkRecord }>();
    for (const h of highlights) {
      map.set(h.canonicalId, { ...map.get(h.canonicalId), hl: h });
    }
    for (const b of bookmarks) {
      map.set(b.canonicalId, { ...map.get(b.canonicalId), bm: b });
    }
    const out: CombinedMark[] = [];
    for (const [cid, entry] of map.entries()) {
      const [bookId, chStr, vsStr] = cid.split('.');
      const chapter = Number(chStr) || 1;
      const verse = Number(vsStr) || 1;
      const rawTxt = bibleData[bookId]?.[chapter - 1]?.[verse - 1] || '';
      const cleanTxt = parseVerseEmbeddedReferences(rawTxt, bookId, chapter).displayText;
      const updatedAt = entry.hl?.updatedAt || entry.bm?.createdAt || '';
      out.push({
        canonicalId: cid,
        bookId,
        chapter,
        verse,
        refLabel: formatCanonicalRef(cid),
        verseText: cleanTxt,
        highlight: entry.hl,
        bookmark: entry.bm,
        updatedAt,
      });
    }
    return out;
  }, [highlights, bookmarks, bibleData]);

  const availableBooks = useMemo(() => {
    const ids = Array.from(new Set(combined.map((m) => m.bookId)));
    return ids
      .map((id) => ({ id, name: BOOK_BY_ID[id]?.name || id }))
      .sort((a, b) => compareCanonicalIds(`${a.id}.1.1`, `${b.id}.1.1`));
  }, [combined]);

  const visible = useMemo(() => {
    const compiled = compileSearchQuery(search);
    const pool = combined.filter((item) => {
      if (tab === 'highlights' && !item.highlight) return false;
      if (tab === 'bookmarks' && !item.bookmark) return false;
      if (colorFilter !== 'ALL' && item.highlight?.color !== colorFilter) return false;
      if (bookFilter !== 'ALL' && item.bookId !== bookFilter) return false;
      return true;
    });

    if (!compiled.folded) {
      return [...pool].sort((a, b) =>
        sortMode === 'recent'
          ? b.updatedAt.localeCompare(a.updatedAt) || compareCanonicalIds(a.canonicalId, b.canonicalId)
          : compareCanonicalIds(a.canonicalId, b.canonicalId)
      );
    }

    const scored: Array<{ score: number; item: CombinedMark }> = [];
    for (const item of pool) {
      const colorInfo = item.highlight
        ? HIGHLIGHT_PALETTE.find((c) => c.key === item.highlight!.color)
        : undefined;
      const meaning = colorInfo ? highlightLegend[colorInfo.key] || colorInfo.defaultMeaning : '';
      const sc = Math.max(
        scoreTextField(item.refLabel, compiled),
        scoreTextField(meaning, compiled, { exact: 920, startWord: 820, prefix: 740, word: 660, wordPrefix: 520, allTokens: 480, substring: 260 }),
        scoreTextField(colorInfo?.name || '', compiled, { exact: 880, startWord: 780, prefix: 700, word: 620, wordPrefix: 480, allTokens: 420, substring: 240 }),
        scoreTextField(item.verseText, compiled, { exact: 760, startWord: 680, prefix: 600, word: 540, wordPrefix: 380, allTokens: 420, substring: 180 })
      );
      if (sc > 0) scored.push({ score: sc, item });
    }
    scored.sort((a, b) => b.score - a.score || compareCanonicalIds(a.item.canonicalId, b.item.canonicalId));
    return scored.map((x) => x.item);
  }, [combined, tab, colorFilter, bookFilter, search, sortMode, highlightLegend]);

  const handleRecolor = async (cid: string, color: HighlightColorKey) => {
    const existing = highlights.find((h) => h.canonicalId === cid);
    if (existing?.color === color) {
      await userDb.highlights.delete(cid);
    } else {
      await userDb.highlights.put({ canonicalId: cid, color, updatedAt: new Date().toISOString() });
    }
    reload();
  };

  const handleRemoveBookmark = async (cid: string) => {
    await userDb.bookmarks.delete(cid);
    reload();
  };

  const handleRemoveHighlight = async (cid: string) => {
    await userDb.highlights.delete(cid);
    reload();
  };

  const handlePrint = () => {
    printStudyDocument({
      title: 'Bookmarks & Highlights Study Sheet',
      subtitle: `${visible.length} passage(s) · ${primaryTranslation}${
        colorFilter !== 'ALL' ? ` · Filtered: ${colorFilter.toUpperCase()} (${highlightLegend[colorFilter]})` : ''
      }`,
      sections: [
        {
          kind: 'meta',
          items: HIGHLIGHT_PALETTE.map((c) => ({
            label: `${c.name} (${colorCounts[c.key]})`,
            value: highlightLegend[c.key] || c.defaultMeaning,
          })),
        },
        {
          kind: 'verses',
          heading: `Saved Passages (${visible.length})`,
          items: visible.map((v) => {
            const hlInfo = v.highlight ? HIGHLIGHT_PALETTE.find((c) => c.key === v.highlight!.color) : undefined;
            const tags: string[] = [];
            if (hlInfo) tags.push(`${hlInfo.name}: ${highlightLegend[hlInfo.key] || hlInfo.defaultMeaning}`);
            if (v.bookmark) tags.push('Bookmarked');
            return {
              ref: `${v.refLabel}${tags.length ? ` [${tags.join(' · ')}]` : ''}`,
              text: v.verseText || '(Open in Bible Reader)',
            };
          }),
        },
      ],
    });
  };

  return (
    <div className="flex flex-col h-full min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      {/* Header & Controls */}
      <div className="px-3.5 sm:px-6 py-3.5 sm:py-4 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] space-y-3 min-w-0 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h1 className="font-serif-editorial text-xl sm:text-2xl font-bold flex items-center gap-2">
              <Highlighter className="w-5 h-5 text-[var(--bronze-btn)] shrink-0" />
              Bookmarks &amp; Highlights
            </h1>
            <p className="text-xs text-[var(--ink-secondary)]">
              {highlights.length} highlight{highlights.length === 1 ? '' : 's'} · {bookmarks.length} bookmark
              {bookmarks.length === 1 ? '' : 's'} · Custom color legend saved locally &amp; synced
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditingLegend((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                editingLegend
                  ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                  : 'bg-[var(--bg-card)] border-[var(--border-warm)] hover:border-[var(--bronze-btn)]'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              {editingLegend ? 'Done Editing Legend' : 'Edit Color Legend'}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={visible.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
          </div>
        </div>

        {/* Highlight Color Legend & One-Click Color Filter Bar */}
        <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-[var(--ink-secondary)]">
              Highlight Color Legend &amp; Filter
            </span>
            {colorFilter !== 'ALL' && !editingLegend && (
              <button
                type="button"
                onClick={() => setColorFilter('ALL')}
                className="text-xs font-bold text-[var(--bronze-btn)] hover:underline cursor-pointer"
              >
                Show All Colors
              </button>
            )}
            {editingLegend && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftLegend({ ...DEFAULT_HIGHLIGHT_LEGEND });
                    onUpdateHighlightLegend({ ...DEFAULT_HIGHLIGHT_LEGEND });
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ink-secondary)] hover:text-[var(--bronze-btn)] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Defaults
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateHighlightLegend(draftLegend);
                    setEditingLegend(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" /> Save Legend
                </button>
              </div>
            )}
          </div>

          {editingLegend ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {HIGHLIGHT_PALETTE.map((c) => (
                <div
                  key={c.key}
                  className="p-2 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-paper)] space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <span className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/15" style={{ background: c.swatch }} />
                    <span>{c.name}</span>
                  </div>
                  <input
                    type="text"
                    autoComplete="off"
                    value={draftLegend[c.key] || ''}
                    onChange={(e) => {
                      const next = { ...draftLegend, [c.key]: e.target.value };
                      setDraftLegend(next);
                      onUpdateHighlightLegend(next);
                    }}
                    placeholder={c.defaultMeaning}
                    className="w-full px-2 py-1 rounded border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setColorFilter('ALL')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border cursor-pointer transition-colors ${
                  colorFilter === 'ALL'
                    ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                    : 'bg-[var(--bg-paper)] border-[var(--border-warm)] text-[var(--ink-secondary)] hover:border-[var(--bronze-btn)]'
                }`}
              >
                All Colors ({highlights.length})
              </button>
              {HIGHLIGHT_PALETTE.map((c) => {
                const active = colorFilter === c.key;
                const meaning = highlightLegend[c.key] || c.defaultMeaning;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => {
                      setColorFilter(active ? 'ALL' : c.key);
                      if (!active && tab === 'bookmarks') setTab('all');
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                      active
                        ? 'ring-2 ring-[var(--bronze-btn)] border-[var(--bronze-btn)] text-[var(--ink-primary)] font-bold'
                        : 'border-[var(--border-warm)] text-[var(--ink-primary)] hover:border-[var(--bronze-btn)]'
                    }`}
                    style={{ background: active ? c.bg : 'var(--bg-paper)' }}
                  >
                    <span className="w-3 h-3 rounded-full shrink-0 border border-black/15" style={{ background: c.swatch }} />
                    <span>{c.name}:</span>
                    <span className="text-[var(--ink-secondary)] font-normal">{meaning}</span>
                    <span className="font-mono text-[11px] font-bold text-[var(--bronze-btn)]">({colorCounts[c.key]})</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Finder Search + Tab + Book + Sort Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold overflow-hidden shrink-0">
            {(
              [
                ['all', `All (${combined.length})`],
                ['highlights', `Highlights (${highlights.length})`],
                ['bookmarks', `Bookmarks (${bookmarks.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 cursor-pointer ${
                  tab === id ? 'bg-[var(--bronze-btn)] text-white' : 'text-[var(--ink-secondary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[170px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--ink-secondary)]" />
            <input
              type="search"
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find by reference, verse text, or legend meaning..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs"
            />
          </div>

          <select
            aria-label="Filter by Bible Book"
            value={bookFilter}
            onChange={(e) => setBookFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold"
          >
            <option value="ALL">All Books ({availableBooks.length})</option>
            {availableBooks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort order"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as 'canonical' | 'recent')}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-card)] text-xs font-semibold"
          >
            <option value="canonical">Bible Order</option>
            <option value="recent">Most Recent</option>
          </select>
        </div>
      </div>

      {/* Results List */}
      <div className="flex-1 overflow-y-auto px-3.5 sm:px-6 pt-4 safe-bottom-scroll min-w-0">
        <div className="max-w-4xl mx-auto space-y-2.5 min-w-0">
          {visible.length === 0 ? (
            <div className="text-center py-16 space-y-2 text-[var(--ink-secondary)]">
              <Highlighter className="w-10 h-10 mx-auto text-[var(--gold-accent)]" />
              <p className="font-bold text-[var(--ink-primary)]">
                {combined.length === 0
                  ? 'No Bookmarks or Highlights Yet'
                  : 'No saved passages match your current filter'}
              </p>
              <p className="text-xs max-w-md mx-auto">
                Highlight any verse (or multiple verses) using the color dots in the Bible Reader, or tap Bookmark to save passages here.
              </p>
            </div>
          ) : (
            visible.map((item) => {
              const colorInfo = item.highlight
                ? HIGHLIGHT_PALETTE.find((c) => c.key === item.highlight!.color)
                : undefined;
              const meaning = colorInfo ? highlightLegend[colorInfo.key] || colorInfo.defaultMeaning : '';

              return (
                <div
                  key={item.canonicalId}
                  className="p-3.5 sm:p-4 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] hover:border-[var(--bronze-btn)] transition-colors space-y-2 min-w-0"
                  style={colorInfo ? { borderLeftWidth: 5, borderLeftColor: colorInfo.swatch } : undefined}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => onNavigateVerse(item.canonicalId)}
                        className="text-sm font-bold text-[var(--bronze-btn)] hover:underline cursor-pointer"
                      >
                        {item.refLabel} →
                      </button>
                      {colorInfo && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-black/10"
                          style={{ background: colorInfo.bg }}
                        >
                          <span className="w-2 h-2 rounded-full" style={{ background: colorInfo.swatch }} />
                          {colorInfo.name} · {meaning}
                        </span>
                      )}
                      {item.bookmark && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)]">
                          <Bookmark className="w-3 h-3" /> Bookmarked
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {HIGHLIGHT_PALETTE.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => handleRecolor(item.canonicalId, c.key)}
                          title={`Set highlight: ${c.name} (${highlightLegend[c.key] || c.defaultMeaning})`}
                          className={`w-3.5 h-3.5 rounded-full cursor-pointer border ${
                            item.highlight?.color === c.key ? 'ring-2 ring-[var(--bronze-btn)] scale-110' : 'border-black/15 opacity-75 hover:opacity-100'
                          }`}
                          style={{ background: c.swatch }}
                        />
                      ))}
                      {item.highlight && (
                        <button
                          type="button"
                          onClick={() => handleRemoveHighlight(item.canonicalId)}
                          title="Remove highlight"
                          className="p-1 rounded text-[var(--ink-secondary)] hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {item.bookmark && (
                        <button
                          type="button"
                          onClick={() => handleRemoveBookmark(item.canonicalId)}
                          title="Remove bookmark"
                          className="px-1.5 py-0.5 rounded text-[11px] text-[var(--ink-secondary)] hover:text-red-600 border border-[var(--border-warm)] cursor-pointer"
                        >
                          Unbookmark
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigateVerse(item.canonicalId)}
                    className="w-full text-left font-serif-editorial text-sm leading-relaxed text-[var(--ink-primary)] cursor-pointer break-words"
                  >
                    &ldquo;{item.verseText || 'Open in Bible Reader'}&rdquo;
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
