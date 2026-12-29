import { extractScriptureReferences, formatCanonicalRef } from '../data/books';
import {
  loadBibleTranslation,
  loadPeople,
  loadPlaces,
  loadStrongsLexicon,
  loadTopics,
} from './dataLoader';
import { userDb } from '../db/storage';
import type { LibraryDocument } from '../types/models';

export interface UnifiedSearchHit {
  id: string;
  type: 'verse' | 'topic' | 'person' | 'place' | 'word' | 'note' | 'library';
  title: string;
  subtitle: string;
  snippet: string;
  score: number;
  targetId: string;
}

// Local semantic concept expansion (zero cloud AI!)
const SEMANTIC_CONCEPTS: Record<string, string[]> = {
  faithfulness: ['faithful', 'steadfast', 'covenant', 'mercy', 'endureth', 'lovingkindness', 'promise'],
  grace: ['grace', 'mercy', 'favor', 'favour', 'kindness', 'gift', 'unmerited', 'forgiveness'],
  salvation: ['save', 'saved', 'salvation', 'redeem', 'redemption', 'deliver', 'ransom', 'atonement'],
  forgiveness: ['forgive', 'forgiven', 'pardon', 'blotted', 'mercy', 'transgression', 'cleanse'],
  creation: ['beginning', 'created', 'heavens', 'earth', 'formed', 'made', 'word', 'light'],
  anxiety: ['anxious', 'fear', 'troubled', 'peace', 'worry', 'care', 'rest', 'comfort'],
  prayer: ['pray', 'prayer', 'supplication', 'intercession', 'ask', 'knock', 'seek', 'cry'],
  wisdom: ['wisdom', 'understanding', 'knowledge', 'discernment', 'counsel', 'prudence'],
  resurrection: ['risen', 'resurrection', 'raised', 'alive', 'firstfruits', 'empty', 'tomb'],
};

export async function runUnifiedLocalSearch(query: string, translationCode: string): Promise<UnifiedSearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  const qLow = q.toLowerCase();
  const hits: UnifiedSearchHit[] = [];

  // 1. Direct Scripture Reference match
  const directRefs = extractScriptureReferences(q);
  const bible = await loadBibleTranslation(translationCode);
  for (const cid of directRefs) {
    const [bk, ch, vs] = cid.split('.');
    const txt = bible[bk]?.[Number(ch) - 1]?.[Number(vs) - 1];
    if (txt) {
      hits.push({
        id: `ref:${cid}`,
        type: 'verse',
        title: formatCanonicalRef(cid),
        subtitle: `Direct Reference · ${translationCode}`,
        snippet: txt,
        score: 1000,
        targetId: cid,
      });
    }
  }

  // Build concept-expanded keywords for semantic discovery
  const words = qLow.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const expanded = new Set<string>(words);
  for (const w of words) {
    for (const [concept, syns] of Object.entries(SEMANTIC_CONCEPTS)) {
      if (w.includes(concept) || syns.includes(w)) {
        syns.forEach((s) => expanded.add(s));
      }
    }
  }
  const expandedArr = Array.from(expanded);

  // 2. Full Bible exact & semantic search
  let verseCount = 0;
  for (const [bk, chaps] of Object.entries(bible)) {
    if (!Array.isArray(chaps)) continue;
    for (let ci = 0; ci < chaps.length; ci++) {
      const verses = chaps[ci];
      if (!Array.isArray(verses)) continue;
      for (let vi = 0; vi < verses.length; vi++) {
        const text = verses[vi];
        if (typeof text !== 'string') continue;
        const low = text.toLowerCase();
        let score = 0;
        if (low.includes(qLow)) {
          score = 500;
        } else if (expandedArr.length > 0) {
          let matched = 0;
          for (const term of expandedArr) {
            if (low.includes(term)) matched++;
          }
          if (matched >= Math.min(2, expandedArr.length)) {
            score = 120 + matched * 35;
          }
        }
        if (score > 0) {
          const cid = `${bk}.${ci + 1}.${vi + 1}`;
          hits.push({
            id: `v:${cid}`,
            type: 'verse',
            title: formatCanonicalRef(cid),
            subtitle: score >= 500 ? `Exact Match · ${translationCode}` : `Semantic Match · ${translationCode}`,
            snippet: text,
            score,
            targetId: cid,
          });
          verseCount++;
          if (verseCount >= 60) break;
        }
      }
      if (verseCount >= 60) break;
    }
    if (verseCount >= 60) break;
  }

  // 3. Topics, People, Places, Strong's, Notes, Library
  const [topics, people, places, lex, notes, docs] = await Promise.all([
    loadTopics(),
    loadPeople(),
    loadPlaces(),
    loadStrongsLexicon(),
    userDb.notes.toArray(),
    userDb.libraryDocuments.toArray(),
  ]);

  for (const t of topics) {
    const nl = t.name.toLowerCase();
    if (nl === qLow || nl.includes(qLow) || t.description.toLowerCase().includes(qLow)) {
      hits.push({
        id: `t:${t.id}`,
        type: 'topic',
        title: `#${t.chainNumber} ${t.name}`,
        subtitle: `${t.category} · ${t.keyVerses.length} verses`,
        snippet: t.description,
        score: nl === qLow ? 950 : nl.startsWith(qLow) ? 620 : nl.includes(qLow) ? 400 : 180,
        targetId: t.id,
      });
    }
  }

  for (const p of people) {
    const nl = p.name.toLowerCase();
    const alts = p.alt || [];
    if (nl === qLow || nl.includes(qLow) || alts.some((a) => a.toLowerCase().includes(qLow))) {
      hits.push({
        id: `p:${p.id}`,
        type: 'person',
        title: p.name,
        subtitle: `Biblical Person · ${p.vc ?? p.verses?.length ?? 0} verses`,
        snippet: (p.bio || '').slice(0, 180),
        score: nl === qLow ? 900 : nl.startsWith(qLow) ? 550 : 280,
        targetId: p.id,
      });
    }
  }

  for (const pl of places) {
    const nl = pl.name.toLowerCase();
    if (nl === qLow || nl.includes(qLow)) {
      hits.push({
        id: `pl:${pl.id}`,
        type: 'place',
        title: pl.name,
        subtitle: `Biblical Place · ${pl.type || 'Location'}`,
        snippet: (pl.desc || '').slice(0, 180),
        score: nl === qLow ? 880 : nl.startsWith(qLow) ? 520 : 260,
        targetId: pl.id,
      });
    }
  }

  for (const w of lex.list) {
    if (
      w.strongsNumber.toLowerCase() === qLow ||
      w.transliteration.toLowerCase().includes(qLow) ||
      w.shortDefinition.toLowerCase().includes(qLow)
    ) {
      hits.push({
        id: `w:${w.strongsNumber}`,
        type: 'word',
        title: `${w.originalScript} (${w.strongsNumber})`,
        subtitle: `${w.language} · ${w.transliteration}`,
        snippet: w.shortDefinition,
        score: w.strongsNumber.toLowerCase() === qLow ? 960 : 240,
        targetId: w.strongsNumber,
      });
    }
  }

  for (const n of notes) {
    if (n.title.toLowerCase().includes(qLow) || n.content.toLowerCase().includes(qLow)) {
      hits.push({
        id: `n:${n.id}`,
        type: 'note',
        title: n.title,
        subtitle: `Personal Note · ${n.folder}`,
        snippet: n.content.slice(0, 180),
        score: n.title.toLowerCase().includes(qLow) ? 700 : 320,
        targetId: n.id,
      });
    }
  }

  for (const d of docs) {
    if (d.title.toLowerCase().includes(qLow) || d.extractedText.toLowerCase().includes(qLow)) {
      hits.push({
        id: `d:${d.id}`,
        type: 'library',
        title: d.title,
        subtitle: `Research Library · ${d.fileType}`,
        snippet: d.extractedText.slice(0, 180),
        score: d.title.toLowerCase().includes(qLow) ? 680 : 300,
        targetId: d.id,
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, 100);
}

/**
 * 100% Local Browser Document Ingestion (TXT / MD / HTML / JSON / Image OCR via Tesseract.js WASM)
 */
export async function ingestLocalBrowserDocument(
  file: File,
  onProgress?: (pct: number, msg: string) => void
): Promise<LibraryDocument> {
  const ext = (file.name.split('.').pop() || 'txt').toUpperCase();
  const title = file.name.replace(/\.[^.]+$/, '');
  let extractedText = '';
  let pageCount = 1;
  let ocrUsed = false;

  onProgress?.(0.2, `Reading ${file.name} locally in browser...`);

  if (file.type.startsWith('image/') || ['PNG', 'JPG', 'JPEG', 'WEBP', 'BMP'].includes(ext)) {
    ocrUsed = true;
    onProgress?.(0.35, `Running local in-browser OCR (Tesseract.js WASM) on ${file.name}...`);
    try {
      const tesseractUrl = 'https://esm.run/tesseract.js';
      const tesseractMod = (await import(/* @vite-ignore */ tesseractUrl)) as {
        recognize: (img: File, lang: string, opts?: { logger?: (m: { progress?: number; status?: string }) => void }) => Promise<{ data: { text: string } }>;
      };
      const res = await tesseractMod.recognize(file, 'eng', {
        logger: (m) => onProgress?.(0.35 + (m.progress || 0) * 0.5, m.status || 'Recognizing text locally...'),
      });
      extractedText = res.data.text || '';
    } catch {
      extractedText = `[Image uploaded: ${file.name}. Local Tesseract.js OCR requires initial WASM download on first use.]`;
    }
  } else if (ext === 'PDF' || file.type === 'application/pdf') {
    onProgress?.(0.35, `Extracting PDF text locally (${file.name})...`);
    try {
      const pdfjsUrl = 'https://esm.run/pdfjs-dist';
      const pdfjs = (await import(/* @vite-ignore */ pdfjsUrl)) as {
        GlobalWorkerOptions: { workerSrc: string };
        getDocument: (src: { data: ArrayBuffer }) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: Array<{ str?: string }> }> }> }> };
      };
      pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4/build/pdf.worker.min.mjs';
      const buf = await file.arrayBuffer();
      const pdf = await pdfjs.getDocument({ data: buf }).promise;
      pageCount = pdf.numPages;
      const pages: string[] = [];
      for (let p = 1; p <= Math.min(pdf.numPages, 80); p++) {
        onProgress?.(0.35 + (p / Math.min(pdf.numPages, 80)) * 0.45, `Extracting page ${p} of ${pdf.numPages}...`);
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        pages.push(content.items.map((it) => it.str || '').join(' '));
      }
      extractedText = pages.join('\n\n');
    } catch {
      extractedText = await file.text().catch(() => '');
    }
  } else {
    const raw = await file.text();
    if (ext === 'HTML' || ext === 'HTM') {
      const doc = new DOMParser().parseFromString(raw, 'text/html');
      extractedText = doc.body.textContent || raw;
    } else {
      extractedText = raw;
    }
  }

  onProgress?.(0.88, 'Auto-linking Scripture references & Thompson Chain topics...');
  const linkedRefs = extractScriptureReferences(extractedText);
  const topics = await loadTopics();
  const refSet = new Set(linkedRefs);
  const lowText = `${title}\n${extractedText}`.toLowerCase();
  const linkedTopicIds = topics
    .filter((t) => {
      if (refSet.size > 0 && t.keyVerses.some((v) => refSet.has(v))) return true;
      return t.name.length >= 5 && lowText.includes(t.name.toLowerCase());
    })
    .slice(0, 15)
    .map((t) => t.id);

  const doc: LibraryDocument = {
    id: `doc-${crypto.randomUUID().slice(0, 8)}`,
    title,
    fileName: file.name,
    fileType: ext,
    pageCount,
    ocrUsed,
    extractedText: extractedText.trim(),
    linkedRefs,
    linkedTopicIds,
    createdAt: new Date().toISOString(),
  };
  await userDb.libraryDocuments.put(doc);
  return doc;
}
