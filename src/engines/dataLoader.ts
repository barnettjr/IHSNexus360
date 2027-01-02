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
let reverseCrossRefsCache: Map<string, string[]> | null = null;
let curatedConnsCache: ScriptureConnection[] | null = null;
let devotionalsCache: Record<string, DailyDevotional> | null = null;
let sermonsCache: SermonItem[] | null = null;
let offlineSermonsByIdCache: Map<string, SermonItem> | null = null;
let sermonsSpeakerCountCache = 0;
let sermonsTopicCountCache = 0;
const sermonTranscriptBucketCache = new Map<number, Record<string, string>>();

const DATA_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

async function fetchJson<T>(relativePath: string): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 18000);
  try {
    const sep = relativePath.includes('?') ? '&' : '?';
    const res = await fetch(`./data/${relativePath}${sep}v=${encodeURIComponent(DATA_VERSION)}`, {
      signal: controller.signal,
    });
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

export function buildReverseCrossRefMap(xrefs: Record<string, string[]>): Map<string, string[]> {
  const rev = new Map<string, string[]>();
  for (const [src, targets] of Object.entries(xrefs)) {
    if (!Array.isArray(targets)) continue;
    for (const tgt of targets) {
      if (!tgt || tgt === src) continue;
      let list = rev.get(tgt);
      if (!list) {
        list = [];
        rev.set(tgt, list);
      }
      list.push(src);
    }
  }
  return rev;
}

export async function loadCrossRefs(): Promise<Record<string, string[]>> {
  if (!crossRefsCache) crossRefsCache = await fetchJson<Record<string, string[]>>('cross_refs.json');
  return crossRefsCache;
}

export async function loadReverseCrossRefs(): Promise<Map<string, string[]>> {
  if (!reverseCrossRefsCache) {
    const xrefs = await loadCrossRefs();
    reverseCrossRefsCache = buildReverseCrossRefMap(xrefs);
  }
  return reverseCrossRefsCache;
}

export function getBidirectionalTskRefs(
  canonicalId: string,
  xrefs: Record<string, string[]>,
  reverseMap: Map<string, string[]>
): Array<{ ref: string; direction: 'outgoing' | 'incoming' | 'mutual' }> {
  const outgoing = xrefs[canonicalId] || [];
  const incoming = reverseMap.get(canonicalId) || [];
  const outSet = new Set(outgoing);
  const inSet = new Set(incoming);
  const seen = new Set<string>();
  const result: Array<{ ref: string; direction: 'outgoing' | 'incoming' | 'mutual' }> = [];

  // Mutual cross-references first (strongest bidirectional biblical anchors!), then outgoing, then incoming
  for (const r of outgoing) {
    if (r === canonicalId || seen.has(r)) continue;
    if (inSet.has(r)) {
      seen.add(r);
      result.push({ ref: r, direction: 'mutual' });
    }
  }
  for (const r of outgoing) {
    if (r === canonicalId || seen.has(r)) continue;
    seen.add(r);
    result.push({ ref: r, direction: 'outgoing' });
  }
  for (const r of incoming) {
    if (r === canonicalId || seen.has(r)) continue;
    if (!outSet.has(r)) {
      seen.add(r);
      result.push({ ref: r, direction: 'incoming' });
    }
  }
  return result;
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

const CANONICAL_VERSE_RX = /^[1-3]?[A-Z]{2,3}\.\d+\.\d+$/;

export async function getConnectionsForVerse(canonicalId: string): Promise<ScriptureConnection[]> {
  const [curated, xrefs, revMap, customConns] = await Promise.all([
    loadCuratedConnections(),
    loadCrossRefs(),
    loadReverseCrossRefs(),
    userDb.customConnections.where('sourceRef').equals(canonicalId).or('targetRef').equals(canonicalId).toArray(),
  ]);

  const out: ScriptureConnection[] = [];
  const seen = new Set<string>();
  const seenVerses = new Set<string>();

  for (const c of [...customConns, ...curated]) {
    if (c.sourceRef === canonicalId || c.targetRef === canonicalId) {
      const other = c.sourceRef === canonicalId ? c.targetRef : c.sourceRef;
      // Ignore general typed graph edges (e.g. "topic:t-12") in pure verse-to-verse lists
      if (!CANONICAL_VERSE_RX.test(other)) continue;
      const key = `${other}:${c.relationshipType}`;
      if (other === canonicalId || seen.has(key)) continue;
      seen.add(key);
      seenVerses.add(other);
      out.push({ ...c, otherRef: other, otherLabel: formatCanonicalRef(other) });
    }
  }

  for (const { ref: target, direction } of getBidirectionalTskRefs(canonicalId, xrefs, revMap)) {
    if (target === canonicalId || seenVerses.has(target)) continue;
    seenVerses.add(target);
    const relLabel =
      direction === 'mutual'
        ? 'mutual_cross_reference'
        : direction === 'incoming'
          ? 'reverse_cross_reference'
          : 'cross_reference';
    out.push({
      id: `tsk-${canonicalId}-${target}`,
      sourceRef: direction === 'incoming' ? target : canonicalId,
      targetRef: direction === 'incoming' ? canonicalId : target,
      otherRef: target,
      otherLabel: formatCanonicalRef(target),
      relationshipType: relLabel,
      category: 'direct',
      explanation:
        direction === 'mutual'
          ? `Mutual Treasury of Scripture Knowledge cross-reference linking ${formatCanonicalRef(canonicalId)} ↔ ${formatCanonicalRef(target)}.`
          : direction === 'incoming'
            ? `Reverse TSK cross-reference: ${formatCanonicalRef(target)} points directly to ${formatCanonicalRef(canonicalId)}.`
            : `Treasury of Scripture Knowledge cross-reference linking ${formatCanonicalRef(canonicalId)} and ${formatCanonicalRef(target)}.`,
      supportingEvidence: `${formatCanonicalRef(canonicalId)} ↔ ${formatCanonicalRef(target)}`,
      sourceDataset: 'TSK-OpenBible',
      confidence: direction === 'mutual' ? 'verified_mutual' : 'strong_textual',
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

interface CompactSermonCatalog {
  sp: string[];
  tp: string[];
  // [id, title, speakerIdx, duration, flags(1=audio,2=transcript,4=offlineBundled), refs, topicIdxs]
  rows: Array<[string, string, number, string, number, string[], number[]]>;
}

export async function loadSermons(): Promise<SermonItem[]> {
  if (sermonsCache) return sermonsCache;

  // Load compact 70,418-sermon catalog AND pre-bundled 1,800 offline sermons in parallel
  const [catalog, offlineList] = await Promise.all([
    fetchJson<CompactSermonCatalog>('sermons_catalog.json').catch(() => null),
    fetchJson<SermonItem[]>('sermons.json').catch(() => [] as SermonItem[]),
  ]);

  const offlineMap = new Map<string, SermonItem>();
  for (const s of offlineList) {
    offlineMap.set(s.id, { ...s, hasAudio: Boolean(s.mp3Url), isOfflineBundled: true });
  }
  offlineSermonsByIdCache = offlineMap;

  if (catalog && Array.isArray(catalog.rows) && catalog.rows.length > 0) {
    sermonsSpeakerCountCache = catalog.sp.length;
    sermonsTopicCountCache = catalog.tp.length;
    sermonsCache = catalog.rows.map((row) => {
      const [id, title, spIdx, duration, flags, refs, tpIdxs] = row;
      const bundled = offlineMap.get(id);
      if (bundled) {
        return {
          ...bundled,
          refs: refs.length > bundled.refs.length ? refs : bundled.refs,
          topics: tpIdxs.length > bundled.topics.length ? tpIdxs.map((i) => catalog.tp[i]).filter(Boolean) : bundled.topics,
          hasAudio: Boolean((flags & 1) || bundled.mp3Url),
          hasTranscript: Boolean((flags & 2) || bundled.hasTranscript),
          isOfflineBundled: true,
        };
      }
      return {
        id,
        title,
        speaker: catalog.sp[spIdx] || 'Unknown',
        duration: duration || '',
        summary: '',
        mp3Url: '',
        refs: refs || [],
        topics: (tpIdxs || []).map((i) => catalog.tp[i]).filter(Boolean),
        outline: [],
        quotes: [],
        applicationPoints: [],
        hasAudio: Boolean(flags & 1),
        hasTranscript: Boolean(flags & 2),
        isOfflineBundled: false,
      };
    });
    return sermonsCache;
  }

  // Fallback if catalog wasn't found
  sermonsCache = Array.from(offlineMap.values());
  sermonsSpeakerCountCache = new Set(sermonsCache.map((s) => s.speaker)).size;
  return sermonsCache;
}

export function getSermonArchiveStats(): { speakers: number; topics: number } {
  return { speakers: sermonsSpeakerCountCache, topics: sermonsTopicCountCache };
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

function normalizeSermonOutline(raw: unknown): Array<{ heading: string; points: string[] }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ heading: string; points: string[] }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { heading?: unknown; points?: unknown };
    let heading = typeof obj.heading === 'string' ? obj.heading.trim() : '';
    let points: string[] = Array.isArray(obj.points)
      ? obj.points.map((p) => String(p).trim()).filter(Boolean)
      : [];

    // Handle SermonIndex v2 inline format: "I points: - Point A - Point B"
    if (points.length === 0 && /\bpoints:\s*/i.test(heading)) {
      const [hPart, pPart] = heading.split(/\bpoints:\s*/i);
      heading = (hPart || '').trim();
      if (pPart) {
        points = pPart
          .split(/\s+-\s+|^-\s+/)
          .map((s) => s.replace(/^-\s*/, '').trim())
          .filter(Boolean);
      }
    }
    if (heading || points.length > 0) {
      out.push({ heading: heading || 'Key Points', points });
    }
  }
  return out;
}

export interface HydratedSermonResult {
  sermon: SermonItem;
  transcript: string;
  source: 'offline_bundle' | 'cached_local' | 'sermonindex_v2' | 'catalog_only';
}

/**
 * Hybrid Sermon Detail & Transcript Loader for all 70,418 sermons:
 *  1) Instant 100% offline bundle for the 1,800 pre-packaged sermons
 *  2) Instant local IndexedDB cache for any previously opened sermon
 *  3) Live CORS-enabled SermonIndex v2 public API fetch -> permanently cached in IndexedDB!
 */
export async function loadFullSermonDetail(base: SermonItem): Promise<HydratedSermonResult> {
  // 1. Pre-bundled offline sermon
  const bundled = offlineSermonsByIdCache?.get(base.id);
  if (bundled && (bundled.summary || bundled.transcriptBucket !== undefined)) {
    const tr = await loadSermonTranscript(bundled.id, bundled.transcriptBucket);
    return {
      sermon: { ...base, ...bundled, refs: base.refs.length > bundled.refs.length ? base.refs : bundled.refs },
      transcript: tr,
      source: 'offline_bundle',
    };
  }

  // 2. IndexedDB permanent local cache
  const cacheKey = `sermon_v2:${base.id}`;
  try {
    const cached = await userDb.kv.get(cacheKey);
    if (cached?.value) {
      const parsed = JSON.parse(cached.value) as { sermon: SermonItem; transcript: string };
      if (parsed?.sermon) {
        return { sermon: { ...base, ...parsed.sermon }, transcript: parsed.transcript || '', source: 'cached_local' };
      }
    }
  } catch {
    // Ignore cache parse issues
  }

  // 3. On-demand fetch from official CORS-enabled SermonIndex v2 API (no AI, zero auth)
  const urls = [
    `https://api.sermonindex.net/v2/sermons/${encodeURIComponent(base.id)}.json`,
    `https://api.sermonindex.net/v2/sermons/${encodeURIComponent(base.id)}`,
  ];

  for (const url of urls) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 14000);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      if (!resp.ok) continue;
      const raw = (await resp.json()) as Record<string, unknown>;
      const refs: string[] = [];
      const seenR = new Set<string>();
      if (Array.isArray(raw.scripture)) {
        for (const r of raw.scripture as Array<Record<string, unknown>>) {
          const bk = String(r.bookId || '').trim();
          const ch = Number(r.chapter);
          const vs = Number(r.verse) || 1;
          if (bk && ch >= 1) {
            const cid = `${bk}.${ch}.${vs}`;
            if (!seenR.has(cid)) {
              seenR.add(cid);
              refs.push(cid);
            }
          }
        }
      }
      const topics: string[] = Array.isArray(raw.topics)
        ? (raw.topics as Array<unknown>)
            .map((t) => (typeof t === 'object' && t && 'name' in t ? String((t as { name: unknown }).name) : String(t)))
            .map((s) => s.trim())
            .filter(Boolean)
        : base.topics;

      const mp3Url = String(raw.cdnMp3Url || raw.mp3Url || raw.archiveAudioUrl || base.mp3Url || '').trim();
      const rawTranscript =
        typeof raw.transcript === 'string' && raw.transcript.trim()
          ? raw.transcript.trim()
          : typeof raw.transcriptHtml === 'string' && raw.transcriptHtml.trim()
            ? raw.transcriptHtml.replace(/<[^>]+>/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
            : '';

      const hydrated: SermonItem = {
        ...base,
        title: String(raw.title || base.title),
        speaker: String(raw.speaker || base.speaker),
        duration: String(raw.duration || base.duration || ''),
        summary: String(raw.summary || ''),
        description: String(raw.description || ''),
        mp3Url,
        sermonUrl: String(raw.url || ''),
        refs: refs.length > 0 ? refs : base.refs,
        topics: topics.length > 0 ? topics : base.topics,
        outline: normalizeSermonOutline(raw.outline),
        quotes: Array.isArray(raw.quotes) ? raw.quotes.map((q) => String(q).trim()).filter(Boolean) : [],
        applicationPoints: Array.isArray(raw.applicationPoints)
          ? raw.applicationPoints.map((a) => String(a).trim()).filter(Boolean)
          : [],
        hasAudio: Boolean(mp3Url || raw.hasAudio || base.hasAudio),
        hasTranscript: Boolean(rawTranscript || raw.hasTranscript || base.hasTranscript),
      };

      // Persist in local IndexedDB so this sermon is permanently available offline!
      await userDb.kv
        .put({ key: cacheKey, value: JSON.stringify({ sermon: hydrated, transcript: rawTranscript }) })
        .catch(() => {});

      return { sermon: hydrated, transcript: rawTranscript, source: 'sermonindex_v2' };
    } catch {
      // Try next URL or fall back cleanly
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return { sermon: base, transcript: '', source: 'catalog_only' };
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
