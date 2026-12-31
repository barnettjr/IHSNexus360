import { parseEditorialBlocks } from '../components/RichEditorialPreview';

export type PrintSection =
  | { kind: 'markdown'; heading?: string; content: string }
  | { kind: 'meta'; heading?: string; items: Array<{ label: string; value: string }> }
  | { kind: 'quote'; heading?: string; text: string; attribution?: string }
  | { kind: 'verses'; heading?: string; items: Array<{ ref: string; text: string; parallelText?: string; parallelLabel?: string }> }
  | { kind: 'list'; heading?: string; items: string[] }
  | { kind: 'chips'; heading?: string; items: string[] };

export interface PrintableStudyDocument {
  title: string;
  subtitle?: string;
  sections: PrintSection[];
}

function appendInlineMarkdown(parent: HTMLElement, text: string) {
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      const el = document.createElement('strong');
      el.textContent = tok.slice(2, -2);
      parent.appendChild(el);
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      const el = document.createElement('em');
      el.textContent = tok.slice(1, -1);
      parent.appendChild(el);
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      const el = document.createElement('code');
      el.textContent = tok.slice(1, -1);
      parent.appendChild(el);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

function renderMarkdownInto(container: HTMLElement, markdown: string) {
  const blocks = parseEditorialBlocks(markdown);
  for (const b of blocks) {
    if (b.type === 'h1') {
      const h = document.createElement('h2');
      h.className = 'ihs-print-h1';
      appendInlineMarkdown(h, b.text);
      container.appendChild(h);
    } else if (b.type === 'h2') {
      const h = document.createElement('h3');
      h.className = 'ihs-print-h2';
      appendInlineMarkdown(h, b.text);
      container.appendChild(h);
    } else if (b.type === 'h3') {
      const h = document.createElement('h4');
      h.className = 'ihs-print-h3';
      appendInlineMarkdown(h, b.text);
      container.appendChild(h);
    } else if (b.type === 'quote') {
      const bq = document.createElement('blockquote');
      bq.className = 'ihs-print-quote';
      appendInlineMarkdown(bq, b.text);
      container.appendChild(bq);
    } else if (b.type === 'bullet') {
      const p = document.createElement('p');
      p.className = 'ihs-print-bullet';
      p.appendChild(document.createTextNode('• '));
      appendInlineMarkdown(p, b.text);
      container.appendChild(p);
    } else if (b.type === 'numbered') {
      const p = document.createElement('p');
      p.className = 'ihs-print-bullet';
      const num = document.createElement('strong');
      num.textContent = `${b.num} `;
      p.appendChild(num);
      appendInlineMarkdown(p, b.text);
      container.appendChild(p);
    } else if (b.type === 'divider') {
      container.appendChild(document.createElement('hr'));
    } else if (b.type === 'table') {
      const table = document.createElement('table');
      table.className = 'ihs-print-table';
      const thead = document.createElement('thead');
      const htr = document.createElement('tr');
      b.headers.forEach((h, i) => {
        const th = document.createElement('th');
        th.style.textAlign = b.alignments[i] || 'left';
        appendInlineMarkdown(th, h);
        htr.appendChild(th);
      });
      thead.appendChild(htr);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      for (const row of b.rows) {
        const tr = document.createElement('tr');
        row.forEach((cell, i) => {
          const td = document.createElement(i === 0 ? 'th' : 'td');
          td.style.textAlign = b.alignments[i] || 'left';
          appendInlineMarkdown(td, cell);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      container.appendChild(table);
    } else {
      const p = document.createElement('p');
      p.className = 'ihs-print-p';
      appendInlineMarkdown(p, b.text);
      container.appendChild(p);
    }
  }
}

/**
 * Generates a clean multi-page printable DOM root directly inside document.body and triggers window.print().
 * Avoids popup blockers on Safari/iOS PWA and prevents overflow-y:auto scroll containers from clipping to 1 page.
 */
export function printStudyDocument(doc: PrintableStudyDocument): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const existing = document.getElementById('ihs-print-root');
  if (existing) existing.remove();

  const root = document.createElement('div');
  root.id = 'ihs-print-root';

  const header = document.createElement('header');
  header.className = 'ihs-print-header';
  const brand = document.createElement('div');
  brand.className = 'ihs-print-brand';
  brand.textContent = `IHS Nexus 360 · Printed ${new Date().toLocaleDateString()}`;
  header.appendChild(brand);

  const titleEl = document.createElement('h1');
  titleEl.className = 'ihs-print-title';
  titleEl.textContent = doc.title;
  header.appendChild(titleEl);

  if (doc.subtitle) {
    const sub = document.createElement('p');
    sub.className = 'ihs-print-subtitle';
    sub.textContent = doc.subtitle;
    header.appendChild(sub);
  }
  root.appendChild(header);

  for (const sec of doc.sections) {
    const block = document.createElement('section');
    block.className = 'ihs-print-section';

    if ('heading' in sec && sec.heading) {
      const h = document.createElement('h2');
      h.className = 'ihs-print-section-heading';
      h.textContent = sec.heading;
      block.appendChild(h);
    }

    if (sec.kind === 'markdown') {
      renderMarkdownInto(block, sec.content);
    } else if (sec.kind === 'meta') {
      const dl = document.createElement('div');
      dl.className = 'ihs-print-meta';
      for (const item of sec.items) {
        if (!item.value) continue;
        const row = document.createElement('div');
        const lbl = document.createElement('strong');
        lbl.textContent = `${item.label}: `;
        row.appendChild(lbl);
        row.appendChild(document.createTextNode(item.value));
        dl.appendChild(row);
      }
      block.appendChild(dl);
    } else if (sec.kind === 'quote') {
      const bq = document.createElement('blockquote');
      bq.className = 'ihs-print-quote';
      bq.textContent = `"${sec.text}"`;
      if (sec.attribution) {
        const attr = document.createElement('div');
        attr.className = 'ihs-print-quote-attr';
        attr.textContent = `— ${sec.attribution}`;
        bq.appendChild(attr);
      }
      block.appendChild(bq);
    } else if (sec.kind === 'verses') {
      for (const v of sec.items) {
        const row = document.createElement('div');
        row.className = 'ihs-print-verse';
        const ref = document.createElement('strong');
        ref.className = 'ihs-print-verse-ref';
        ref.textContent = `${v.ref}  `;
        row.appendChild(ref);
        const span = document.createElement('span');
        span.textContent = v.text;
        row.appendChild(span);
        if (v.parallelText) {
          const par = document.createElement('div');
          par.className = 'ihs-print-verse-parallel';
          const plbl = document.createElement('strong');
          plbl.textContent = `${v.parallelLabel || 'Parallel'}: `;
          par.appendChild(plbl);
          par.appendChild(document.createTextNode(v.parallelText));
          row.appendChild(par);
        }
        block.appendChild(row);
      }
    } else if (sec.kind === 'list') {
      const ul = document.createElement('ul');
      ul.className = 'ihs-print-list';
      for (const item of sec.items) {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
      }
      block.appendChild(ul);
    } else if (sec.kind === 'chips') {
      const p = document.createElement('p');
      p.className = 'ihs-print-chips';
      p.textContent = sec.items.join(' · ');
      block.appendChild(p);
    }

    root.appendChild(block);
  }

  document.body.appendChild(root);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    root.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Fallback cleanup for browsers that don't reliably fire afterprint
  window.setTimeout(cleanup, 1500);
}
