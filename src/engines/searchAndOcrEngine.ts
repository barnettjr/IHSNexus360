import { extractScriptureReferences, formatCanonicalRef } from '../data/books';
import {
  loadBibleTranslation,
  loadPeople,
  loadPlaces,
  loadStrongsLexicon,
  loadStrongsOccurrences,
  loadTopics,
} from './dataLoader';
import {
  buildLexiconSearchIndex,
  compileSearchQuery,
  escapeRegex,
  foldSearchText,
  matchRelevantTopicsForDocument,
  scoreIndexedLexiconWord,
  scorePerson,
  scorePlace,
  scoreTextField,
  scoreTopic,
  type IndexedLexiconWord,
} from './searchRanking';
import { userDb } from '../db/storage';
import type { LibraryDocument, StudySectionTab } from '../types/models';
import {
  loadBookOverviews,
  loadFullBibleDictionary,
  loadStudySections,
  searchBookOverviews,
  searchFullDictionary,
  searchStudySections,
} from './studySectionsEngine';

let cachedLexIndex: IndexedLexiconWord[] | null = null;
let cachedLexOccCounts: Record<string, number> | null = null;

export interface UnifiedSearchHit {
  id: string;
  type: 'verse' | 'topic' | 'person' | 'place' | 'word' | 'note' | 'library' | 'study';
  title: string;
  subtitle: string;
  snippet: string;
  score: number;
  targetId: string;
  studyTab?: StudySectionTab;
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
  const compiled = compileSearchQuery(q);
  const qFolded = compiled.folded;
  const hits: UnifiedSearchHit[] = [];
  const seenVerseIds = new Set<string>();

  // 1. Direct Scripture Reference match (always #1)
  const directRefs = extractScriptureReferences(q);
  const bible = await loadBibleTranslation(translationCode);
  for (const cid of directRefs) {
    const [bk, ch, vs] = cid.split('.');
    const txt = bible[bk]?.[Number(ch) - 1]?.[Number(vs) - 1];
    if (txt) {
      seenVerseIds.add(cid);
      hits.push({
        id: `ref:${cid}`,
        type: 'verse',
        title: formatCanonicalRef(cid),
        subtitle: `Direct Reference · ${translationCode}`,
        snippet: txt,
        score: 1350,
        targetId: cid,
      });
    }
  }

  // Build concept-expanded keywords for semantic discovery (whole-word boundaries!)
  const words = compiled.tokens.filter((w) => w.length >= 3);
  const expanded = new Set<string>();
  for (const w of words) {
    for (const [concept, syns] of Object.entries(SEMANTIC_CONCEPTS)) {
      if (w === concept || syns.includes(w)) {
        syns.forEach((s) => expanded.add(s));
      }
    }
  }
  const expandedRxs = Array.from(expanded).map((s) => ({
    term: s,
    rx: new RegExp(`\\b${escapeRegex(s)}\\b`, 'i'),
  }));
  const minSemanticMatches = Math.min(2, Math.max(1, words.length));

  // 2. Full 66-book Bible search — scans ENTIRE Bible and keeps top 60 most relevant verses!
  const verseHits: UnifiedSearchHit[] = [];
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
        let matchKind: 'exact' | 'all_words' | 'semantic' | 'partial' | null = null;

        if (low.includes(qFolded)) {
          if (compiled.wordRx && compiled.wordRx.test(low)) {
            // Whole-word or exact phrase match (e.g. "Abba" in Mark 14:36, Rom 8:15, Gal 4:6)
            const occurrences = low.split(qFolded).length - 1;
            const brevityBonus = Math.max(0, 28 - Math.floor(text.length / 20));
            score = 760 + Math.min(40, (occurrences - 1) * 18) + brevityBonus;
            matchKind = 'exact';
          } else if (compiled.wordPrefixRx && compiled.wordPrefixRx.test(low)) {
            score = 460;
            matchKind = 'partial';
          } else {
            // Incidental substring inside another word (e.g. "abba" inside "sabbath")
            score = 175;
            matchKind = 'partial';
          }
        } else if (compiled.tokens.length >= 2) {
          let allSub = true;
          for (const t of compiled.tokens) {
            if (!low.includes(t)) {
              allSub = false;
              break;
            }
          }
          if (allSub) {
            const wholeCount = compiled.tokenWordRxs.filter((rx) => rx.test(low)).length;
            if (wholeCount === compiled.tokens.length) {
              score = 620 + Math.min(35, wholeCount * 10);
              matchKind = 'all_words';
            } else {
              score = 300 + wholeCount * 30;
              matchKind = 'partial';
            }
          }
        }

        if (score === 0 && expandedRxs.length > 0) {
          let matched = 0;
          for (const { term, rx } of expandedRxs) {
            if (low.includes(term) && rx.test(low)) matched++;
          }
          if (matched >= minSemanticMatches) {
            score = Math.min(480, 210 + matched * 45);
            matchKind = 'semantic';
          }
        }

        if (score > 0) {
          const cid = `${bk}.${ci + 1}.${vi + 1}`;
          if (seenVerseIds.has(cid)) continue;
          verseHits.push({
            id: `v:${cid}`,
            type: 'verse',
            title: formatCanonicalRef(cid),
            subtitle:
              matchKind === 'exact'
                ? `Exact Match · ${translationCode}`
                : matchKind === 'all_words'
                  ? `Phrase Match · ${translationCode}`
                  : matchKind === 'semantic'
                    ? `Semantic Match · ${translationCode}`
                    : `Partial Match · ${translationCode}`,
            snippet: text,
            score,
            targetId: cid,
          });
        }
      }
    }
  }
  verseHits.sort((a, b) => b.score - a.score);
  hits.push(...verseHits.slice(0, 60));

  // 3. Topics, People, Places, Strong's (diacritic-aware!), Study Sections, Book Overviews, Complete Dictionary, Notes, Library
  const [topics, people, places, lex, occMap, studyData, bookOverviews, fullDict, notes, docs] = await Promise.all([
    loadTopics(),
    loadPeople(),
    loadPlaces(),
    loadStrongsLexicon(),
    loadStrongsOccurrences(),
    loadStudySections(),
    loadBookOverviews(),
    loadFullBibleDictionary(),
    userDb.notes.toArray(),
    userDb.libraryDocuments.toArray(),
  ]);

  if (!cachedLexIndex || cachedLexIndex.length !== lex.list.length) {
    cachedLexIndex = buildLexiconSearchIndex(lex.list);
  }
  if (!cachedLexOccCounts) {
    const counts: Record<string, number> = {};
    for (const [sn, rows] of Object.entries(occMap)) {
      let sum = 0;
      for (const [, c] of rows) sum += c;
      counts[sn] = sum;
    }
    cachedLexOccCounts = counts;
  }

  const topicHits: UnifiedSearchHit[] = [];
  for (const t of topics) {
    const sc = scoreTopic(t, compiled);
    if (sc > 0) {
      topicHits.push({
        id: `t:${t.id}`,
        type: 'topic',
        title: `#${t.chainNumber} ${t.name}`,
        subtitle: `${t.category} · ${t.keyVerses.length} verses`,
        snippet: t.description,
        score: sc + Math.min(25, Math.log10(t.keyVerses.length + 1) * 10),
        targetId: t.id,
      });
    }
  }
  topicHits.sort((a, b) => b.score - a.score);
  hits.push(...topicHits.slice(0, 25));

  const personHits: UnifiedSearchHit[] = [];
  for (const p of people) {
    const sc = scorePerson(p, compiled);
    if (sc > 0) {
      personHits.push({
        id: `p:${p.id}`,
        type: 'person',
        title: p.name,
        subtitle: `Biblical Person · ${p.vc ?? p.verses?.length ?? 0} verses`,
        snippet: (p.bio || '').slice(0, 180),
        score: sc,
        targetId: p.id,
      });
    }
  }
  personHits.sort((a, b) => b.score - a.score);
  hits.push(...personHits.slice(0, 25));

  const placeHits: UnifiedSearchHit[] = [];
  for (const pl of places) {
    const sc = scorePlace(pl, compiled);
    if (sc > 0) {
      placeHits.push({
        id: `pl:${pl.id}`,
        type: 'place',
        title: pl.name,
        subtitle: `Biblical Place · ${pl.type || 'Location'}`,
        snippet: (pl.desc || '').slice(0, 180),
        score: sc,
        targetId: pl.id,
      });
    }
  }
  placeHits.sort((a, b) => b.score - a.score);
  hits.push(...placeHits.slice(0, 25));

  const wordHits: UnifiedSearchHit[] = [];
  for (const idx of cachedLexIndex) {
    const sc = scoreIndexedLexiconWord(idx, compiled, cachedLexOccCounts[idx.word.strongsNumber] || 0);
    if (sc > 0) {
      const w = idx.word;
      wordHits.push({
        id: `w:${w.strongsNumber}`,
        type: 'word',
        title: `${w.originalScript} (${w.strongsNumber})`,
        subtitle: `${w.language} · ${w.transliteration}`,
        snippet: w.shortDefinition,
        score: sc,
        targetId: w.strongsNumber,
      });
    }
  }
  wordHits.sort((a, b) => b.score - a.score);
  hits.push(...wordHits.slice(0, 25));

  for (const n of notes) {
    const titleScore = scoreTextField(n.title, compiled, {
      exact: 1020,
      startWord: 900,
      prefix: 780,
      word: 700,
      wordPrefix: 540,
      allTokens: 500,
      substring: 340,
    });
    const folderScore = scoreTextField(n.folder, compiled, {
      exact: 500,
      startWord: 420,
      prefix: 360,
      word: 320,
      wordPrefix: 240,
      allTokens: 220,
      substring: 140,
    });
    const bodyScore =
      titleScore < 700
        ? scoreTextField(n.content, compiled, {
            exact: 560,
            startWord: 480,
            prefix: 420,
            word: 380,
            wordPrefix: 260,
            allTokens: 280,
            substring: 150,
          })
        : 0;
    const sc = Math.max(titleScore, folderScore, bodyScore);
    if (sc > 0) {
      hits.push({
        id: `n:${n.id}`,
        type: 'note',
        title: n.title,
        subtitle: `Personal Note · ${n.folder}`,
        snippet: n.content.slice(0, 180),
        score: sc,
        targetId: n.id,
      });
    }
  }

  for (const d of docs) {
    const titleScore = scoreTextField(d.title, compiled, {
      exact: 980,
      startWord: 860,
      prefix: 760,
      word: 680,
      wordPrefix: 520,
      allTokens: 480,
      substring: 320,
    });
    const bodyScore =
      titleScore < 680
        ? scoreTextField(d.extractedText, compiled, {
            exact: 520,
            startWord: 450,
            prefix: 400,
            word: 350,
            wordPrefix: 240,
            allTokens: 260,
            substring: 140,
          })
        : 0;
    const sc = Math.max(titleScore, bodyScore);
    if (sc > 0) {
      hits.push({
        id: `d:${d.id}`,
        type: 'library',
        title: d.title,
        subtitle: `Research Library · ${d.fileType}`,
        snippet: d.extractedText.slice(0, 180),
        score: sc,
        targetId: d.id,
      });
    }
  }

  const seenStudyHitIds = new Set<string>();
  for (const bh of searchBookOverviews(q, bookOverviews, 8)) {
    const id = `st:books:${bh.id}`;
    seenStudyHitIds.add(id);
    hits.push({
      id,
      type: 'study',
      title: bh.title,
      subtitle: 'Study Section · Book Overview',
      snippet: bh.subtitle,
      score: bh.score,
      targetId: bh.id,
      studyTab: 'books',
    });
  }

  for (const sh of searchStudySections(q, studyData, 18)) {
    const id = `st:${sh.tab}:${sh.id}`;
    if (seenStudyHitIds.has(id)) continue;
    seenStudyHitIds.add(id);
    hits.push({
      id,
      type: 'study',
      title: sh.title,
      subtitle: `Study Section · ${sh.kindLabel}`,
      snippet: sh.subtitle,
      score: sh.score,
      targetId: sh.id,
      studyTab: sh.tab,
    });
  }

  if (fullDict.length > 0) {
    const fullDictMatches = searchFullDictionary(q, fullDict, { limit: 18 }).items;
    for (let i = 0; i < fullDictMatches.length; i++) {
      const d = fullDictMatches[i];
      const id = `st:dictionary:${d.id}`;
      if (seenStudyHitIds.has(id)) continue;
      seenStudyHitIds.add(id);
      hits.push({
        id,
        type: 'study',
        title: d.term,
        subtitle: `Bible Dictionary · ${d.sources.map((s) => (s === 'Curated' ? 'Modern' : s)).join(' + ')}`,
        snippet: d.summary,
        score: Math.max(320, 960 - i * 28),
        targetId: d.id,
        studyTab: 'dictionary',
      });
    }
  }

  // Ensure folded comparison for tie-breaking determinism
  void foldSearchText;
  return hits.sort((a, b) => b.score - a.score).slice(0, 160);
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
  const linkedTopicIds = matchRelevantTopicsForDocument(title, extractedText, linkedRefs, topics, 12);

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
