import type {
  BibleDictionaryEntry,
  BiblePrayerEntry,
  BiblicalMeasureEntry,
  BookOverviewEntry,
  DictionarySourceTag,
  FullDictionaryEntry,
  GospelHarmonyEntry,
  ProphecyFulfillmentEntry,
  ProphecyFulfillmentType,
  StudySectionsDataset,
  StudySectionTab,
} from '../types/models';
import { BOOKS, BOOK_BY_ID, formatCanonicalRef, parseCanonicalId } from '../data/books';
import type { BibleTextData } from './dataLoader';
import { compileSearchQuery, escapeRegex, foldSearchText, scoreTextField } from './searchRanking';

const DATA_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

let studySectionsCache: StudySectionsDataset | null = null;
let studySectionsPromise: Promise<StudySectionsDataset> | null = null;
let bookOverviewsCache: BookOverviewEntry[] | null = null;
let bookOverviewsPromise: Promise<BookOverviewEntry[]> | null = null;
let fullDictCache: FullDictionaryEntry[] | null = null;
let fullDictPromise: Promise<FullDictionaryEntry[]> | null = null;

export const EMPTY_STUDY_SECTIONS: StudySectionsDataset = {
  dictionary: [],
  prayers: [],
  harmony: [],
  measures: [],
  prophecies: [],
};

export async function loadStudySections(): Promise<StudySectionsDataset> {
  if (studySectionsCache) return studySectionsCache;
  if (studySectionsPromise) return studySectionsPromise;

  studySectionsPromise = (async () => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(`./data/study_sections.json?v=${encodeURIComponent(DATA_VERSION)}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Failed to load ./data/study_sections.json (${res.status})`);
      const data = (await res.json()) as StudySectionsDataset;
      studySectionsCache = {
        dictionary: Array.isArray(data.dictionary) ? data.dictionary : [],
        prayers: Array.isArray(data.prayers) ? data.prayers : [],
        harmony: Array.isArray(data.harmony) ? data.harmony : [],
        measures: Array.isArray(data.measures) ? data.measures : [],
        prophecies: Array.isArray(data.prophecies) ? data.prophecies : [],
      };
      return studySectionsCache;
    } catch {
      return EMPTY_STUDY_SECTIONS;
    } finally {
      globalThis.clearTimeout(timer);
      studySectionsPromise = null;
    }
  })();

  return studySectionsPromise;
}

export function getStudySectionsSync(): StudySectionsDataset {
  return studySectionsCache || EMPTY_STUDY_SECTIONS;
}

export async function loadBookOverviews(): Promise<BookOverviewEntry[]> {
  if (bookOverviewsCache) return bookOverviewsCache;
  if (bookOverviewsPromise) return bookOverviewsPromise;

  bookOverviewsPromise = (async () => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(`./data/book_overviews.json?v=${encodeURIComponent(DATA_VERSION)}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Failed to load ./data/book_overviews.json (${res.status})`);
      const data = (await res.json()) as BookOverviewEntry[];
      bookOverviewsCache = Array.isArray(data) ? data : [];
      return bookOverviewsCache;
    } catch {
      return [];
    } finally {
      globalThis.clearTimeout(timer);
      bookOverviewsPromise = null;
    }
  })();

  return bookOverviewsPromise;
}

export function getBookOverviewsSync(): BookOverviewEntry[] {
  return bookOverviewsCache || [];
}

export function getBookOverviewById(bookId: string, overviews: BookOverviewEntry[]): BookOverviewEntry | undefined {
  const upper = bookId.toUpperCase();
  return overviews.find((b) => b.bookId === upper);
}

export async function loadFullBibleDictionary(): Promise<FullDictionaryEntry[]> {
  if (fullDictCache) return fullDictCache;
  if (fullDictPromise) return fullDictPromise;

  fullDictPromise = (async () => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 24000);
    try {
      const res = await fetch(`./data/bible_dictionary.json?v=${encodeURIComponent(DATA_VERSION)}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Failed to load ./data/bible_dictionary.json (${res.status})`);
      const data = (await res.json()) as FullDictionaryEntry[];
      fullDictCache = Array.isArray(data) ? data : [];
      return fullDictCache;
    } catch {
      return [];
    } finally {
      globalThis.clearTimeout(timer);
      fullDictPromise = null;
    }
  })();

  return fullDictPromise;
}

export function getFullBibleDictionarySync(): FullDictionaryEntry[] {
  return fullDictCache || [];
}

export function searchFullDictionary(
  rawQuery: string,
  entries: FullDictionaryEntry[],
  options: {
    letter?: string;
    source?: 'ALL' | DictionarySourceTag;
    category?: string;
    limit?: number;
  } = {}
): { totalMatches: number; items: FullDictionaryEntry[] } {
  const letter = options.letter || 'ALL';
  const source = options.source || 'ALL';
  const category = options.category || 'ALL';
  const limit = options.limit ?? 200;
  const q = compileSearchQuery(rawQuery);

  const filtered = entries.filter((e) => {
    if (letter !== 'ALL' && e.letter !== letter) return false;
    if (source !== 'ALL' && !e.sources.includes(source)) return false;
    if (category !== 'ALL' && e.category !== category) return false;
    return true;
  });

  if (!q.folded) {
    return { totalMatches: filtered.length, items: filtered.slice(0, limit) };
  }

  const scored: Array<{ entry: FullDictionaryEntry; score: number }> = [];
  for (const e of filtered) {
    const strongsHit =
      q.strongsNorm && (e.strongsNumbers || []).some((s) => s.toLowerCase() === q.strongsNorm) ? 1150 : 0;
    const termScore = scoreTextField(e.term, q, {
      exact: 1100,
      startWord: 980,
      prefix: 880,
      word: 740,
      wordPrefix: 600,
      allTokens: 520,
      substring: 280,
    });
    const sumScore =
      termScore < 740
        ? scoreTextField(e.summary, q, { word: 420, allTokens: 320, substring: 140 })
        : 0;
    const bodyScore =
      Math.max(strongsHit, termScore, sumScore) < 420
        ? Math.max(
            e.curated ? scoreTextField(e.curated, q, { word: 300, allTokens: 220, substring: 80 }) : 0,
            e.easton ? scoreTextField(e.easton.slice(0, 1200), q, { word: 250, allTokens: 190, substring: 70 }) : 0,
            e.smith ? scoreTextField(e.smith.slice(0, 1200), q, { word: 250, allTokens: 190, substring: 70 }) : 0
          )
        : 0;

    let best = Math.max(strongsHit, termScore, sumScore, bodyScore);
    if (best > 0) {
      // Gently lift richer curated / dual-source articles on near-ties
      if (e.sources.includes('Curated')) best += 18;
      if (e.sources.length >= 2) best += 10;
      scored.push({ entry: e, score: best });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.term.length - b.entry.term.length || a.entry.term.localeCompare(b.entry.term));
  return {
    totalMatches: scored.length,
    items: scored.slice(0, limit).map((x) => x.entry),
  };
}

export function searchBookOverviews(
  rawQuery: string,
  overviews: BookOverviewEntry[],
  limit = 10
): StudySectionSearchHit[] {
  const q = compileSearchQuery(rawQuery);
  if (!q.folded) return [];
  const scored: StudySectionSearchHit[] = [];

  for (const b of overviews) {
    const score = Math.max(
      scoreTextField(b.name, q, { exact: 1080, startWord: 960, prefix: 860, word: 740, substring: 260 }),
      scoreTextField(b.author, q, { exact: 780, word: 580, substring: 180 }),
      scoreTextField(b.genre, q, { exact: 600, word: 460, substring: 140 }),
      scoreTextField(b.bigIdea + ' ' + b.summary, q, { word: 360, allTokens: 280, substring: 100 }),
      scoreTextField(b.manuscripts.map((m) => `${m.name} ${m.catalogId}`).join(' '), q, { word: 480, substring: 200 })
    );
    if (score > 0) {
      scored.push({
        id: b.bookId,
        tab: 'books',
        kindLabel: 'Book Overview',
        title: `Book of ${b.name}`,
        subtitle: `${b.testament} · ${b.genre} · ${b.author} · Oldest MS: ${b.manuscripts[0]?.catalogId || ''} (${b.manuscripts[0]?.date || ''})`,
        keyVerses: b.keyPassages.map((kp) => kp.ref),
        score,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

export function formatBookOverviewRagContext(bookId: string, overviews: BookOverviewEntry[]): string {
  const b = getBookOverviewById(bookId, overviews);
  if (!b) return '';
  const oldest = b.manuscripts[0];
  return [
    `• Book Overview (${b.name}, ${b.testament} · ${b.genre}, ${b.chapters} chapters): Author: ${b.author} (${b.dateWritten}).`,
    `• Timeline Covered: ${b.timelineSpan}.`,
    `• Purpose: ${b.whyWritten}`,
    oldest ? `• Oldest Surviving Ancient Manuscript: ${oldest.name} (${oldest.date}, ${oldest.language} — ${oldest.extent}).` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface ConcordanceBookCount {
  bookId: string;
  bookName: string;
  testament: 'OT' | 'NT';
  occurrences: number;
  verses: number;
}

export interface ConcordanceHit {
  cid: string;
  bookId: string;
  bookName: string;
  testament: 'OT' | 'NT';
  chapter: number;
  verse: number;
  text: string;
  matchCount: number;
}

export interface ConcordanceResult {
  query: string;
  matchMode: 'word' | 'contains';
  totalOccurrences: number;
  verseCount: number;
  bookCount: number;
  otOccurrences: number;
  ntOccurrences: number;
  byBook: ConcordanceBookCount[];
  hits: ConcordanceHit[];
  truncated: boolean;
}

export interface ConcordanceOptions {
  testament?: 'ALL' | 'OT' | 'NT';
  bookId?: string;
  matchMode?: 'word' | 'contains';
  maxResults?: number;
}

/**
 * Full 66-book live Concordance across the active Bible translation.
 * Counts exact total occurrences, verse count, OT/NT distribution, and per-book breakdown.
 */
export function runBibleConcordance(
  bible: BibleTextData,
  rawQuery: string,
  options: ConcordanceOptions = {}
): ConcordanceResult {
  const query = rawQuery.trim();
  const matchMode = options.matchMode || 'word';
  const testamentFilter = options.testament || 'ALL';
  const bookFilter = options.bookId || '';
  const maxResults = options.maxResults ?? 400;

  if (query.length < 2) {
    return {
      query,
      matchMode,
      totalOccurrences: 0,
      verseCount: 0,
      bookCount: 0,
      otOccurrences: 0,
      ntOccurrences: 0,
      byBook: [],
      hits: [],
      truncated: false,
    };
  }

  const escaped = escapeRegex(query).replace(/\s+/g, '\\s+');
  const pattern = matchMode === 'word' ? `\\b${escaped}\\b` : escaped;
  const rx = new RegExp(pattern, 'gi');

  let totalOccurrences = 0;
  let verseCount = 0;
  let otOccurrences = 0;
  let ntOccurrences = 0;
  const byBook: ConcordanceBookCount[] = [];
  const hits: ConcordanceHit[] = [];
  let truncated = false;

  for (const book of BOOKS) {
    if (testamentFilter !== 'ALL' && book.testament !== testamentFilter) continue;
    const chapters = bible[book.id];
    if (!Array.isArray(chapters)) continue;

    let bookOcc = 0;
    let bookVerses = 0;

    for (let ci = 0; ci < chapters.length; ci++) {
      const verses = chapters[ci];
      if (!Array.isArray(verses)) continue;
      for (let vi = 0; vi < verses.length; vi++) {
        const text = verses[vi];
        if (typeof text !== 'string' || !text) continue;
        rx.lastIndex = 0;
        let count = 0;
        while (rx.exec(text) !== null) {
          count += 1;
          if (count > 50) break;
        }
        if (count > 0) {
          bookOcc += count;
          bookVerses += 1;
          if (!bookFilter || bookFilter === book.id) {
            if (hits.length < maxResults) {
              hits.push({
                cid: `${book.id}.${ci + 1}.${vi + 1}`,
                bookId: book.id,
                bookName: book.name,
                testament: book.testament,
                chapter: ci + 1,
                verse: vi + 1,
                text,
                matchCount: count,
              });
            } else {
              truncated = true;
            }
          }
        }
      }
    }

    if (bookOcc > 0) {
      totalOccurrences += bookOcc;
      verseCount += bookVerses;
      if (book.testament === 'OT') otOccurrences += bookOcc;
      else ntOccurrences += bookOcc;
      byBook.push({
        bookId: book.id,
        bookName: book.name,
        testament: book.testament,
        occurrences: bookOcc,
        verses: bookVerses,
      });
    }
  }

  return {
    query,
    matchMode,
    totalOccurrences,
    verseCount,
    bookCount: byBook.length,
    otOccurrences,
    ntOccurrences,
    byBook,
    hits,
    truncated,
  };
}

function fmtNum(val: number, maxDecimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  if (Math.abs(val) >= 1000) {
    return val.toLocaleString(undefined, { maximumFractionDigits: maxDecimals >= 1 ? 1 : 0 });
  }
  if (Math.abs(val) >= 10) {
    return val.toLocaleString(undefined, { maximumFractionDigits: Math.min(maxDecimals, 2) });
  }
  if (Math.abs(val) >= 0.1) {
    return val.toLocaleString(undefined, { maximumFractionDigits: Math.max(maxDecimals, 2) });
  }
  return val.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

export interface ConvertedMeasureBreakdown {
  amount: number;
  unitName: string;
  usCustomary: string;
  metric: string;
  wageContext: string | null;
  details: Array<{ label: string; value: string }>;
}

/**
 * Interactive biblical unit converter across Length/Distance, Dry Volume, Liquid Volume, Weights, and Currency/Coins.
 */
export function convertBiblicalMeasure(unit: BiblicalMeasureEntry, rawAmount: number): ConvertedMeasureBreakdown {
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 1;
  const details: Array<{ label: string; value: string }> = [];
  let usCustomary = '';
  let metric = '';
  let wageContext: string | null = null;

  const formatWageDays = (days: number): string => {
    if (days < 1) {
      const hours = days * 12;
      if (hours < 1) return `${fmtNum(hours * 60, 1)} minutes of a 12-hr workday`;
      return `${fmtNum(hours, 2)} hours of a 12-hr workday`;
    }
    if (days < 30) {
      return `${fmtNum(days, 1)} days' wages (Roman laborer @ 1 denarius/day)`;
    }
    if (days < 312) {
      return `${fmtNum(days, 1)} days' wages (~${fmtNum(days / 26, 1)} working months)`;
    }
    return `${fmtNum(days, 0)} days' wages (~${fmtNum(days / 312, 1)} working years @ 312 workdays/yr)`;
  };

  if (unit.metricUnit === 'm') {
    const meters = amount * unit.metricValue;
    const cm = meters * 100;
    const km = meters / 1000;
    const inches = meters / 0.0254;
    const feet = inches / 12;
    const yards = feet / 3;
    const miles = feet / 5280;

    if (miles >= 0.5) {
      usCustomary = `${fmtNum(miles, 2)} mi (${fmtNum(feet, 0)} ft)`;
    } else if (feet >= 3) {
      usCustomary = `${fmtNum(feet, 1)} ft (${fmtNum(yards, 1)} yd)`;
    } else {
      usCustomary = `${fmtNum(inches, 2)} in (${fmtNum(feet, 2)} ft)`;
    }

    if (km >= 1) {
      metric = `${fmtNum(km, 2)} km (${fmtNum(meters, 0)} m)`;
    } else if (meters >= 1) {
      metric = `${fmtNum(meters, 2)} m`;
    } else {
      metric = `${fmtNum(cm, 1)} cm`;
    }

    details.push(
      { label: 'Inches', value: `${fmtNum(inches, 2)} in` },
      { label: 'Feet', value: `${fmtNum(feet, 2)} ft` },
      { label: 'Yards', value: `${fmtNum(yards, 2)} yd` },
      { label: 'Meters', value: `${fmtNum(meters, 2)} m` },
      { label: 'Kilometers / Miles', value: `${fmtNum(km, 3)} km · ${fmtNum(miles, 3)} mi` }
    );
  } else if (unit.metricUnit === 'L') {
    const liters = amount * unit.metricValue;
    const ml = liters * 1000;
    const isDry = unit.category.toLowerCase().includes('dry');
    if (isDry) {
      const dryQuarts = liters / 1.10122094;
      const pecks = dryQuarts / 8;
      const bushels = dryQuarts / 32;
      usCustomary =
        bushels >= 1
          ? `${fmtNum(bushels, 2)} US bushels (${fmtNum(dryQuarts, 1)} dry qt)`
          : `${fmtNum(dryQuarts, 2)} dry qt (${fmtNum(pecks, 2)} pecks)`;
      metric = liters >= 1 ? `${fmtNum(liters, 2)} L` : `${fmtNum(ml, 0)} mL`;
      details.push(
        { label: 'US Dry Quarts', value: `${fmtNum(dryQuarts, 2)} dry qt` },
        { label: 'US Pecks', value: `${fmtNum(pecks, 2)} pecks` },
        { label: 'US Bushels', value: `${fmtNum(bushels, 3)} bu` },
        { label: 'Liters', value: `${fmtNum(liters, 2)} L` }
      );
    } else {
      const flOz = liters / 0.0295735296;
      const quarts = liters / 0.946352946;
      const gallons = liters / 3.785411784;
      usCustomary =
        gallons >= 1
          ? `${fmtNum(gallons, 2)} US gal (${fmtNum(quarts, 1)} qt)`
          : quarts >= 1
            ? `${fmtNum(quarts, 2)} US qt (${fmtNum(flOz, 1)} fl oz)`
            : `${fmtNum(flOz, 2)} fl oz`;
      metric = liters >= 1 ? `${fmtNum(liters, 2)} L` : `${fmtNum(ml, 0)} mL`;
      details.push(
        { label: 'Fluid Ounces', value: `${fmtNum(flOz, 1)} fl oz` },
        { label: 'US Quarts', value: `${fmtNum(quarts, 2)} qt` },
        { label: 'US Gallons', value: `${fmtNum(gallons, 2)} gal` },
        { label: 'Liters', value: `${fmtNum(liters, 2)} L` }
      );
    }
  } else if (unit.metricUnit === 'g') {
    const grams = amount * unit.metricValue;
    const kg = grams / 1000;
    const oz = grams / 28.349523125;
    const lbs = oz / 16;
    const troyOz = grams / 31.1034768;

    usCustomary = lbs >= 1 ? `${fmtNum(lbs, 2)} lb (${fmtNum(troyOz, 1)} troy oz)` : `${fmtNum(oz, 2)} oz (${fmtNum(troyOz, 2)} troy oz)`;
    metric = kg >= 1 ? `${fmtNum(kg, 2)} kg (${fmtNum(grams, 0)} g)` : `${fmtNum(grams, 2)} g`;

    details.push(
      { label: 'Avoirdupois Weight', value: `${fmtNum(lbs, 2)} lb · ${fmtNum(oz, 2)} oz` },
      { label: 'Precious Metal (Troy oz)', value: `${fmtNum(troyOz, 2)} ozt` },
      { label: 'Metric Mass', value: kg >= 1 ? `${fmtNum(kg, 2)} kg` : `${fmtNum(grams, 2)} g` }
    );
    if (unit.wageDaysEquivalent && unit.wageDaysEquivalent > 0) {
      wageContext = formatWageDays(amount * unit.wageDaysEquivalent);
      details.push({ label: 'Laborer Wage Value', value: wageContext });
    }
  } else if (unit.metricUnit === 'days') {
    const days = amount * (unit.wageDaysEquivalent ?? unit.metricValue);
    wageContext = formatWageDays(days);
    usCustomary = wageContext;
    metric = `${fmtNum(days, days < 1 ? 4 : 2)} denarii (day-wage units)`;
    details.push(
      { label: 'Denarii Equivalent', value: `${fmtNum(days, days < 1 ? 4 : 2)} denarii` },
      { label: 'Purchasing Power (Matt 20:2)', value: wageContext },
      { label: 'Reference Standard', value: `${unit.imperialDisplay} (${unit.metricDisplay})` }
    );
  } else {
    usCustomary = unit.imperialDisplay;
    metric = unit.metricDisplay;
  }

  return {
    amount,
    unitName: unit.name,
    usCustomary,
    metric,
    wageContext,
    details,
  };
}

/**
 * Checks whether canonicalId matches a list of verses either exactly OR (when allowChapterSpan=true)
 * lies within the [minVerse..maxVerse] span of that same book+chapter (ideal for continuous prayers & Gospel pericopes).
 */
function matchesRefList(canonicalId: string, refs: string[], allowChapterSpan = false): boolean {
  if (!refs || refs.length === 0) return false;
  if (refs.includes(canonicalId)) return true;
  if (!allowChapterSpan) return false;

  const parsed = parseCanonicalId(canonicalId);
  if (!parsed) return false;

  let minV = Infinity;
  let maxV = -Infinity;
  let countInChapter = 0;
  for (const r of refs) {
    const p = parseCanonicalId(r);
    if (p && p.bookId === parsed.bookId && p.chapter === parsed.chapter) {
      countInChapter += 1;
      if (p.verse < minV) minV = p.verse;
      if (p.verse > maxV) maxV = p.verse;
    }
  }
  if (countInChapter >= 2 && maxV - minV <= 70 && parsed.verse >= minV && parsed.verse <= maxV) {
    return true;
  }
  return false;
}

const NOISY_MEASURE_TEXT_KEYWORDS = new Set(['finger', 'fingers', 'span', 'cab', 'hin']);

export interface VerseStudyLinks {
  prophecies: ProphecyFulfillmentEntry[];
  harmony: GospelHarmonyEntry[];
  prayers: BiblePrayerEntry[];
  dictionary: BibleDictionaryEntry[];
  measures: BiblicalMeasureEntry[];
  totalCount: number;
}

/**
 * Computes all relevant Study Sections links for a specific Bible verse + text (pure & fast).
 */
export function getStudyLinksForVerse(
  canonicalId: string,
  verseText: string,
  dataset: StudySectionsDataset
): VerseStudyLinks {
  const prophecies = dataset.prophecies.filter(
    (p) => matchesRefList(canonicalId, p.prophecyRefs, false) || matchesRefList(canonicalId, p.fulfillmentRefs, false)
  );

  const harmony = dataset.harmony.filter(
    (h) =>
      matchesRefList(canonicalId, h.matthew, true) ||
      matchesRefList(canonicalId, h.mark, true) ||
      matchesRefList(canonicalId, h.luke, true) ||
      matchesRefList(canonicalId, h.john, true) ||
      matchesRefList(canonicalId, h.keyVerses, false)
  );

  const prayers = dataset.prayers.filter(
    (pr) => pr.startRef === canonicalId || matchesRefList(canonicalId, pr.keyVerses, true)
  );

  const lowerText = (verseText || '').toLowerCase();

  // Weights, Measures & Currency: exact keyVerses OR safe whole-word match in verse text
  const measures: BiblicalMeasureEntry[] = [];
  for (const m of dataset.measures) {
    if (matchesRefList(canonicalId, m.keyVerses, false)) {
      measures.push(m);
      continue;
    }
    if (!lowerText) continue;
    const hit = (m.matchKeywords || []).some((kw) => {
      const clean = kw.toLowerCase().trim();
      if (!clean || NOISY_MEASURE_TEXT_KEYWORDS.has(clean)) return false;
      const rx = new RegExp(`\\b${escapeRegex(clean)}\\b`, 'i');
      return rx.test(lowerText);
    });
    if (hit) measures.push(m);
  }

  // Bible Dictionary: exact keyVerses FIRST, then distinctive headword mention in verse text (capped at 5 total)
  const dictExact: BibleDictionaryEntry[] = [];
  const dictMention: BibleDictionaryEntry[] = [];
  const seenDict = new Set<string>();

  for (const d of dataset.dictionary) {
    if (matchesRefList(canonicalId, d.keyVerses, false)) {
      dictExact.push(d);
      seenDict.add(d.id);
    }
  }

  if (lowerText && dictExact.length < 5) {
    for (const d of dataset.dictionary) {
      if (seenDict.has(d.id)) continue;
      const baseTerm = d.term.split('(')[0].trim();
      if (baseTerm.length < 4) continue;
      // Avoid overly generic common English words appearing in thousands of verses
      const lowerBase = baseTerm.toLowerCase();
      if (['grace', 'faith', 'hope', 'peace', 'glory', 'truth', 'sin', 'law', 'prayer', 'angel', 'angels', 'spirit', 'church', 'gospel', 'worship', 'kingdom', 'witness', 'elder', 'deacon'].includes(lowerBase)) {
        // Still allow if exact single-word term appears AND we have fewer than 3 matches
        if (dictExact.length + dictMention.length >= 3) continue;
      }
      const rx = new RegExp(`\\b${escapeRegex(baseTerm)}\\b`, 'i');
      if (rx.test(lowerText)) {
        dictMention.push(d);
        seenDict.add(d.id);
        if (dictExact.length + dictMention.length >= 5) break;
      }
    }
  }

  const dictionary = [...dictExact, ...dictMention].slice(0, 6);
  const totalCount = prophecies.length + harmony.length + prayers.length + dictionary.length + measures.length;

  return { prophecies, harmony, prayers, dictionary, measures, totalCount };
}

export function getStudyLinksForPerson(
  personId: string,
  personName: string,
  dataset: StudySectionsDataset
): { prayers: BiblePrayerEntry[]; prophecies: ProphecyFulfillmentEntry[] } {
  const cleanName = personName.split('(')[0].trim().toLowerCase();
  const prayers = dataset.prayers.filter(
    (p) => (personId && p.personId === personId) || (!p.personId && cleanName && p.speaker.toLowerCase().includes(cleanName))
  );
  const prophecies = dataset.prophecies.filter(
    (p) => (personId && p.personId === personId) || (!p.personId && cleanName && p.prophet.toLowerCase().includes(cleanName))
  );
  return { prayers, prophecies };
}

export function getStudyLinksForPlace(
  placeId: string,
  placeName: string,
  dataset: StudySectionsDataset
): { harmony: GospelHarmonyEntry[] } {
  const cleanName = placeName.split('(')[0].trim().toLowerCase();
  const harmony = dataset.harmony.filter(
    (h) => (placeId && h.placeId === placeId) || (!h.placeId && cleanName && h.location.toLowerCase().includes(cleanName))
  );
  return { harmony };
}

export function getStudyLinksForStrongs(
  strongsNumber: string,
  dataset: StudySectionsDataset
): { dictionary: BibleDictionaryEntry[]; measures: BiblicalMeasureEntry[] } {
  const upper = strongsNumber.toUpperCase();
  return {
    dictionary: dataset.dictionary.filter((d) => d.strongsNumbers.some((s) => s.toUpperCase() === upper)),
    measures: dataset.measures.filter((m) => m.strongsNumbers.some((s) => s.toUpperCase() === upper)),
  };
}

export interface StudySectionSearchHit {
  id: string;
  tab: StudySectionTab;
  kindLabel: string;
  title: string;
  subtitle: string;
  keyVerses: string[];
  score: number;
}

export function getStudyLinksForTopic(
  topicName: string,
  topicVerses: string[],
  dataset: StudySectionsDataset,
  limit = 6
): StudySectionSearchHit[] {
  const verseSet = new Set(topicVerses);
  const hits = searchStudySections(topicName, dataset, limit * 2);
  const seen = new Set(hits.map((h) => h.id));

  // Also include Study Section items sharing key verses with the topic
  if (verseSet.size > 0) {
    for (const pr of dataset.prophecies) {
      if (seen.has(pr.id)) continue;
      if ([...pr.prophecyRefs, ...pr.fulfillmentRefs].some((v) => verseSet.has(v))) {
        hits.push({
          id: pr.id,
          tab: 'prophecies',
          kindLabel: 'Prophecy & Fulfillment',
          title: pr.title,
          subtitle: `${pr.prophet} · ${formatFulfillmentLabel(pr.fulfillmentType)}`,
          keyVerses: [...pr.prophecyRefs, ...pr.fulfillmentRefs],
          score: 350,
        });
        seen.add(pr.id);
      }
    }
    for (const py of dataset.prayers) {
      if (seen.has(py.id)) continue;
      if (py.keyVerses.some((v) => verseSet.has(v))) {
        hits.push({
          id: py.id,
          tab: 'prayers',
          kindLabel: 'Prayer of the Bible',
          title: py.title,
          subtitle: `${py.speaker} · ${py.category}`,
          keyVerses: py.keyVerses,
          score: 320,
        });
        seen.add(py.id);
      }
    }
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function formatFulfillmentLabel(type: ProphecyFulfillmentType): string {
  switch (type) {
    case 'explicit_fulfillment':
      return 'Explicit NT Fulfillment';
    case 'historical_fulfillment':
      return 'Historical Fulfillment';
    case 'typological':
      return 'Typological / Foreshadowing';
    case 'future_promise':
      return 'Future / Eschatological Promise';
    default:
      return type;
  }
}

export function searchStudySections(
  rawQuery: string,
  dataset: StudySectionsDataset,
  limit = 16
): StudySectionSearchHit[] {
  const q = compileSearchQuery(rawQuery);
  if (!q.folded) return [];

  const scored: StudySectionSearchHit[] = [];

  for (const d of dataset.dictionary) {
    const strongsHit = q.strongsNorm && d.strongsNumbers.some((s) => s.toLowerCase() === q.strongsNorm) ? 1100 : 0;
    const score = Math.max(
      strongsHit,
      scoreTextField(d.term, q, { exact: 1050, startWord: 950, prefix: 850, word: 720, substring: 300 }),
      scoreTextField(d.category, q, { exact: 400, word: 320, substring: 120 }),
      scoreTextField(d.summary, q, { word: 420, allTokens: 320, substring: 150 }),
      scoreTextField(d.definition, q, { word: 280, allTokens: 220, substring: 90 })
    );
    if (score > 0) {
      scored.push({
        id: d.id,
        tab: 'dictionary',
        kindLabel: 'Bible Dictionary',
        title: d.term,
        subtitle: `${d.category} · ${d.summary}`,
        keyVerses: d.keyVerses,
        score,
      });
    }
  }

  for (const p of dataset.prayers) {
    const score = Math.max(
      scoreTextField(p.title, q, { exact: 1020, startWord: 920, prefix: 820, word: 700, substring: 280 }),
      scoreTextField(p.speaker, q, { exact: 860, word: 650, substring: 220 }),
      scoreTextField(p.occasion, q, { word: 440, allTokens: 320, substring: 140 }),
      scoreTextField(p.keyThemes.join(' '), q, { word: 420, substring: 150 }),
      scoreTextField(p.summary, q, { word: 280, allTokens: 220, substring: 90 })
    );
    if (score > 0) {
      scored.push({
        id: p.id,
        tab: 'prayers',
        kindLabel: 'Prayer of the Bible',
        title: p.title,
        subtitle: `${p.speaker} · ${p.category} · ${formatCanonicalRef(p.startRef)}`,
        keyVerses: p.keyVerses,
        score,
      });
    }
  }

  for (const h of dataset.harmony) {
    const score = Math.max(
      scoreTextField(h.title, q, { exact: 1020, startWord: 920, prefix: 820, word: 700, substring: 280 }),
      scoreTextField(h.location, q, { exact: 760, word: 560, substring: 180 }),
      scoreTextField(h.period, q, { word: 420, substring: 140 }),
      scoreTextField(h.summary, q, { word: 320, allTokens: 240, substring: 100 })
    );
    if (score > 0) {
      const gospelCount = [h.matthew, h.mark, h.luke, h.john].filter((g) => g.length > 0).length;
      scored.push({
        id: h.id,
        tab: 'harmony',
        kindLabel: 'Harmony of the Gospels',
        title: h.title,
        subtitle: `${h.period} · ${gospelCount} Gospel${gospelCount === 1 ? '' : 's'} · ${h.location}`,
        keyVerses: h.keyVerses,
        score,
      });
    }
  }

  for (const m of dataset.measures) {
    const strongsHit = q.strongsNorm && m.strongsNumbers.some((s) => s.toLowerCase() === q.strongsNorm) ? 1050 : 0;
    const score = Math.max(
      strongsHit,
      scoreTextField(m.name, q, { exact: 1040, startWord: 940, prefix: 840, word: 720, substring: 300 }),
      scoreTextField(m.altNames.join(' '), q, { exact: 920, word: 680, substring: 240 }),
      scoreTextField(m.matchKeywords.join(' '), q, { exact: 880, word: 650, substring: 200 }),
      scoreTextField(m.category, q, { word: 420, substring: 150 }),
      scoreTextField(m.notes, q, { word: 260, allTokens: 200, substring: 80 })
    );
    if (score > 0) {
      scored.push({
        id: m.id,
        tab: 'measures',
        kindLabel: 'Weights, Measures & Currency',
        title: m.name,
        subtitle: `${m.category} · ${m.imperialDisplay} (${m.metricDisplay})`,
        keyVerses: m.keyVerses,
        score,
      });
    }
  }

  for (const pr of dataset.prophecies) {
    const score = Math.max(
      scoreTextField(pr.title, q, { exact: 1040, startWord: 940, prefix: 840, word: 720, substring: 300 }),
      scoreTextField(pr.prophet, q, { exact: 820, word: 620, substring: 200 }),
      scoreTextField(pr.category, q, { word: 460, substring: 160 }),
      scoreTextField(pr.prophecySummary, q, { word: 340, allTokens: 260, substring: 110 }),
      scoreTextField(pr.fulfillmentSummary, q, { word: 340, allTokens: 260, substring: 110 })
    );
    if (score > 0) {
      scored.push({
        id: pr.id,
        tab: 'prophecies',
        kindLabel: 'Prophecy & Fulfillment',
        title: pr.title,
        subtitle: `${pr.prophet} · ${formatFulfillmentLabel(pr.fulfillmentType)}`,
        keyVerses: [...pr.prophecyRefs, ...pr.fulfillmentRefs],
        score,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, limit);
}

/**
 * Formats grounded Study Sections reference evidence for local AI synthesis (zero cloud AI).
 */
export function formatStudySectionsRagContext(
  canonicalId: string,
  verseText: string,
  question: string,
  dataset: StudySectionsDataset
): string {
  const lines: string[] = [];
  const verseLinks = canonicalId ? getStudyLinksForVerse(canonicalId, verseText, dataset) : null;

  if (verseLinks && verseLinks.totalCount > 0) {
    for (const pr of verseLinks.prophecies.slice(0, 3)) {
      lines.push(
        `• Prophecy & Fulfillment [${formatFulfillmentLabel(pr.fulfillmentType)}]: ${pr.title} (${pr.prophecyRefs.map(formatCanonicalRef).join(', ')} → ${pr.fulfillmentRefs.map(formatCanonicalRef).join(', ')}) — ${pr.fulfillmentSummary}`
      );
    }
    for (const h of verseLinks.harmony.slice(0, 2)) {
      const gospels = [
        h.matthew.length ? `Matt (${h.matthew.map(formatCanonicalRef).join(', ')})` : '',
        h.mark.length ? `Mark (${h.mark.map(formatCanonicalRef).join(', ')})` : '',
        h.luke.length ? `Luke (${h.luke.map(formatCanonicalRef).join(', ')})` : '',
        h.john.length ? `John (${h.john.map(formatCanonicalRef).join(', ')})` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      lines.push(`• Gospel Harmony (#${h.order}, ${h.period}, ${h.location}): ${h.title} — ${gospels}`);
    }
    for (const py of verseLinks.prayers.slice(0, 2)) {
      lines.push(`• Prayer of the Bible: ${py.title} by ${py.speaker} (${formatCanonicalRef(py.startRef)}) — ${py.summary}`);
    }
    for (const m of verseLinks.measures.slice(0, 3)) {
      lines.push(
        `• Biblical Measure (${m.category}): ${m.name} = ${m.imperialDisplay} / ${m.metricDisplay}${m.notes ? ` — ${m.notes}` : ''}`
      );
    }
    for (const d of verseLinks.dictionary.slice(0, 3)) {
      lines.push(`• Bible Dictionary — ${d.term} (${d.strongsNumbers.join(', ')}): ${d.summary}`);
    }
  }

  if (question && question.trim().length >= 3) {
    const queryHits = searchStudySections(question, dataset, 5);
    const seen = new Set(lines.join('\n').toLowerCase());
    for (const hit of queryHits) {
      const key = hit.title.toLowerCase();
      if (lines.some((l) => l.toLowerCase().includes(key))) continue;
      if (seen.has(key)) continue;
      lines.push(`• ${hit.kindLabel}: ${hit.title} — ${hit.subtitle} (${hit.keyVerses.slice(0, 4).map(formatCanonicalRef).join(', ')})`);
    }
  }

  return lines.slice(0, 10).join('\n');
}

export function getBookNameSafe(bookId: string): string {
  return BOOK_BY_ID[bookId]?.name || bookId;
}

export function findStudyItemById(
  tab: StudySectionTab,
  itemId: string,
  dataset: StudySectionsDataset
):
  | { tab: 'dictionary'; item: BibleDictionaryEntry }
  | { tab: 'prayers'; item: BiblePrayerEntry }
  | { tab: 'harmony'; item: GospelHarmonyEntry }
  | { tab: 'measures'; item: BiblicalMeasureEntry }
  | { tab: 'prophecies'; item: ProphecyFulfillmentEntry }
  | null {
  if (tab === 'dictionary') {
    const item = dataset.dictionary.find((x) => x.id === itemId);
    return item ? { tab, item } : null;
  }
  if (tab === 'prayers') {
    const item = dataset.prayers.find((x) => x.id === itemId);
    return item ? { tab, item } : null;
  }
  if (tab === 'harmony') {
    const item = dataset.harmony.find((x) => x.id === itemId);
    return item ? { tab, item } : null;
  }
  if (tab === 'measures') {
    const item = dataset.measures.find((x) => x.id === itemId);
    return item ? { tab, item } : null;
  }
  if (tab === 'prophecies') {
    const item = dataset.prophecies.find((x) => x.id === itemId);
    return item ? { tab, item } : null;
  }
  return null;
}

export function isFoldedMatch(text: string, query: string): boolean {
  const f = foldSearchText(query);
  if (!f) return true;
  return foldSearchText(text).includes(f);
}
