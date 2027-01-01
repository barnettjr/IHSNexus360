import type {
  BiblicalEvent,
  SynchronologyEntry,
  SynchronologyStreamId,
} from '../types/models';
import { BOOK_BY_ID, BOOK_CHRONOLOGY } from '../data/books';
import { userDb } from '../db/storage';

export type ChronologyMode = 'historical' | 'ussher';

export interface SynchronologyStreamMeta {
  id: SynchronologyStreamId;
  label: string;
  shortLabel: string;
  color: string;
  softBg: string;
  description: string;
}

export const SYNCHRONOLOGY_STREAMS: SynchronologyStreamMeta[] = [
  {
    id: 'covenant',
    label: 'Covenant & Messianic Line',
    shortLabel: 'Covenant',
    color: '#B47B1B',
    softBg: 'rgba(180, 123, 27, 0.14)',
    description: "Adams' golden center stream: Creation, Covenants, Temples, Incarnation, Cross & Early Church.",
  },
  {
    id: 'patriarchs',
    label: 'Patriarchs & Lifespans',
    shortLabel: 'Patriarchs',
    color: '#2F7D6D',
    softBg: 'rgba(47, 125, 109, 0.13)',
    description: 'Genesis 5 & 11 lifespan bars revealing exact overlaps (Adam↔Lamech, Shem↔Abraham, Job, Joseph).',
  },
  {
    id: 'israel_judah',
    label: 'Judges, United Monarchy & Judah',
    shortLabel: 'Judah / Judges',
    color: '#7E459E',
    softBg: 'rgba(126, 69, 158, 0.13)',
    description: 'Moses, Joshua, all major Judges, Saul, David, Solomon, all 20 rulers of Judah, Maccabees & Herod.',
  },
  {
    id: 'northern_israel',
    label: 'Northern Kingdom (Israel) & LXX',
    shortLabel: 'N. Israel',
    color: '#C05621',
    softBg: 'rgba(192, 86, 33, 0.13)',
    description: 'All 19 kings of the Northern Kingdom (Jeroboam I to Hoshea, 931–722 BC) & Alexandrian Septuagint.',
  },
  {
    id: 'prophets',
    label: 'Prophets, Wisdom & Scripture',
    shortLabel: 'Prophets',
    color: '#2B6CB0',
    softBg: 'rgba(43, 108, 176, 0.13)',
    description: 'Torah, Psalms, Wisdom, Elijah, Elisha, all Major & Minor Prophets, Dead Sea Scrolls & NT Writers.',
  },
  {
    id: 'egypt_canaan',
    label: 'Egypt, Canaan, Philistia & Aram',
    shortLabel: 'Egypt & Aram',
    color: '#B8860B',
    softBg: 'rgba(184, 134, 11, 0.13)',
    description: 'Pharaonic Egypt, Hyksos, Amarna Letters, Merneptah Stele, Philistia, Tyre, Shishak & Aram-Damascus.',
  },
  {
    id: 'mesopotamia_assyria',
    label: 'Sumer, Hittites & Assyria',
    shortLabel: 'Assyria',
    color: '#A53838',
    softBg: 'rgba(165, 56, 56, 0.13)',
    description: 'Ur III, Hammurabi, Hittites, Shalmaneser III, Tiglath-Pileser III, Sargon II, Sennacherib & Nineveh.',
  },
  {
    id: 'babylon_persia',
    label: 'Babylon (Gold) & Medo-Persia (Silver)',
    shortLabel: 'Babylon / Persia',
    color: '#8B4513',
    softBg: 'rgba(139, 69, 19, 0.13)',
    description: 'Nebuchadnezzar II, Belshazzar, Cyrus the Great, Darius I, Xerxes/Esther & Artaxerxes I.',
  },
  {
    id: 'greece_rome',
    label: 'Greece (Bronze), Rome (Iron) & World',
    shortLabel: 'Greece & Rome',
    color: '#3B5998',
    softBg: 'rgba(59, 89, 152, 0.13)',
    description: 'Olympics (776 BC), Founding of Rome (753 BC), Athens, Alexander, Caesar Augustus, Tiberius, Nero & Titus.',
  },
  {
    id: 'personal',
    label: 'Your Personal Study Pins',
    shortLabel: 'My Pins',
    color: '#1F8A5B',
    softBg: 'rgba(31, 138, 91, 0.15)',
    description: 'Your custom timeline pins and study annotations (stored privately in IndexedDB & synced via backup/Drive).',
  },
];

export const STREAM_BY_ID: Record<SynchronologyStreamId, SynchronologyStreamMeta> = Object.fromEntries(
  SYNCHRONOLOGY_STREAMS.map((s) => [s.id, s])
) as Record<SynchronologyStreamId, SynchronologyStreamMeta>;

export interface EraPreset {
  id: string;
  label: string;
  shortLabel: string;
  startYear: number;
  endYear: number;
  defaultFocusYear: number;
}

export const SYNCHRONOLOGY_ERA_PRESETS: EraPreset[] = [
  { id: 'full', label: 'Full 4,100 Years', shortLabel: 'All Eras', startYear: -4050, endYear: 110, defaultFocusYear: -740 },
  { id: 'creation', label: 'Creation & Flood (4004–2150 BC)', shortLabel: 'Creation/Flood', startYear: -4020, endYear: -2150, defaultFocusYear: -2348 },
  { id: 'patriarchs', label: 'Patriarchs & Job (2450–1550 BC)', shortLabel: 'Patriarchs', startYear: -2460, endYear: -1550, defaultFocusYear: -1900 },
  { id: 'exodus_judges', label: 'Exodus & Judges (1580–1040 BC)', shortLabel: 'Exodus/Judges', startYear: -1580, endYear: -1040, defaultFocusYear: -1446 },
  { id: 'monarchy', label: 'United & Divided Kings (1060–700 BC)', shortLabel: 'Kings', startYear: -1060, endYear: -695, defaultFocusYear: -740 },
  { id: 'prophets_exile', label: 'Prophets, Babylon & Persia (790–420 BC)', shortLabel: 'Exile/Persia', startYear: -790, endYear: -420, defaultFocusYear: -586 },
  { id: 'intertestamental', label: 'Greece, Maccabees & Rome (460–4 BC)', shortLabel: 'Intertestamental', startYear: -460, endYear: 0, defaultFocusYear: -332 },
  { id: 'gospels_church', label: 'Gospels & Early Church (30 BC–AD 100)', shortLabel: 'Gospels/Acts', startYear: -35, endYear: 105, defaultFocusYear: 30 },
];

export const DANIEL_KINGDOM_STYLE: Record<
  NonNullable<SynchronologyEntry['danielKingdom']>,
  { bg: string; fg: string; border: string; short: string }
> = {
  'Gold · Babylon': { bg: '#FEF3C7', fg: '#92400E', border: '#D97706', short: 'Dan 2: Gold (Babylon)' },
  'Silver · Medo-Persia': { bg: '#F1F5F9', fg: '#334155', border: '#64748B', short: 'Dan 2: Silver (Medo-Persia)' },
  'Bronze · Greece': { bg: '#FFEDD5', fg: '#9A3412', border: '#EA580C', short: 'Dan 2: Bronze (Greece)' },
  'Iron · Rome': { bg: '#E2E8F0', fg: '#1E293B', border: '#475569', short: 'Dan 2: Iron (Rome)' },
  'Stone · Kingdom of God': { bg: '#DCFCE7', fg: '#166534', border: '#16A34A', short: 'Dan 2: Eternal Stone Kingdom' },
};

const WORLD_EMPIRE_STREAMS = new Set<SynchronologyStreamId>([
  'egypt_canaan',
  'mesopotamia_assyria',
  'babylon_persia',
  'greece_rome',
]);

let baseSynchronologyCache: SynchronologyEntry[] | null = null;

export function formatYearShort(year: number): string {
  if (year < 0) return `${Math.abs(year)} BC`;
  if (year === 0) return '1 AD';
  return `AD ${year}`;
}

export function formatYearRange(start: number, end: number): string {
  if (start === end) return formatYearShort(start);
  if (start < 0 && end < 0) return `${Math.abs(start)}–${Math.abs(end)} BC`;
  if (start > 0 && end > 0) return `AD ${start}–${end}`;
  return `${formatYearShort(start)} – ${formatYearShort(end)}`;
}

export function formatDateBasisLabel(basis: SynchronologyEntry['dateBasis']): string {
  if (basis === 'explicit_scripture') return 'Explicit Scripture Anchor';
  if (basis === 'ussher_chronology') return 'Adams / Ussher Chronology';
  return 'Estimated Historical';
}

export function getYearBounds(entry: SynchronologyEntry, mode: ChronologyMode): { start: number; end: number } {
  const s = mode === 'ussher' ? entry.ussherStart : entry.historicalStart;
  const e = mode === 'ussher' ? entry.ussherEnd : entry.historicalEnd;
  return s <= e ? { start: s, end: e } : { start: e, end: s };
}

export function mapCustomEventToSynchronology(ev: BiblicalEvent): SynchronologyEntry {
  const start = ev.yearNumeric;
  const end = ev.endYearNumeric !== undefined && ev.endYearNumeric >= start ? ev.endYearNumeric : start;
  return {
    id: ev.id,
    title: ev.title,
    subtitle: `Personal Pin · ${ev.category}`,
    stream: ev.stream || 'personal',
    era: ev.category || 'Personal',
    ussherStart: start,
    ussherEnd: end,
    historicalStart: start,
    historicalEnd: end,
    dateBasis: ev.dateBasis === 'explicit_scripture' ? 'explicit_scripture' : 'estimated_historical',
    dateNote: ev.dateExplanation || 'User-posted chronological study pin.',
    description: ev.description,
    keyVerses: ev.keyVerses || [],
    people: [],
    places: [],
    isUserCreated: true,
  };
}

const SYNC_DATA_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

export async function loadSynchronologyEntries(): Promise<SynchronologyEntry[]> {
  if (!baseSynchronologyCache) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(`./data/synchronology.json?v=${encodeURIComponent(SYNC_DATA_VERSION)}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Failed to load synchronology.json (${res.status})`);
      baseSynchronologyCache = (await res.json()) as SynchronologyEntry[];
    } finally {
      globalThis.clearTimeout(timer);
    }
  }
  const customEvents = await userDb.customTimelineEvents.toArray().catch(() => [] as BiblicalEvent[]);
  const mappedCustom = customEvents.map(mapCustomEventToSynchronology);
  return [...baseSynchronologyCache, ...mappedCustom];
}

export async function deleteCustomTimelineEvent(id: string): Promise<void> {
  await userDb.customTimelineEvents.delete(id);
}

/**
 * Single source of truth for whether a synchronology entry is active at `year`.
 * Multi-year spans match strictly inside `[start, end]`; point events (duration <= 4 yrs)
 * allow a small `pointTolerance` (e.g. ±5 yrs when stepping in 5-year increments across All Eras).
 */
export function isSynchronologyEntryActiveAtYear(
  entry: SynchronologyEntry,
  year: number,
  mode: ChronologyMode,
  pointTolerance = 5
): boolean {
  const { start, end } = getYearBounds(entry, mode);
  if (year >= start && year <= end) return true;
  const isPoint = end - start <= 4;
  if (isPoint) {
    const dist = Math.min(Math.abs(year - start), Math.abs(year - end));
    return dist <= pointTolerance;
  }
  return false;
}

/**
 * Returns ALL synchronology entries active at `year` across every stream,
 * ordered by Adams stream order (Covenant -> Patriarchs -> Judah -> N. Israel -> Prophets -> World Empires -> Personal).
 */
export function getSynchronologySnapshotForYear(
  year: number,
  mode: ChronologyMode,
  entries: SynchronologyEntry[],
  pointTolerance = 10
): SynchronologyEntry[] {
  const streamOrder = new Map(SYNCHRONOLOGY_STREAMS.map((s, i) => [s.id, i]));
  const matched: Array<{ entry: SynchronologyEntry; exact: boolean; dist: number }> = [];

  for (const entry of entries) {
    if (!isSynchronologyEntryActiveAtYear(entry, year, mode, pointTolerance)) continue;
    const { start, end } = getYearBounds(entry, mode);
    if (year >= start && year <= end) {
      matched.push({ entry, exact: true, dist: 0 });
    } else {
      const dist = Math.min(Math.abs(year - start), Math.abs(year - end));
      matched.push({ entry, exact: false, dist });
    }
  }

  matched.sort((a, b) => {
    const sa = streamOrder.get(a.entry.stream) ?? 99;
    const sb = streamOrder.get(b.entry.stream) ?? 99;
    if (sa !== sb) return sa - sb;
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    if (a.dist !== b.dist) return a.dist - b.dist;
    return getYearBounds(a.entry, mode).start - getYearBounds(b.entry, mode).start;
  });

  return matched.map((m) => m.entry);
}

export interface VerseSynchronologyContext {
  anchorYear: number;
  ussherYearLabel: string;
  historicalYearLabel: string;
  directEntries: SynchronologyEntry[];
  rulingEmpires: SynchronologyEntry[];
  contemporaryLeaders: SynchronologyEntry[];
  danielKingdom: SynchronologyEntry['danielKingdom'] | null;
}

/**
 * Returns whether a synchronology entry belongs to the historical writing/setting era
 * of `bookId` (rather than being an earlier OT event merely cited theologically in an NT verse,
 * such as COL.1.16 cited under Creation 4004 BC!).
 */
function isChronologicallyNativeToBook(bookId: string, entry: SynchronologyEntry, mode: ChronologyMode): boolean {
  const book = BOOK_BY_ID[bookId];
  const bookEra = BOOK_CHRONOLOGY[bookId];
  const b = getYearBounds(entry, mode);
  const mid = Math.round((b.start + b.end) / 2);

  if (book?.testament === 'NT') {
    return mid >= -15;
  }
  // Long-span OT historical books naturally cover multi-century ranges
  if (bookId === 'GEN') return b.end <= -1550;
  if (bookId === '1CH' || bookId === '2CH') return b.start <= -500;
  if (bookId === '1KI' || bookId === '2KI') return b.start >= -1060 && b.end <= -530;
  if (bookId === 'JDG') return b.start >= -1460 && b.end <= -1040;
  if (bookId === 'PSA') return b.start >= -1500 && b.end <= -400;
  if (bookId === 'DAN') return b.start >= -620 && b.end <= -520;

  if (bookEra) {
    return Math.abs(mid - bookEra.anchorYear) <= 180;
  }
  return true;
}

export function getSynchronologyForVerse(
  canonicalId: string,
  entries: SynchronologyEntry[],
  mode: ChronologyMode = 'historical'
): VerseSynchronologyContext {
  const [bookId, chStr] = canonicalId.split('.');
  const chPrefix = `${bookId}.${chStr}.`;
  const bookPrefix = `${bookId}.`;

  const exactMatches = entries.filter((e) => e.keyVerses.includes(canonicalId));
  const chapterMatches = entries.filter(
    (e) => !exactMatches.includes(e) && e.keyVerses.some((v) => v.startsWith(chPrefix))
  );
  const bookMatches = entries.filter(
    (e) => !exactMatches.includes(e) && !chapterMatches.includes(e) && e.keyVerses.some((v) => v.startsWith(bookPrefix))
  );

  // Separate historically native entries (same era as the book) from cross-era theological echoes (e.g. COL.1.16 on Creation)
  const nativeExact = exactMatches.filter((e) => isChronologicallyNativeToBook(bookId, e, mode));
  const nativeChapter = chapterMatches.filter((e) => isChronologicallyNativeToBook(bookId, e, mode));
  const nativeBook = bookMatches.filter((e) => isChronologicallyNativeToBook(bookId, e, mode));

  const directEntries = [...nativeExact, ...nativeChapter, ...nativeBook].slice(0, 6);
  const primaryMatch = nativeExact[0] || nativeChapter[0] || nativeBook[0] || null;
  const bookEra = BOOK_CHRONOLOGY[bookId];

  const anchorYear = primaryMatch
    ? Math.round((getYearBounds(primaryMatch, mode).start + getYearBounds(primaryMatch, mode).end) / 2)
    : bookEra?.anchorYear ?? -700;

  const ussherYearLabel = primaryMatch
    ? formatYearRange(primaryMatch.ussherStart, primaryMatch.ussherEnd)
    : formatYearShort(anchorYear);
  const historicalYearLabel = primaryMatch
    ? formatYearRange(primaryMatch.historicalStart, primaryMatch.historicalEnd)
    : bookEra?.dateRange || formatYearShort(anchorYear);

  const snapshot = getSynchronologySnapshotForYear(anchorYear, mode, entries, 12);
  const rulingEmpires = snapshot.filter((e) => WORLD_EMPIRE_STREAMS.has(e.stream));
  const contemporaryLeaders = snapshot
    .filter((e) => !WORLD_EMPIRE_STREAMS.has(e.stream) && e.stream !== 'personal')
    .slice(0, 8);
  const danielKingdom =
    snapshot.find((e) => e.danielKingdom && WORLD_EMPIRE_STREAMS.has(e.stream))?.danielKingdom ||
    snapshot.find((e) => e.danielKingdom)?.danielKingdom ||
    null;

  return {
    anchorYear,
    ussherYearLabel,
    historicalYearLabel,
    directEntries,
    rulingEmpires,
    contemporaryLeaders,
    danielKingdom,
  };
}

function normalizeEntityBaseName(raw: string): string {
  return raw.split('(')[0].trim().toLowerCase();
}

export interface PersonContemporaryItem {
  personId?: string;
  name: string;
  entryTitle: string;
  stream: SynchronologyStreamId;
  yearRange: string;
}

export interface PersonSynchronologySummary {
  matchedEntries: SynchronologyEntry[];
  ussherSpan: { start: number; end: number } | null;
  historicalSpan: { start: number; end: number } | null;
  anchorYear: number | null;
  lifespanYears: number | null;
  rulingEmpires: SynchronologyEntry[];
  contemporaries: PersonContemporaryItem[];
  danielKingdoms: Array<NonNullable<SynchronologyEntry['danielKingdom']>>;
}

export function getContemporariesForPerson(
  personName: string,
  entries: SynchronologyEntry[],
  mode: ChronologyMode = 'historical',
  personId?: string,
  personAlts: string[] = []
): PersonSynchronologySummary {
  const fullLower = personName.trim().toLowerCase();
  const base = normalizeEntityBaseName(personName);
  const altLowers = new Set(personAlts.map((a) => a.trim().toLowerCase()).filter((a) => a.length >= 3));
  if ((!fullLower || fullLower.length < 2) && !personId) {
    return {
      matchedEntries: [],
      ussherSpan: null,
      historicalSpan: null,
      anchorYear: null,
      lifespanYears: null,
      rulingEmpires: [],
      contemporaries: [],
      danielKingdoms: [],
    };
  }

  const matchedEntries = entries.filter((e) => {
    const linkIds = e.personLinks ? Object.values(e.personLinks) : [];
    // When a canonical personId is known and this entry has verified personLinks, match strictly by exact ID!
    // This guarantees zero cross-linking between namesakes (e.g. Jesus Christ vs Jesus (Justus), Patriarch Jacob vs father of Joseph).
    if (personId && linkIds.length > 0) {
      return linkIds.includes(personId);
    }
    return e.people.some((p) => {
      const pl = p.trim().toLowerCase();
      if (pl === fullLower) return true;
      if (altLowers.has(pl)) return true;
      // Only allow base-name fallback when NO personId was supplied (e.g. quick text lookup)
      if (!personId) {
        const pb = normalizeEntityBaseName(p);
        return pb === base || (base.length >= 5 && pb.split(/\s+/).includes(base));
      }
      return false;
    });
  });

  if (matchedEntries.length === 0) {
    return {
      matchedEntries: [],
      ussherSpan: null,
      historicalSpan: null,
      anchorYear: null,
      lifespanYears: null,
      rulingEmpires: [],
      contemporaries: [],
      danielKingdoms: [],
    };
  }

  // Prefer entries directly titled after this person (e.g. Jesus Christ -> Incarnation & Ministry 5 BC–AD 30, not Herod 37–4 BC!)
  const nameTokens = base.split(/\s+/).filter((t) => t.length >= 4);
  const titleMatched = matchedEntries.filter((e) => {
    const tl = e.title.toLowerCase();
    return tl.includes(base) || nameTokens.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(tl));
  });
  const bioStreams = matchedEntries.filter(
    (e) =>
      e.stream === 'covenant' ||
      e.stream === 'patriarchs' ||
      e.stream === 'israel_judah' ||
      e.stream === 'northern_israel' ||
      e.stream === 'prophets'
  );
  const spanSource = titleMatched.length > 0 ? titleMatched : bioStreams.length > 0 ? bioStreams : matchedEntries;

  const ussherStart = Math.min(...spanSource.map((e) => e.ussherStart));
  const ussherEnd = Math.max(...spanSource.map((e) => e.ussherEnd));
  const historicalStart = Math.min(...spanSource.map((e) => e.historicalStart));
  const historicalEnd = Math.max(...spanSource.map((e) => e.historicalEnd));
  const lifespanYears = spanSource.find((e) => e.lifespanYears != null)?.lifespanYears ?? null;

  const activeStart = mode === 'ussher' ? ussherStart : historicalStart;
  const activeEnd = mode === 'ussher' ? ussherEnd : historicalEnd;
  const anchorYear = Math.round((activeStart + activeEnd) / 2);

  // Find all entries overlapping [activeStart, activeEnd]
  const overlapping = entries.filter((e) => {
    const b = getYearBounds(e, mode);
    return b.start <= activeEnd && b.end >= activeStart;
  });

  const rulingEmpires = overlapping
    .filter((e) => WORLD_EMPIRE_STREAMS.has(e.stream))
    .sort((a, b) => getYearBounds(a, mode).start - getYearBounds(b, mode).start);

  const danielSet = new Set<NonNullable<SynchronologyEntry['danielKingdom']>>();
  for (const e of overlapping) {
    if (e.danielKingdom) danielSet.add(e.danielKingdom);
  }

  const seenKeys = new Set<string>([personId ? `id:${personId}` : `name:${fullLower}`]);
  const contemporaries: PersonContemporaryItem[] = [];
  for (const e of overlapping) {
    const b = getYearBounds(e, mode);
    const yr = formatYearRange(b.start, b.end);
    for (const p of e.people) {
      const pid = e.personLinks?.[p];
      if (personId && pid === personId) continue;
      const pl = p.trim().toLowerCase();
      if (!pid && pl === fullLower) continue;
      const key = pid ? `id:${pid}` : `name:${pl}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      contemporaries.push({
        personId: pid,
        name: p,
        entryTitle: e.title,
        stream: e.stream,
        yearRange: yr,
      });
    }
  }

  return {
    matchedEntries: matchedEntries.sort((a, b) => getYearBounds(a, mode).start - getYearBounds(b, mode).start),
    ussherSpan: { start: ussherStart, end: ussherEnd },
    historicalSpan: { start: historicalStart, end: historicalEnd },
    anchorYear,
    lifespanYears,
    rulingEmpires,
    contemporaries: contemporaries.slice(0, 28),
    danielKingdoms: Array.from(danielSet),
  };
}

export interface PlaceSynchronologySummary {
  entries: SynchronologyEntry[];
  empires: SynchronologyEntry[];
  danielKingdoms: Array<NonNullable<SynchronologyEntry['danielKingdom']>>;
  earliestYear: number | null;
}

export function getHistoricalEmpiresForPlace(
  placeName: string,
  entries: SynchronologyEntry[],
  mode: ChronologyMode = 'historical'
): PlaceSynchronologySummary {
  const base = normalizeEntityBaseName(placeName);
  if (!base || base.length < 2) {
    return { entries: [], empires: [], danielKingdoms: [], earliestYear: null };
  }

  const matched = entries
    .filter((e) =>
      e.places.some((pl) => {
        const plb = normalizeEntityBaseName(pl);
        return plb === base || (base.length >= 5 && (plb.includes(base) || base.includes(plb)));
      })
    )
    .sort((a, b) => getYearBounds(a, mode).start - getYearBounds(b, mode).start);

  const empires = matched.filter((e) => WORLD_EMPIRE_STREAMS.has(e.stream));
  const danielSet = new Set<NonNullable<SynchronologyEntry['danielKingdom']>>();
  for (const e of matched) {
    if (e.danielKingdom) danielSet.add(e.danielKingdom);
  }

  return {
    entries: matched,
    empires,
    danielKingdoms: Array.from(danielSet),
    earliestYear: matched.length > 0 ? getYearBounds(matched[0], mode).start : null,
  };
}

/**
 * Formats verified local Adams-style synchronological context for Local AI RAG (100% offline, zero cloud AI).
 */
export function formatSynchronologyRagContext(
  canonicalId: string,
  question: string,
  entries: SynchronologyEntry[]
): string {
  const ctx = getSynchronologyForVerse(canonicalId, entries, 'historical');
  const lines: string[] = [];
  lines.push(
    `Synchronological Anchor: c. ${ctx.historicalYearLabel} (Adams/Ussher: ${ctx.ussherYearLabel})${
      ctx.danielKingdom ? ` · Prophetic Empire Era: ${ctx.danielKingdom}` : ''
    }`
  );
  if (ctx.rulingEmpires.length > 0) {
    lines.push(
      `Parallel World Empires: ${ctx.rulingEmpires
        .slice(0, 4)
        .map((e) => `${e.title} (${formatYearRange(e.historicalStart, e.historicalEnd)})`)
        .join(' | ')}`
    );
  }
  if (ctx.contemporaryLeaders.length > 0) {
    lines.push(
      `Biblical Contemporaries: ${ctx.contemporaryLeaders
        .slice(0, 5)
        .map((e) => `${e.title} [${STREAM_BY_ID[e.stream].shortLabel}]`)
        .join(' | ')}`
    );
  }

  // Also check if the user's question directly mentions a specific person/place/empire in the synchronology
  const qLow = question.toLowerCase();
  const extraHits = entries
    .filter(
      (e) =>
        !ctx.rulingEmpires.includes(e) &&
        !ctx.contemporaryLeaders.includes(e) &&
        (e.people.some((p) => p.length >= 4 && qLow.includes(p.toLowerCase())) ||
          e.places.some((pl) => pl.length >= 4 && qLow.includes(pl.toLowerCase())))
    )
    .slice(0, 3);
  if (extraHits.length > 0) {
    lines.push(
      `Matched Historical Records: ${extraHits
        .map((e) => `${e.title} (${formatYearRange(e.historicalStart, e.historicalEnd)}; Ussher: ${formatYearRange(e.ussherStart, e.ussherEnd)})`)
        .join(' | ')}`
    );
  }

  return lines.join('\n');
}
