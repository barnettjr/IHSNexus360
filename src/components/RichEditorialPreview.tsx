import React from 'react';
import {
  extractScriptureReferences,
  findScriptureRefSpans,
  findStrongsRefSpans,
  formatCanonicalRef,
} from '../data/books';
import { escapeRegex, foldSearchText, matchRelevantTopicsForDocument } from '../engines/searchRanking';
import type { BiblicalTopic } from '../types/models';

interface Props {
  content: string;
  fontSize?: number;
  highlightQuery?: string;
  filterMatchesOnly?: boolean;
  onNavigateVerse?: (canonicalId: string) => void;
  onOpenWordStudy?: (strongsNumber: string) => void;
  /** Optional Thompson Chain topics pool; when provided with onOpenTopic, displays pertinent topic pills below each paragraph */
  topics?: BiblicalTopic[];
  onOpenTopic?: (topicId: string) => void;
}

export type TableAlign = 'left' | 'center' | 'right';

export type EditorialBlock =
  | { type: 'h1'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'bullet'; text: string }
  | { type: 'numbered'; num: string; text: string }
  | { type: 'divider'; text: string }
  | { type: 'table'; headers: string[]; alignments: TableAlign[]; rows: string[][]; text: string }
  | { type: 'paragraph'; text: string };

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '`') {
      inCode = !inCode;
      cur += ch;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{1,}:?$/.test(c.trim()));
}

function parseTableAlignments(line: string, colCount: number): TableAlign[] {
  const cells = splitTableRow(line);
  return Array.from({ length: colCount }, (_, i) => {
    const cell = (cells[i] || '').trim();
    if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
    if (cell.endsWith(':')) return 'right';
    return 'left';
  });
}

export function parseEditorialBlocks(content: string): EditorialBlock[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const out: EditorialBlock[] = [];
  let paraBuf: string[] = [];

  const flush = () => {
    const joined = paraBuf.join(' ').trim();
    if (joined) out.push({ type: 'paragraph', text: joined });
    paraBuf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) {
      flush();
      continue;
    }

    // GFM Markdown Table: header row containing '|' followed by a valid separator row (e.g. |---|---|)
    if (t.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      flush();
      const headers = splitTableRow(t);
      const alignments = parseTableAlignments(lines[i + 1], headers.length);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length) {
        const rowLine = lines[j].trim();
        if (!rowLine || !rowLine.includes('|') || isTableSeparatorLine(rowLine)) break;
        const rawCells = splitTableRow(rowLine);
        const normalized = Array.from({ length: headers.length }, (_, col) => rawCells[col] ?? '');
        rows.push(normalized);
        j++;
      }
      const flatText = [headers.join(' '), ...rows.map((r) => r.join(' '))].join(' ');
      out.push({ type: 'table', headers, alignments, rows, text: flatText });
      i = j - 1;
      continue;
    }

    if (t === '---' || t === '***' || t === '___') {
      flush();
      out.push({ type: 'divider', text: '' });
    } else if (t.startsWith('### ')) {
      flush();
      out.push({ type: 'h3', text: t.slice(4).trim() });
    } else if (t.startsWith('## ')) {
      flush();
      out.push({ type: 'h2', text: t.slice(3).trim() });
    } else if (t.startsWith('# ')) {
      flush();
      out.push({ type: 'h1', text: t.slice(2).trim() });
    } else if (t.startsWith('> ')) {
      flush();
      out.push({ type: 'quote', text: t.slice(2).trim() });
    } else if (/^[-*•]\s+/.test(t)) {
      flush();
      out.push({ type: 'bullet', text: t.replace(/^[-*•]\s+/, '').trim() });
    } else if (/^\d{1,3}\.\s+/.test(t)) {
      flush();
      const m = t.match(/^(\d{1,3}\.)\s+(.*)$/);
      if (m) out.push({ type: 'numbered', num: m[1], text: m[2].trim() });
    } else {
      paraBuf.push(t);
    }
  }
  flush();
  return out;
}

type InlineTokenSpan =
  | { kind: 'verse'; start: number; end: number; raw: string; canonicalId: string }
  | { kind: 'strongs'; start: number; end: number; raw: string; strongsNumber: string };

/**
 * Turns canonical Scripture references AND Hebrew/Greek Strong's codes (H#, G#) directly inside
 * plain text spans into crisp inline clickable chips.
 */
function linkifyScriptureAndStrongs(
  text: string,
  keyPrefix: string,
  onNavigateVerse?: (canonicalId: string) => void,
  onOpenWordStudy?: (strongsNumber: string) => void
): React.ReactNode[] {
  if (!text || (!onNavigateVerse && !onOpenWordStudy)) return [text];

  const merged: InlineTokenSpan[] = [];
  if (onNavigateVerse && /\d:\d/.test(text)) {
    for (const sp of findScriptureRefSpans(text)) {
      merged.push({ kind: 'verse', ...sp });
    }
  }
  if (onOpenWordStudy && /[HG]#?\d/.test(text)) {
    for (const sp of findStrongsRefSpans(text)) {
      // Skip if overlapping an already-matched Scripture reference
      if (!merged.some((m) => sp.start < m.end && sp.end > m.start)) {
        merged.push({ kind: 'strongs', ...sp });
      }
    }
  }
  if (merged.length === 0) return [text];

  merged.sort((a, b) => a.start - b.start);

  const out: React.ReactNode[] = [];
  let last = 0;
  for (let i = 0; i < merged.length; i++) {
    const sp = merged[i];
    if (sp.start < last) continue;
    if (sp.start > last) out.push(text.slice(last, sp.start));
    if (sp.kind === 'verse' && onNavigateVerse) {
      out.push(
        <button
          key={`${keyPrefix}-v${i}`}
          type="button"
          title={`Open ${formatCanonicalRef(sp.canonicalId)} in Bible Reader`}
          onClick={(e) => {
            e.stopPropagation();
            onNavigateVerse(sp.canonicalId);
          }}
          className="inline-flex items-baseline px-1.5 py-0 mx-0.5 rounded-md bg-[var(--bg-insight)] text-[var(--bronze-btn)] border border-[var(--border-warm)] hover:bg-[var(--bronze-btn)] hover:text-white hover:border-[var(--bronze-btn)] font-semibold not-italic cursor-pointer transition-colors align-baseline"
          style={{ fontSize: '0.9em', lineHeight: 1.35 }}
        >
          {sp.raw}
        </button>
      );
    } else if (sp.kind === 'strongs' && onOpenWordStudy) {
      out.push(
        <button
          key={`${keyPrefix}-s${i}`}
          type="button"
          title={`Open Strong's Word Study for ${sp.strongsNumber}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenWordStudy(sp.strongsNumber);
          }}
          className="inline-flex items-baseline px-1.5 py-0 mx-0.5 rounded-md bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600 hover:text-white hover:border-indigo-600 font-mono font-bold not-italic cursor-pointer transition-colors align-baseline"
          style={{ fontSize: '0.86em', lineHeight: 1.35 }}
        >
          {sp.raw}
        </button>
      );
    }
    last = sp.end;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Pure-React inline Markdown formatter (bold, italic, inline code, clickable Scripture links,
 * AND clickable Strong's H#/G# codes) — zero raw innerHTML!
 */
function renderInline(
  text: string,
  onNavigateVerse?: (canonicalId: string) => void,
  onOpenWordStudy?: (strongsNumber: string) => void
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) {
      parts.push(...linkifyScriptureAndStrongs(text.slice(last, m.index), `p${key++}`, onNavigateVerse, onOpenWordStudy));
    }
    const tok = m[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      parts.push(
        <strong key={`b${key++}`} className="font-semibold">
          {linkifyScriptureAndStrongs(tok.slice(2, -2), `bi${key}`, onNavigateVerse, onOpenWordStudy)}
        </strong>
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      parts.push(
        <em key={`i${key++}`} className="italic">
          {linkifyScriptureAndStrongs(tok.slice(1, -1), `ii${key}`, onNavigateVerse, onOpenWordStudy)}
        </em>
      );
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      const codeInner = tok.slice(1, -1);
      const strongsSpans = onOpenWordStudy ? findStrongsRefSpans(codeInner) : [];
      if (onOpenWordStudy && strongsSpans.length === 1 && strongsSpans[0].raw === codeInner.trim()) {
        const sn = strongsSpans[0].strongsNumber;
        parts.push(
          <button
            key={`cs${key++}`}
            type="button"
            title={`Open Strong's Word Study for ${sn}`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenWordStudy(sn);
            }}
            className="inline-flex items-baseline px-1.5 py-0 mx-0.5 rounded-md bg-indigo-500/12 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600 hover:text-white font-mono font-bold cursor-pointer transition-colors align-baseline"
            style={{ fontSize: '0.88em', lineHeight: 1.35 }}
          >
            {codeInner}
          </button>
        );
      } else {
        parts.push(
          <code
            key={`c${key++}`}
            className="px-1.5 py-0.5 rounded text-[0.88em] font-mono bg-[var(--bg-insight)] text-[var(--bronze-btn)]"
          >
            {codeInner}
          </code>
        );
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    parts.push(...linkifyScriptureAndStrongs(text.slice(last), `t${key++}`, onNavigateVerse, onOpenWordStudy));
  }
  return parts;
}

interface CandidateTopicMatcher {
  topic: BiblicalTopic;
  nameFolded: string;
  rx: RegExp;
  verseSet: Set<string>;
}

function matchTopicsForParagraph(blockText: string, candidates: CandidateTopicMatcher[]): BiblicalTopic[] {
  if (!blockText || candidates.length === 0) return [];
  const folded = foldSearchText(blockText);
  const blockRefs = /\d:\d/.test(blockText) ? extractScriptureReferences(blockText) : [];
  const scored: Array<{ score: number; topic: BiblicalTopic }> = [];

  for (const c of candidates) {
    let score = 0;
    if (blockRefs.length > 0 && c.verseSet.size > 0) {
      let shared = 0;
      for (const r of blockRefs) {
        if (c.verseSet.has(r)) shared++;
      }
      if (shared > 0) score += shared * 36;
    }
    if (c.nameFolded.length >= 4 && folded.includes(c.nameFolded) && c.rx.test(folded)) {
      score += c.nameFolded.includes(' ') ? 80 : c.nameFolded.length >= 6 ? 55 : 40;
    }
    if (score >= 36) scored.push({ score, topic: c.topic });
  }

  scored.sort((a, b) => b.score - a.score || b.topic.keyVerses.length - a.topic.keyVerses.length);
  return scored.slice(0, 4).map((x) => x.topic);
}

const ALIGN_CLASS: Record<TableAlign, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

export const RichEditorialPreview: React.FC<Props> = ({
  content,
  fontSize = 15,
  highlightQuery = '',
  filterMatchesOnly = false,
  onNavigateVerse,
  onOpenWordStudy,
  topics,
  onOpenTopic,
}) => {
  const q = highlightQuery.trim().toLowerCase();
  const blocks = React.useMemo(() => parseEditorialBlocks(content), [content]);
  const visible = React.useMemo(
    () => (q && filterMatchesOnly ? blocks.filter((b) => b.text.toLowerCase().includes(q)) : blocks),
    [blocks, q, filterMatchesOnly]
  );

  // Pre-filter top candidate Thompson Chain topics ONCE per document so per-paragraph attribution stays instant (< 4ms)
  const candidateTopics = React.useMemo<CandidateTopicMatcher[]>(() => {
    if (!topics || topics.length === 0 || !onOpenTopic || !content.trim()) return [];
    const docRefs = extractScriptureReferences(content);
    const matchedIds = matchRelevantTopicsForDocument('', content, docRefs, topics, 40);
    const byId = new Map(topics.map((t) => [t.id, t]));
    const out: CandidateTopicMatcher[] = [];
    for (const id of matchedIds) {
      const topic = byId.get(id);
      if (!topic) continue;
      const nameFolded = foldSearchText(topic.name);
      if (nameFolded.length < 3) continue;
      out.push({
        topic,
        nameFolded,
        rx: new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(nameFolded)}(?:$|[^\\p{L}\\p{N}])`, 'u'),
        verseSet: new Set(topic.keyVerses),
      });
    }
    return out;
  }, [topics, onOpenTopic, content]);

  if (visible.length === 0) {
    return (
      <p className="text-sm text-[var(--ink-secondary)] py-4">
        {q ? `No sections match "${highlightQuery}".` : 'Nothing to preview yet.'}
      </p>
    );
  }

  return (
    <div className="w-full min-w-0 max-w-[840px] space-y-3.5 select-text break-words [overflow-wrap:anywhere]">
      {visible.map((b, idx) => {
        const isMatch = Boolean(q && b.text.toLowerCase().includes(q));
        const showInlineTopics =
          onOpenTopic &&
          candidateTopics.length > 0 &&
          (b.type === 'paragraph' || b.type === 'quote' || b.type === 'bullet' || b.type === 'numbered' || b.type === 'table');
        const paraTopics = showInlineTopics ? matchTopicsForParagraph(b.text, candidateTopics) : [];

        return (
          <div
            key={idx}
            className={
              isMatch
                ? 'p-3 rounded-lg bg-[var(--bg-selected)] border border-[var(--border-selected)]'
                : ''
            }
          >
            {b.type === 'h1' && (
              <div className="pt-2 pb-1 border-b border-[var(--gold-accent)]/40">
                <h1 className="font-serif-editorial font-bold text-[var(--ink-primary)]" style={{ fontSize: fontSize + 10 }}>
                  {renderInline(b.text, onNavigateVerse, onOpenWordStudy)}
                </h1>
              </div>
            )}
            {b.type === 'h2' && (
              <div className="pt-3 pb-1 border-b border-[var(--border-warm)]">
                <h2 className="font-serif-editorial font-bold text-[var(--ink-primary)]" style={{ fontSize: fontSize + 5 }}>
                  {renderInline(b.text, onNavigateVerse, onOpenWordStudy)}
                </h2>
              </div>
            )}
            {b.type === 'h3' && (
              <h3 className="pt-2 font-serif-editorial font-bold text-[var(--bronze-btn)]" style={{ fontSize: fontSize + 2 }}>
                {renderInline(b.text, onNavigateVerse, onOpenWordStudy)}
              </h3>
            )}
            {b.type === 'quote' && (
              <blockquote
                className="border-l-4 border-[var(--bronze-btn)] bg-[var(--bg-insight)] px-4 py-2.5 rounded-r-lg italic font-serif-editorial text-[var(--ink-primary)] leading-relaxed"
                style={{ fontSize }}
              >
                {renderInline(b.text, onNavigateVerse, onOpenWordStudy)}
              </blockquote>
            )}
            {b.type === 'bullet' && (
              <div className="flex items-start gap-2.5 pl-1 sm:pl-2 font-serif-editorial leading-relaxed min-w-0" style={{ fontSize }}>
                <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-[var(--bronze-btn)] shrink-0" />
                <div className="min-w-0 flex-1">{renderInline(b.text, onNavigateVerse, onOpenWordStudy)}</div>
              </div>
            )}
            {b.type === 'numbered' && (
              <div className="flex items-start gap-2 pl-0.5 sm:pl-1 font-serif-editorial leading-relaxed min-w-0" style={{ fontSize }}>
                <span className="font-mono font-bold text-[var(--bronze-btn)] min-w-[24px] text-right shrink-0">
                  {b.num}
                </span>
                <div className="min-w-0 flex-1">{renderInline(b.text, onNavigateVerse, onOpenWordStudy)}</div>
              </div>
            )}
            {b.type === 'divider' && <hr className="border-[var(--border-warm)] my-3" />}
            {b.type === 'table' && (
              <div
                tabIndex={0}
                role="region"
                aria-label={b.headers.join(', ') || 'Study table'}
                className="editorial-table-wrap my-2"
              >
                <table
                  className={`editorial-table font-serif-editorial ${
                    b.headers.length >= 3 ? 'editorial-table-stack' : ''
                  }`}
                  style={{ fontSize: Math.max(13, fontSize - 1) }}
                >
                  <thead>
                    <tr>
                      {b.headers.map((h, ci) => (
                        <th key={ci} scope="col" className={ALIGN_CLASS[b.alignments[ci] || 'left']}>
                          {renderInline(h, onNavigateVerse, onOpenWordStudy)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) =>
                          ci === 0 ? (
                            <th key={ci} scope="row" className={ALIGN_CLASS[b.alignments[ci] || 'left']}>
                              {renderInline(cell, onNavigateVerse, onOpenWordStudy)}
                            </th>
                          ) : (
                            <td
                              key={ci}
                              data-label={b.headers[ci] || ''}
                              className={ALIGN_CLASS[b.alignments[ci] || 'left']}
                            >
                              {renderInline(cell, onNavigateVerse, onOpenWordStudy)}
                            </td>
                          )
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {b.type === 'paragraph' && (
              <p className="font-serif-editorial leading-[1.72] text-[var(--ink-primary)]" style={{ fontSize }}>
                {renderInline(b.text, onNavigateVerse, onOpenWordStudy)}
              </p>
            )}

            {/* Inline pertinent Thompson Chain topic pills right below the paragraph they pertain to */}
            {paraTopics.length > 0 && onOpenTopic && (
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5 pl-0.5">
                {paraTopics.map((tp) => (
                  <button
                    key={tp.id}
                    type="button"
                    onClick={() => onOpenTopic(tp.id)}
                    title={`Open Thompson Chain #${tp.chainNumber}: ${tp.name}`}
                    className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-800 dark:text-purple-300 border border-purple-500/25 hover:border-[var(--bronze-btn)] hover:bg-purple-500/20 cursor-pointer transition-colors"
                  >
                    #{tp.chainNumber} {tp.name} →
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
