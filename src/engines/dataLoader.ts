import type {
  BiblicalEvent,
  BiblicalPerson,
  BiblicalPlace,
  BiblicalTopic,
  CommentaryEntry,
  DailyDevotional,
  InterlinearWord,
  LexiconWord,
  ScriptureConnection,
  SermonItem,
} from '../types/models';
import { formatCanonicalRef } from '../data/books';
import { userDb } from '../db/storage';

export type BibleTextData = Record<string, string[][]>;

const bibleCache = new Map<string, BibleTextData>();
const commentaryBookCache = new Map<string, Record<string, CommentaryEntry[]>>();
const interlinearBookCache = new Map<string, Record<string, [string, string, string, string, string][]>>();

let strongsCache: LexiconWord[] | null = null;
let strongsMapCache: Map<string, LexiconWord> | null = null;
let strongsOccCache: Record<string, [string, number][]> | null = null;
let topicsCache: BiblicalTopic[] | null = null;
let peopleCache: BiblicalPerson[] | null = null;
let placesCache: BiblicalPlace[] | null = null;
let timelineCache: BiblicalEvent[] | null = null;
let crossRefsCache: Record<string, string[]> | null = null;
let curatedConnsCache: ScriptureConnection[] | null = null;
let devotionalsCache: Record<string, DailyDevotional> | null = null;
let sermonsCache: SermonItem[] | null = null;
const sermonTranscriptBucketCache = new Map<number, Record<string, string>>();

async function fetchJson<T>(relativePath: string): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 18000);
  try {
    const res = await fetch(`./data/${relativePath}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`Failed to load ./data/${relativePath} (${res.status})`);
    return (await res.json()) as T;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function loadBibleTranslation(code: string): Promise<BibleTextData> {
  const upper = code.toUpperCase();
  if (bibleCache.has(upper)) return bibleCache.get(upper)!;

  const builtIns: Record<string, string> = {
    KJV: 'kjv.json',
    BSB: 'bsb.json',
    WEB: 'web.json',
    ASV: 'asv.json',
    LSV: 'lsv.json',
  };

  if (builtIns[upper]) {
    const data = await fetchJson<BibleTextData>(builtIns[upper]);
    bibleCache.set(upper, data);
    return data;
  }

  const custom = await userDb.customTranslations.get(upper);
  if (custom) {
    bibleCache.set(upper, custom.data);
    return custom.data;
  }

  return loadBibleTranslation('KJV');
}

export function getVerseTextSync(translationCode: string, canonicalId: string): string {
  const data = bibleCache.get(translationCode.toUpperCase()) || bibleCache.get('KJV');
  if (!data) return '';
  const [bookId, chStr, vsStr] = canonicalId.split('.');
  const ch = Number(chStr);
  const vs = Number(vsStr);
  return data[bookId]?.[ch - 1]?.[vs - 1] ?? '';
}

export async function loadStrongsLexicon(): Promise<{ list: LexiconWord[]; map: Map<string, LexiconWord> }> {
  if (strongsCache && strongsMapCache) return { list: strongsCache, map: strongsMapCache };
  const raw = await fetchJson<Array<{ s: string; l: string; w: string; x: string; p: string; d: string; f: string; r?: string }>>('strongs.json');
  const list: LexiconWord[] = raw.map((item) => ({
    strongsNumber: item.s,
    language: item.l,
    originalScript: item.w,
    transliteration: item.x,
    pronunciation: item.p || '',
    shortDefinition: item.d || '',
    fullDefinition: item.f || '',
    rootWord: item.r || '',
    source: "Strong's Exhaustive Lexicon (Public Domain)",
  }));
  const map = new Map<string, LexiconWord>(list.map((w) => [w.strongsNumber, w]));
  strongsCache = list;
  strongsMapCache = map;
  return { list, map };
}

export async function loadStrongsOccurrences(): Promise<Record<string, [string, number][]>> {
  if (strongsOccCache) return strongsOccCache;
  strongsOccCache = await fetchJson<Record<string, [string, number][]>>('strongs_occurrences.json');
  return strongsOccCache;
}

export async function loadStepBibleInterlinear(canonicalId: string): Promise<InterlinearWord[]> {
  const bookId = canonicalId.split('.')[0];
  if (!bookId) return [];
  let bookMap = interlinearBookCache.get(bookId);
  if (!bookMap) {
    try {
      bookMap = await fetchJson<Record<string, [string, string, string, string, string][]>>(`interlinear/${bookId}.json`);
      interlinearBookCache.set(bookId, bookMap);
    } catch {
      return [];
    }
  }
  const rawTokens = bookMap[canonicalId] || [];
  const { map } = await loadStrongsLexicon();
  return rawTokens.map((t, idx) => {
    const [orig, translit, gloss, strongs, morph] = t;
    const baseLex = strongs ? map.get(strongs) : undefined;
    const hydratedLex: LexiconWord | undefined = baseLex
      ? { ...baseLex, partOfSpeech: morph, source: 'STEPBible TAGNT/TAHOT (CC BY 4.0) · Strong\'s Lexicon' }
      : strongs
        ? {
            strongsNumber: strongs,
            language: strongs.startsWith('G') ? 'Greek' : 'Hebrew',
            originalScript: orig,
            transliteration: translit,
            pronunciation: '',
            shortDefinition: gloss || orig,
            fullDefinition: gloss || orig,
            rootWord: '',
            partOfSpeech: morph,
            source: 'STEPBible TAGNT/TAHOT (CC BY 4.0)',
          }
        : undefined;
    return {
      id: `${canonicalId}#${idx + 1}`,
      wordIndex: idx + 1,
      originalWord: orig,
      transliteration: translit,
      englishGloss: gloss,
      strongsNumber: strongs,
      morphology: morph,
      lexicon: hydratedLex,
    };
  });
}

export async function loadCommentariesForVerse(canonicalId: string): Promise<CommentaryEntry[]> {
  const [bookId, chStr] = canonicalId.split('.');
  if (!bookId) return [];
  let bookMap = commentaryBookCache.get(bookId);
  if (!bookMap) {
    try {
      bookMap = await fetchJson<Record<string, CommentaryEntry[]>>(`commentaries/${bookId}.json`);
      commentaryBookCache.set(bookId, bookMap);
    } catch {
      return [];
    }
  }
  const exact = bookMap[canonicalId] || [];
  const chapterIntro = bookMap[`${bookId}.${chStr}.0`] || [];
  return exact.length > 0 ? exact : chapterIntro;
}

export async function loadTopics(): Promise<BiblicalTopic[]> {
  if (!topicsCache) {
    topicsCache = await fetchJson<BiblicalTopic[]>('topics.json');
  }
  const custom = await userDb.customTopics.toArray();
  const byId = new Map<string, BiblicalTopic>();
  for (const t of topicsCache) byId.set(t.id, t);
  for (const c of custom) byId.set(c.id, c);
  return Array.from(byId.values()).sort((a, b) => a.chainNumber - b.chainNumber);
}

export async function loadPeople(): Promise<BiblicalPerson[]> {
  if (!peopleCache) peopleCache = await fetchJson<BiblicalPerson[]>('people.json');
  return peopleCache;
}

export async function loadPlaces(): Promise<BiblicalPlace[]> {
  if (!placesCache) placesCache = await fetchJson<BiblicalPlace[]>('places.json');
  return placesCache;
}

export async function loadTimelineEvents(): Promise<BiblicalEvent[]> {
  if (!timelineCache) timelineCache = await fetchJson<BiblicalEvent[]>('timeline.json');
  const custom = await userDb.customTimelineEvents.toArray();
  return [...timelineCache, ...custom].sort((a, b) => a.yearNumeric - b.yearNumeric || a.title.localeCompare(b.title));
}

export async function loadCrossRefs(): Promise<Record<string, string[]>> {
  if (!crossRefsCache) crossRefsCache = await fetchJson<Record<string, string[]>>('cross_refs.json');
  return crossRefsCache;
}

export async function loadCuratedConnections(): Promise<ScriptureConnection[]> {
  if (!curatedConnsCache) {
    const raw = await fetchJson<Array<Omit<ScriptureConnection, 'otherRef' | 'otherLabel'>>>('curated_connections.json');
    curatedConnsCache = raw.map((c) => ({
      ...c,
      otherRef: c.targetRef,
      otherLabel: formatCanonicalRef(c.targetRef),
    }));
  }
  return curatedConnsCache;
}

export async function getConnectionsForVerse(canonicalId: string): Promise<ScriptureConnection[]> {
  const [curated, xrefs, customConns] = await Promise.all([
    loadCuratedConnections(),
    loadCrossRefs(),
    userDb.customConnections.where('sourceRef').equals(canonicalId).or('targetRef').equals(canonicalId).toArray(),
  ]);

  const out: ScriptureConnection[] = [];
  const seen = new Set<string>();

  for (const c of [...curated, ...customConns]) {
    if (c.sourceRef === canonicalId || c.targetRef === canonicalId) {
      const other = c.sourceRef === canonicalId ? c.targetRef : c.sourceRef;
      const key = `${other}:${c.relationshipType}`;
      if (other === canonicalId || seen.has(key)) continue;
      seen.add(key);
      out.push({ ...c, otherRef: other, otherLabel: formatCanonicalRef(other) });
    }
  }

  for (const target of xrefs[canonicalId] || []) {
    const key = `${target}:cross_reference`;
    if (target === canonicalId || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `tsk-${canonicalId}-${target}`,
      sourceRef: canonicalId,
      targetRef: target,
      otherRef: target,
      otherLabel: formatCanonicalRef(target),
      relationshipType: 'cross_reference',
      category: 'direct',
      explanation: `Treasury of Scripture Knowledge cross-reference linking ${formatCanonicalRef(canonicalId)} and ${formatCanonicalRef(target)}.`,
      supportingEvidence: `${formatCanonicalRef(canonicalId)} ↔ ${formatCanonicalRef(target)}`,
      sourceDataset: 'TSK-OpenBible',
      confidence: 'strong_textual',
    });
  }

  return out;
}

export async function loadDevotionals(): Promise<Record<string, DailyDevotional>> {
  if (!devotionalsCache) {
    const raw = await fetchJson<Record<string, Omit<DailyDevotional, 'key'>>>('devotionals.json');
    devotionalsCache = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, { key: k, ...v }]));
  }
  return devotionalsCache;
}

export async function loadSermons(): Promise<SermonItem[]> {
  if (!sermonsCache) {
    try {
      sermonsCache = await fetchJson<SermonItem[]>('sermons.json');
    } catch {
      sermonsCache = [];
    }
  }
  return sermonsCache;
}

export async function loadSermonTranscript(sermonId: string, bucket?: number): Promise<string> {
  if (bucket === undefined || bucket === null) return '';
  let bMap = sermonTranscriptBucketCache.get(bucket);
  if (!bMap) {
    try {
      bMap = await fetchJson<Record<string, string>>(`sermon_transcripts/${bucket}.json`);
      sermonTranscriptBucketCache.set(bucket, bMap);
    } catch {
      return '';
    }
  }
  return bMap[sermonId] || '';
}

export async function findVersesMentioningName(
  translationCode: string,
  name: string,
  limit = 30
): Promise<Array<{ cid: string; text: string }>> {
  const clean = name.split('(')[0].trim();
  if (clean.length < 2) return [];
  const bible = await loadBibleTranslation(translationCode);
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`\\b${escaped}\\b`, 'i');
  const out: Array<{ cid: string; text: string }> = [];
  for (const [bk, chaps] of Object.entries(bible)) {
    if (!Array.isArray(chaps)) continue;
    for (let ci = 0; ci < chaps.length; ci++) {
      const vsArr = chaps[ci];
      if (!Array.isArray(vsArr)) continue;
      for (let vi = 0; vi < vsArr.length; vi++) {
        const text = vsArr[vi];
        if (typeof text === 'string' && rx.test(text)) {
          out.push({ cid: `${bk}.${ci + 1}.${vi + 1}`, text });
          if (out.length >= limit) return out;
        }
      }
    }
  }
  return out;
}
