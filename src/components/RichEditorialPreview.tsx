import React from 'react';
import { findScriptureRefSpans, formatCanonicalRef } from '../data/books';

interface Props {
  content: string;
  fontSize?: number;
  highlightQuery?: string;
  filterMatchesOnly?: boolean;
  onNavigateVerse?: (canonicalId: string) => void;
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

/**
 * Turns canonical Scripture references directly inside plain text spans into crisp inline clickable chips.
 */
function linkifyScriptureText(
  text: string,
  keyPrefix: string,
  onNavigateVerse?: (canonicalId: string) => void
): React.ReactNode[] {
  if (!onNavigateVerse || !text || !/\d:\d/.test(text)) return [text];
  const spans = findScriptureRefSpans(text);
  if (spans.length === 0) return [text];

  const out: React.ReactNode[] = [];
  let last = 0;
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    if (sp.start > last) out.push(text.slice(last, sp.start));
    out.push(
      <button
        key={`${keyPrefix}-r${i}`}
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
    last = sp.end;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Pure-React inline Markdown formatter (bold, italic, inline code, AND inline clickable Scripture links) — zero raw innerHTML!
 */
function renderInline(
  text: string,
  onNavigateVerse?: (canonicalId: string) => void
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) {
      parts.push(...linkifyScriptureText(text.slice(last, m.index), `p${key++}`, onNavigateVerse));
    }
    const tok = m[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      parts.push(
        <strong key={`b${key++}`} className="font-semibold">
          {linkifyScriptureText(tok.slice(2, -2), `bi${key}`, onNavigateVerse)}
        </strong>
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      parts.push(
        <em key={`i${key++}`} className="italic">
          {linkifyScriptureText(tok.slice(1, -1), `ii${key}`, onNavigateVerse)}
        </em>
      );
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      parts.push(
        <code
          key={`c${key++}`}
          className="px-1.5 py-0.5 rounded text-[0.88em] font-mono bg-[var(--bg-insight)] text-[var(--bronze-btn)]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    parts.push(...linkifyScriptureText(text.slice(last), `t${key++}`, onNavigateVerse));
  }
  return parts;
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
}) => {
  const q = highlightQuery.trim().toLowerCase();
  const blocks = React.useMemo(() => parseEditorialBlocks(content), [content]);
  const visible = React.useMemo(
    () => (q && filterMatchesOnly ? blocks.filter((b) => b.text.toLowerCase().includes(q)) : blocks),
    [blocks, q, filterMatchesOnly]
  );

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
                  {renderInline(b.text, onNavigateVerse)}
                </h1>
              </div>
            )}
            {b.type === 'h2' && (
              <div className="pt-3 pb-1 border-b border-[var(--border-warm)]">
                <h2 className="font-serif-editorial font-bold text-[var(--ink-primary)]" style={{ fontSize: fontSize + 5 }}>
                  {renderInline(b.text, onNavigateVerse)}
                </h2>
              </div>
            )}
            {b.type === 'h3' && (
              <h3 className="pt-2 font-serif-editorial font-bold text-[var(--bronze-btn)]" style={{ fontSize: fontSize + 2 }}>
                {renderInline(b.text, onNavigateVerse)}
              </h3>
            )}
            {b.type === 'quote' && (
              <blockquote
                className="border-l-4 border-[var(--bronze-btn)] bg-[var(--bg-insight)] px-4 py-2.5 rounded-r-lg italic font-serif-editorial text-[var(--ink-primary)] leading-relaxed"
                style={{ fontSize }}
              >
                {renderInline(b.text, onNavigateVerse)}
              </blockquote>
            )}
            {b.type === 'bullet' && (
              <div className="flex items-start gap-2.5 pl-1 sm:pl-2 font-serif-editorial leading-relaxed min-w-0" style={{ fontSize }}>
                <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-[var(--bronze-btn)] shrink-0" />
                <div className="min-w-0 flex-1">{renderInline(b.text, onNavigateVerse)}</div>
              </div>
            )}
            {b.type === 'numbered' && (
              <div className="flex items-start gap-2 pl-0.5 sm:pl-1 font-serif-editorial leading-relaxed min-w-0" style={{ fontSize }}>
                <span className="font-mono font-bold text-[var(--bronze-btn)] min-w-[24px] text-right shrink-0">
                  {b.num}
                </span>
                <div className="min-w-0 flex-1">{renderInline(b.text, onNavigateVerse)}</div>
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
                          {renderInline(h, onNavigateVerse)}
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
                              {renderInline(cell, onNavigateVerse)}
                            </th>
                          ) : (
                            <td
                              key={ci}
                              data-label={b.headers[ci] || ''}
                              className={ALIGN_CLASS[b.alignments[ci] || 'left']}
                            >
                              {renderInline(cell, onNavigateVerse)}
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
                {renderInline(b.text, onNavigateVerse)}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};
