import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookA,
  BookMarked,
  BookOpen,
  Calculator,
  Clock,
  Columns4,
  Flame,
  HandHeart,
  MapPin,
  Printer,
  Scale,
  ScrollText,
  Search,
  Sparkles,
  StickyNote,
  User,
  X,
} from 'lucide-react';
import type {
  BiblePrayerEntry,
  BiblicalMeasureEntry,
  BookOverviewEntry,
  DictionarySourceTag,
  FullDictionaryEntry,
  GospelHarmonyEntry,
  LexiconWord,
  ProphecyFulfillmentEntry,
  ProphecyFulfillmentType,
  StudySectionDeepLink,
  StudySectionsDataset,
  StudySectionTab,
  SynchronologyEntry,
} from '../types/models';
import { formatCanonicalRef, parseCanonicalId } from '../data/books';
import { loadBibleTranslation, loadStrongsLexicon, type BibleTextData } from '../engines/dataLoader';
import { printStudyDocument } from '../engines/printHelper';
import {
  STREAM_BY_ID,
  formatYearRange,
  formatYearShort,
  loadSynchronologyEntries,
} from '../engines/synchronologyEngine';
import {
  buildLexiconSearchIndex,
  compileSearchQuery,
  escapeRegex,
  scoreIndexedLexiconWord,
  scoreTextField,
} from '../engines/searchRanking';
import {
  convertBiblicalMeasure,
  EMPTY_STUDY_SECTIONS,
  formatFulfillmentLabel,
  loadBookOverviews,
  loadFullBibleDictionary,
  loadStudySections,
  runBibleConcordance,
  searchFullDictionary,
} from '../engines/studySectionsEngine';

export interface StudySectionsWorkspaceProps {
  primaryTranslation: string;
  deepLink: StudySectionDeepLink | null;
  mobileInitialDetail?: boolean;
  onNavigateVerse: (canonicalId: string) => void;
  onOpenWordStudy: (strongsNumber: string) => void;
  onOpenPerson: (personId: string) => void;
  onOpenPlace: (placeId: string) => void;
  onOpenTimelineAtYear: (year: number, syncId?: string) => void;
  onCreateNote: (
    title: string,
    folder: string,
    body: string,
    links?: { linkedEntityIds?: string[] }
  ) => void;
  onAskLocalAI: (prompt: string) => void;
}

const STUDY_TABS: Array<{
  id: StudySectionTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'books', label: 'Book Overviews', shortLabel: 'Books (66)', icon: BookMarked },
  { id: 'dictionary', label: 'Bible Dictionary', shortLabel: 'Dictionary', icon: BookA },
  { id: 'concordance', label: 'Full Concordance', shortLabel: 'Concordance', icon: Search },
  { id: 'prayers', label: 'Prayers of the Bible', shortLabel: 'Prayers', icon: HandHeart },
  { id: 'harmony', label: 'Harmony of the Gospels', shortLabel: 'Gospel Harmony', icon: Columns4 },
  { id: 'measures', label: 'Weights, Measures & Currency', shortLabel: 'Weights & Measures', icon: Scale },
  { id: 'prophecies', label: 'Prophecies & Fulfillments', shortLabel: 'Prophecies', icon: Flame },
];

const ALPHABET = [
  'ALL',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'Y', 'Z',
];

const CONCORDANCE_QUICK_WORDS = [
  'grace',
  'faith',
  'covenant',
  'love',
  'shepherd',
  'blood',
  'kingdom',
  'righteousness',
  'mercy',
  'peace',
  'redeem',
  'light',
];

const MEASURE_PRESETS: Array<{ label: string; unitId: string; amount: number; ref: string }> = [
  { label: "Noah's Ark Length (300 cubits)", unitId: 'meas-cubit', amount: 300, ref: 'GEN.6.15' },
  { label: 'Goliath Height (6.5 cubits)', unitId: 'meas-cubit', amount: 6.5, ref: '1SA.17.4' },
  { label: 'Unforgiving Servant (10,000 talents)', unitId: 'meas-talent-weight', amount: 10000, ref: 'MAT.18.24' },
  { label: "Mary's Spikenard (300 denarii)", unitId: 'meas-denarius', amount: 300, ref: 'JHN.12.5' },
  { label: "Widow's Offering (2 lepta)", unitId: 'meas-lepton', amount: 2, ref: 'MRK.12.42' },
  { label: 'Cana Stone Water Jars (18 firkins)', unitId: 'meas-metretes', amount: 18, ref: 'JHN.2.6' },
  { label: 'Road to Emmaus (60 furlongs)', unitId: 'meas-stadion', amount: 60, ref: 'LUK.24.13' },
];

function getVerseFromBible(bible: BibleTextData | null, cid: string): string {
  if (!bible) return '';
  const parsed = parseCanonicalId(cid);
  if (!parsed) return '';
  return bible[parsed.bookId]?.[parsed.chapter - 1]?.[parsed.verse - 1] || '';
}

function renderHighlightedText(text: string, query: string, matchMode: 'word' | 'contains'): React.ReactNode {
  const clean = query.trim();
  if (clean.length < 2) return text;
  const escaped = escapeRegex(clean).replace(/\s+/g, '\\s+');
  const pattern = matchMode === 'word' ? `(\\b${escaped}\\b)` : `(${escaped})`;
  const rx = new RegExp(pattern, 'gi');
  const parts = text.split(rx);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="px-0.5 rounded bg-amber-300/70 dark:bg-amber-600/50 text-inherit font-semibold">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

function fulfillmentBadgeStyle(type: ProphecyFulfillmentType): string {
  switch (type) {
    case 'explicit_fulfillment':
      return 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700';
    case 'historical_fulfillment':
      return 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-700';
    case 'typological':
      return 'bg-purple-100 text-purple-900 border-purple-300 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-700';
    case 'future_promise':
      return 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700';
  }
}

export const StudySectionsWorkspace: React.FC<StudySectionsWorkspaceProps> = ({
  primaryTranslation,
  deepLink,
  mobileInitialDetail = false,
  onNavigateVerse,
  onOpenWordStudy,
  onOpenPerson,
  onOpenPlace,
  onOpenTimelineAtYear,
  onCreateNote,
  onAskLocalAI,
}) => {
  const [activeTab, setActiveTab] = useState<StudySectionTab>('books');
  const [dataset, setDataset] = useState<StudySectionsDataset>(EMPTY_STUDY_SECTIONS);
  const [bookOverviews, setBookOverviews] = useState<BookOverviewEntry[]>([]);
  const [fullDictionary, setFullDictionary] = useState<FullDictionaryEntry[]>([]);
  const [dictLoading, setDictLoading] = useState(false);
  const [syncEntries, setSyncEntries] = useState<SynchronologyEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [bible, setBible] = useState<BibleTextData | null>(null);
  const [lexiconList, setLexiconList] = useState<LexiconWord[]>([]);

  // Mobile master/detail toggle for split-pane tabs
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(mobileInitialDetail);

  // Tab 0: Book Overviews (All 66 Books — Option A Editorial Dossier)
  const [bookQuery, setBookQuery] = useState('');
  const [bookTestament, setBookTestament] = useState<'ALL' | 'OT' | 'NT'>('ALL');
  const [bookGenre, setBookGenre] = useState('ALL');
  const [selectedBookId, setSelectedBookId] = useState('ISA');

  // Tab 1: Full Concordance state
  const [concQuery, setConcQuery] = useState('grace');
  const [concTestament, setConcTestament] = useState<'ALL' | 'OT' | 'NT'>('ALL');
  const [concBookId, setConcBookId] = useState<string>('');
  const [concMatchMode, setConcMatchMode] = useState<'word' | 'contains'>('word');

  // Tab 2: Complete Bible Dictionary state (Option 2: Easton's + Smith's + Curated)
  const [dictQuery, setDictQuery] = useState('');
  const [dictLetter, setDictLetter] = useState('ALL');
  const [dictSource, setDictSource] = useState<'ALL' | DictionarySourceTag>('ALL');
  const [dictCategory, setDictCategory] = useState('ALL');
  const [dictLimit, setDictLimit] = useState(150);
  const [selectedDictId, setSelectedDictId] = useState('dict-abba');

  // Tab 3: Prayers state
  const [prayerQuery, setPrayerQuery] = useState('');
  const [prayerTestament, setPrayerTestament] = useState<'ALL' | 'OT' | 'NT'>('ALL');
  const [prayerCategory, setPrayerCategory] = useState('ALL');
  const [selectedPrayerId, setSelectedPrayerId] = useState('pray-lords-prayer');

  // Tab 4: Gospel Harmony state
  const [harmonyQuery, setHarmonyQuery] = useState('');
  const [harmonyPeriod, setHarmonyPeriod] = useState('ALL');
  const [harmonyCoverage, setHarmonyCoverage] = useState<'ALL' | 'ALL4' | '3PLUS'>('ALL');
  const [selectedHarmonyId, setSelectedHarmonyId] = useState('harm-feeding-5000');

  // Tab 5: Weights, Measures & Currency state
  const [measureQuery, setMeasureQuery] = useState('');
  const [measureCategory, setMeasureCategory] = useState('ALL');
  const [selectedMeasureId, setSelectedMeasureId] = useState('meas-cubit');
  const [convertAmountStr, setConvertAmountStr] = useState('300');

  // Tab 6: Prophecies & Fulfillments state
  const [prophecyQuery, setProphecyQuery] = useState('');
  const [prophecyCategory, setProphecyCategory] = useState('ALL');
  const [prophecyType, setProphecyType] = useState<'ALL' | ProphecyFulfillmentType>('ALL');
  const [selectedProphecyId, setSelectedProphecyId] = useState('proph-bethlehem-birth');

  // Load Study Sections + Book Overviews + Synchronology + Complete Dictionary + Strong's
  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      loadStudySections(),
      loadBookOverviews(),
      loadSynchronologyEntries().catch(() => [] as SynchronologyEntry[]),
      loadStrongsLexicon().catch(() => ({ list: [] as LexiconWord[] })),
    ]).then(([data, books, syncs, lex]) => {
      if (!alive) return;
      setDataset(data);
      setBookOverviews(books);
      setSyncEntries(syncs);
      setLexiconList(lex.list);
      if (data.prayers.length > 0 && !data.prayers.some((p) => p.id === selectedPrayerId)) {
        setSelectedPrayerId(data.prayers[0].id);
      }
      if (data.harmony.length > 0 && !data.harmony.some((h) => h.id === selectedHarmonyId)) {
        setSelectedHarmonyId(data.harmony[0].id);
      }
      if (data.measures.length > 0 && !data.measures.some((m) => m.id === selectedMeasureId)) {
        setSelectedMeasureId(data.measures[0].id);
      }
      if (data.prophecies.length > 0 && !data.prophecies.some((pr) => pr.id === selectedProphecyId)) {
        setSelectedProphecyId(data.prophecies[0].id);
      }
      setLoading(false);
    });

    // Load complete Easton's + Smith's + Curated dictionary (~6,031 entries) asynchronously so UI opens instantly
    setDictLoading(true);
    loadFullBibleDictionary()
      .then((entries) => {
        if (!alive) return;
        setFullDictionary(entries);
        setDictLoading(false);
      })
      .catch(() => {
        if (alive) setDictLoading(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    loadBibleTranslation(primaryTranslation).then((b) => {
      if (alive) setBible(b);
    });
    return () => {
      alive = false;
    };
  }, [primaryTranslation]);

  // Honor deep links from Bible Inspector, Knowledge Graph, People, Places, Discover, etc.
  useEffect(() => {
    if (!deepLink) return;
    setActiveTab(deepLink.tab);
    if (deepLink.tab === 'books') {
      if (deepLink.itemId) {
        setSelectedBookId(deepLink.itemId.toUpperCase());
        setBookQuery('');
        setBookTestament('ALL');
        setBookGenre('ALL');
        setMobileShowDetail(true);
      }
    } else if (deepLink.tab === 'concordance') {
      if (deepLink.query) {
        setConcQuery(deepLink.query);
        setConcBookId('');
        setConcTestament('ALL');
      }
    } else if (deepLink.tab === 'dictionary' && deepLink.itemId) {
      setSelectedDictId(deepLink.itemId);
      setDictQuery('');
      setDictLetter('ALL');
      setDictSource('ALL');
      setDictCategory('ALL');
      setMobileShowDetail(true);
    } else if (deepLink.tab === 'prayers' && deepLink.itemId) {
      setSelectedPrayerId(deepLink.itemId);
      setPrayerQuery('');
      setPrayerTestament('ALL');
      setPrayerCategory('ALL');
      setMobileShowDetail(true);
    } else if (deepLink.tab === 'harmony' && deepLink.itemId) {
      setSelectedHarmonyId(deepLink.itemId);
      setHarmonyQuery('');
      setHarmonyPeriod('ALL');
      setHarmonyCoverage('ALL');
      setMobileShowDetail(true);
    } else if (deepLink.tab === 'measures' && deepLink.itemId) {
      setSelectedMeasureId(deepLink.itemId);
      setMeasureQuery('');
      setMeasureCategory('ALL');
      setConvertAmountStr('1');
    } else if (deepLink.tab === 'prophecies' && deepLink.itemId) {
      setSelectedProphecyId(deepLink.itemId);
      setProphecyQuery('');
      setProphecyCategory('ALL');
      setProphecyType('ALL');
      setMobileShowDetail(true);
    }
  }, [deepLink?.nonce]);

  // ── 1. Concordance computations ─────────────────────────────────────────────
  const concordanceResult = useMemo(() => {
    if (!bible || activeTab !== 'concordance') return null;
    return runBibleConcordance(bible, concQuery, {
      testament: concTestament,
      bookId: concBookId || undefined,
      matchMode: concMatchMode,
      maxResults: 350,
    });
  }, [bible, activeTab, concQuery, concTestament, concBookId, concMatchMode]);

  const lexIndex = useMemo(() => buildLexiconSearchIndex(lexiconList), [lexiconList]);

  const matchingStrongsForConc = useMemo(() => {
    if (activeTab !== 'concordance' || concQuery.trim().length < 2 || lexIndex.length === 0) return [];
    const cq = compileSearchQuery(concQuery);
    if (!cq.folded) return [];
    const scored: Array<{ w: LexiconWord; score: number }> = [];
    for (const idx of lexIndex) {
      const sc = scoreIndexedLexiconWord(idx, cq, 0);
      if (sc >= 300) scored.push({ w: idx.word, score: sc });
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.w);
  }, [activeTab, concQuery, lexIndex]);

  // ── 0. Book Overviews (All 66 Books) computations ───────────────────────────
  const bookGenres = useMemo(
    () => ['ALL', ...Array.from(new Set(bookOverviews.map((b) => b.genre)))],
    [bookOverviews]
  );

  const filteredBooks = useMemo(() => {
    const q = compileSearchQuery(bookQuery);
    const list = bookOverviews.filter(
      (b) =>
        (bookTestament === 'ALL' || b.testament === bookTestament) &&
        (bookGenre === 'ALL' || b.genre === bookGenre)
    );
    if (!q.folded) return list;
    return list
      .map((b) => {
        const sc = Math.max(
          scoreTextField(b.name, q, { exact: 1080, startWord: 960, prefix: 860, word: 740, substring: 260 }),
          scoreTextField(b.author, q, { exact: 800, word: 600, substring: 180 }),
          scoreTextField(b.genre, q, { word: 480, substring: 160 }),
          scoreTextField(b.bigIdea + ' ' + b.summary, q, { word: 340, allTokens: 260, substring: 100 }),
          scoreTextField(b.manuscripts.map((m) => `${m.name} ${m.catalogId}`).join(' '), q, { word: 500, substring: 200 })
        );
        return { b, sc };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || a.b.order - b.b.order)
      .map((x) => x.b);
  }, [bookOverviews, bookTestament, bookGenre, bookQuery]);

  const activeBook: BookOverviewEntry | undefined =
    bookOverviews.find((b) => b.bookId === selectedBookId) || filteredBooks[0];

  const activeBookEmpires = useMemo(() => {
    if (!activeBook || syncEntries.length === 0) return [];
    const s = Math.min(activeBook.spanStartYear, activeBook.spanEndYear);
    const e = Math.max(activeBook.spanStartYear, activeBook.spanEndYear);
    const worldStreams = new Set(['egypt_canaan', 'mesopotamia_assyria', 'babylon_persia', 'greece_rome']);
    return syncEntries
      .filter(
        (entry) =>
          worldStreams.has(entry.stream) &&
          entry.historicalStart <= e &&
          entry.historicalEnd >= s
      )
      .slice(0, 6);
  }, [activeBook, syncEntries]);

  // ── 2. Complete Bible Dictionary (Easton's + Smith's + Curated) ─────────────
  const effectiveDictEntries = useMemo<FullDictionaryEntry[]>(() => {
    if (fullDictionary.length > 0) return fullDictionary;
    // Fallback to the 107 bundled curated entries while full 6,031-entry JSON loads
    return dataset.dictionary.map((d) => ({
      id: d.id,
      term: d.term,
      letter: d.term[0]?.toUpperCase() || '#',
      category: d.category,
      summary: d.summary,
      sources: ['Curated'] as DictionarySourceTag[],
      curated: d.definition,
      strongsNumbers: d.strongsNumbers,
      keyVerses: d.keyVerses,
      relatedTerms: d.relatedTerms,
    }));
  }, [fullDictionary, dataset.dictionary]);

  const dictCategories = useMemo(
    () => ['ALL', ...Array.from(new Set(effectiveDictEntries.map((d) => d.category))).sort()],
    [effectiveDictEntries]
  );

  const dictSearchResult = useMemo(
    () =>
      searchFullDictionary(dictQuery, effectiveDictEntries, {
        letter: dictLetter,
        source: dictSource,
        category: dictCategory,
        limit: dictLimit,
      }),
    [dictQuery, effectiveDictEntries, dictLetter, dictSource, dictCategory, dictLimit]
  );

  const filteredDict = dictSearchResult.items;

  const activeDict: FullDictionaryEntry | undefined =
    effectiveDictEntries.find((d) => d.id === selectedDictId) || filteredDict[0];

  // ── 3. Prayers computations ─────────────────────────────────────────────────
  const prayerCategories = useMemo(
    () => ['ALL', ...Array.from(new Set(dataset.prayers.map((p) => p.category))).sort()],
    [dataset.prayers]
  );

  const filteredPrayers = useMemo(() => {
    const q = compileSearchQuery(prayerQuery);
    const list = dataset.prayers.filter(
      (p) =>
        (prayerTestament === 'ALL' || p.testament === prayerTestament) &&
        (prayerCategory === 'ALL' || p.category === prayerCategory)
    );
    if (!q.folded) return list;
    return list
      .map((p) => {
        const sc = Math.max(
          scoreTextField(p.title, q, { exact: 1020, startWord: 920, prefix: 820, word: 700, substring: 280 }),
          scoreTextField(p.speaker, q, { exact: 880, word: 680, substring: 240 }),
          scoreTextField(p.occasion, q, { word: 450, substring: 150 }),
          scoreTextField(p.keyThemes.join(' '), q, { word: 420, substring: 150 }),
          scoreTextField(p.summary, q, { word: 280, substring: 90 })
        );
        return { p, sc };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.p);
  }, [dataset.prayers, prayerTestament, prayerCategory, prayerQuery]);

  const activePrayer: BiblePrayerEntry | undefined =
    dataset.prayers.find((p) => p.id === selectedPrayerId) || filteredPrayers[0];

  // ── 4. Gospel Harmony computations ──────────────────────────────────────────
  const harmonyPeriods = useMemo(
    () => ['ALL', ...Array.from(new Set(dataset.harmony.map((h) => h.period)))],
    [dataset.harmony]
  );

  const filteredHarmony = useMemo(() => {
    const q = compileSearchQuery(harmonyQuery);
    const list = dataset.harmony.filter((h) => {
      if (harmonyPeriod !== 'ALL' && h.period !== harmonyPeriod) return false;
      const gCount = [h.matthew, h.mark, h.luke, h.john].filter((g) => g.length > 0).length;
      if (harmonyCoverage === 'ALL4' && gCount < 4) return false;
      if (harmonyCoverage === '3PLUS' && gCount < 3) return false;
      return true;
    });
    if (!q.folded) return list;
    return list
      .map((h) => {
        const sc = Math.max(
          scoreTextField(h.title, q, { exact: 1020, startWord: 920, prefix: 820, word: 700, substring: 280 }),
          scoreTextField(h.location, q, { exact: 780, word: 580, substring: 200 }),
          scoreTextField(h.period, q, { word: 420, substring: 150 }),
          scoreTextField(h.summary, q, { word: 320, substring: 100 })
        );
        return { h, sc };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || a.h.order - b.h.order)
      .map((x) => x.h);
  }, [dataset.harmony, harmonyPeriod, harmonyCoverage, harmonyQuery]);

  const activeHarmony: GospelHarmonyEntry | undefined =
    dataset.harmony.find((h) => h.id === selectedHarmonyId) || filteredHarmony[0];

  // ── 5. Weights, Measures & Currency computations ────────────────────────────
  const measureCategories = useMemo(
    () => ['ALL', 'Length & Distance', 'Dry Volume', 'Liquid Volume', 'Weights', 'Currency & Coins'],
    []
  );

  const filteredMeasures = useMemo(() => {
    const q = compileSearchQuery(measureQuery);
    const list = dataset.measures.filter((m) => measureCategory === 'ALL' || m.category === measureCategory);
    if (!q.folded) return list;
    return list
      .map((m) => {
        const sc = Math.max(
          scoreTextField(m.name, q, { exact: 1040, startWord: 940, prefix: 840, word: 720, substring: 300 }),
          scoreTextField(m.altNames.join(' '), q, { exact: 920, word: 680, substring: 220 }),
          scoreTextField(m.matchKeywords.join(' '), q, { exact: 880, word: 640, substring: 200 }),
          scoreTextField(m.notes, q, { word: 280, substring: 90 })
        );
        return { m, sc };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.m);
  }, [dataset.measures, measureCategory, measureQuery]);

  const activeMeasure: BiblicalMeasureEntry | undefined =
    dataset.measures.find((m) => m.id === selectedMeasureId) || filteredMeasures[0];

  const convertedMeasure = useMemo(() => {
    if (!activeMeasure) return null;
    const parsed = Number(convertAmountStr);
    return convertBiblicalMeasure(activeMeasure, Number.isFinite(parsed) && parsed > 0 ? parsed : 1);
  }, [activeMeasure, convertAmountStr]);

  // ── 6. Prophecies & Fulfillments computations ───────────────────────────────
  const prophecyCategories = useMemo(
    () => ['ALL', ...Array.from(new Set(dataset.prophecies.map((p) => p.category))).sort()],
    [dataset.prophecies]
  );

  const filteredProphecies = useMemo(() => {
    const q = compileSearchQuery(prophecyQuery);
    const list = dataset.prophecies.filter(
      (p) =>
        (prophecyCategory === 'ALL' || p.category === prophecyCategory) &&
        (prophecyType === 'ALL' || p.fulfillmentType === prophecyType)
    );
    if (!q.folded) return list;
    return list
      .map((p) => {
        const sc = Math.max(
          scoreTextField(p.title, q, { exact: 1040, startWord: 940, prefix: 840, word: 720, substring: 300 }),
          scoreTextField(p.prophet, q, { exact: 840, word: 640, substring: 220 }),
          scoreTextField(p.prophecySummary, q, { word: 340, substring: 110 }),
          scoreTextField(p.fulfillmentSummary, q, { word: 340, substring: 110 })
        );
        return { p, sc };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.p);
  }, [dataset.prophecies, prophecyCategory, prophecyType, prophecyQuery]);

  const activeProphecy: ProphecyFulfillmentEntry | undefined =
    dataset.prophecies.find((p) => p.id === selectedProphecyId) || filteredProphecies[0];

  // ── Render helpers ──────────────────────────────────────────────────────────
  const renderVerseCard = (cid: string) => {
    const txt = getVerseFromBible(bible, cid);
    return (
      <button
        key={cid}
        type="button"
        onClick={() => onNavigateVerse(cid)}
        className="w-full text-left p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] transition-colors cursor-pointer group min-w-0 overflow-hidden break-words"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 mb-1">
          <span className="text-xs font-bold text-[var(--bronze-btn)] group-hover:underline">
            {formatCanonicalRef(cid)} →
          </span>
          <span className="text-[10px] font-mono text-[var(--ink-secondary)]">{primaryTranslation}</span>
        </div>
        <p className="text-sm leading-relaxed text-[var(--ink-primary)]">
          {txt || 'Tap to open passage in Bible Reader.'}
        </p>
      </button>
    );
  };

  return (
    <div className="h-full flex flex-col min-w-0 overflow-hidden bg-[var(--bg-paper)]">
      {/* Top Header + Horizontal Scrollable 6-Tab Bar */}
      <div className="shrink-0 bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] px-3 sm:px-5 pt-3 pb-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-serif-editorial text-lg sm:text-xl font-bold flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-[var(--bronze-btn)] shrink-0" />
              <span>Study Sections</span>
            </h1>
            <p className="text-[11px] text-[var(--ink-secondary)]">
              {bookOverviews.length || 66} Book Overviews · {effectiveDictEntries.length.toLocaleString()} Dictionary Articles (Easton&apos;s + Smith&apos;s) · Concordance · {dataset.prayers.length} Prayers ·{' '}
              {dataset.harmony.length} Gospel Pericopes · {dataset.measures.length} Measures ·{' '}
              {dataset.prophecies.length} Prophecies
            </p>
          </div>
          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--bg-card)] border border-[var(--border-warm)] text-[var(--ink-secondary)]">
            Active Bible: {primaryTranslation}
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {STUDY_TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setMobileShowDetail(false);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                  active
                    ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)] shadow-sm'
                    : 'bg-[var(--bg-card)] text-[var(--ink-primary)] border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{t.label}</span>
                <span className="sm:hidden">{t.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="flex-1 flex items-center justify-center text-sm text-[var(--ink-secondary)] p-6">
          Loading local Study Sections library…
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 0: BOOK OVERVIEWS (OPTION A — EDITORIAL STUDY DOSSIER)      */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'books' && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Left 66-Book Navigator */}
              <div
                className={`${
                  mobileShowDetail ? 'hidden lg:flex' : 'flex'
                } flex-col w-full lg:w-[330px] xl:w-[360px] shrink-0 border-r border-[var(--border-warm)] bg-[var(--bg-toolbar)]/40 min-h-0`}
              >
                <div className="p-3 space-y-2 border-b border-[var(--border-warm)] shrink-0">
                  <div className="relative">
                    <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoComplete="off"
                      value={bookQuery}
                      onChange={(e) => setBookQuery(e.target.value)}
                      placeholder="Search 66 books, author, theme, or manuscript (1QIsa, P52)..."
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {bookQuery && (
                      <button
                        type="button"
                        onClick={() => setBookQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {(['ALL', 'OT', 'NT'] as const).map((tm) => (
                      <button
                        key={tm}
                        type="button"
                        onClick={() => setBookTestament(tm)}
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer border ${
                          bookTestament === tm
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {tm === 'ALL' ? 'All (66)' : tm === 'OT' ? 'OT (39)' : 'NT (27)'}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {bookGenres.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setBookGenre(g)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          bookGenre === g
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto safe-bottom-scroll p-2 space-y-1.5">
                  {filteredBooks.map((b) => {
                    const selected = activeBook?.bookId === b.bookId;
                    const oldest = b.manuscripts[0];
                    return (
                      <button
                        key={b.bookId}
                        type="button"
                        onClick={() => {
                          setSelectedBookId(b.bookId);
                          setMobileShowDetail(true);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[var(--bg-card)] border-[var(--border-selected)] shadow-sm'
                            : 'bg-[var(--bg-card)]/60 border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-serif-editorial font-bold text-sm truncate">
                            {b.order}. {b.name}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--ink-secondary)] shrink-0">
                            {b.chapters} ch
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ink-secondary)] mt-0.5">
                          <span className="truncate">{b.genre} · {b.author.split('(')[0].trim()}</span>
                          {oldest && (
                            <span className="font-mono text-[var(--bronze-btn)] shrink-0">
                              {oldest.catalogId.split(' ')[0]} · {oldest.date}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Option A Editorial Study Dossier */}
              <div
                className={`${
                  mobileShowDetail ? 'block' : 'hidden lg:block'
                } flex-1 min-w-0 min-h-0 overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-5`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to All 66 Books
                </button>

                {activeBook ? (
                  <>
                    {/* Hero Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-[var(--bronze-btn)]">
                            {activeBook.testament === 'OT' ? 'Old Testament' : 'New Testament'} · {activeBook.genre}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[var(--bg-card)] border border-[var(--border-warm)]">
                            {activeBook.chapters} Chapter{activeBook.chapters === 1 ? '' : 's'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[var(--bg-card)] border border-[var(--border-warm)]">
                            Written {activeBook.dateWritten}
                          </span>
                        </div>
                        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-bold">
                          Book of {activeBook.name}
                        </h2>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-secondary)]">
                          <span className="font-bold text-[var(--ink-primary)]">Author:</span>
                          {activeBook.authorPersonId ? (
                            <button
                              type="button"
                              onClick={() => onOpenPerson(activeBook.authorPersonId)}
                              className="px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 inline-flex items-center gap-1 cursor-pointer hover:underline"
                            >
                              <User className="w-3 h-3" /> {activeBook.author} →
                            </button>
                          ) : (
                            <span className="font-semibold text-[var(--ink-primary)]">{activeBook.author}</span>
                          )}
                          <span>· {activeBook.authorNote}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 min-w-0 max-w-full">
                        <button
                          type="button"
                          onClick={() => onNavigateVerse(`${activeBook.bookId}.1.1`)}
                          className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-selected)] text-xs font-bold text-[var(--bronze-btn)] flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-toolbar)]"
                        >
                          <BookOpen className="w-3.5 h-3.5" /> Read {activeBook.name} 1 →
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            printStudyDocument({
                              title: `Book Overview: ${activeBook.name}`,
                              subtitle: `${activeBook.testament} · ${activeBook.genre} · ${activeBook.chapters} Chapters · Author: ${activeBook.author} (${activeBook.dateWritten})`,
                              sections: [
                                {
                                  kind: 'meta',
                                  items: [
                                    { label: 'Author', value: `${activeBook.author} — ${activeBook.authorNote}` },
                                    { label: 'Date Written', value: activeBook.dateWritten },
                                    { label: 'Timeline Covered', value: activeBook.timelineSpan },
                                    { label: 'Original Audience', value: activeBook.audience },
                                  ],
                                },
                                { kind: 'markdown', heading: "Big Idea & Summary", content: `${activeBook.bigIdea}\n\n${activeBook.summary}` },
                                { kind: 'markdown', heading: 'Why It Was Written', content: activeBook.whyWritten },
                                {
                                  kind: 'list',
                                  heading: 'Book Outline',
                                  items: activeBook.outline.map((o) => `${o.range}: ${o.title}`),
                                },
                                {
                                  kind: 'list',
                                  heading: 'Verified Ancient Manuscripts (Oldest to Newest)',
                                  items: activeBook.manuscripts.map(
                                    (m, i) => `#${i + 1} (${m.date}) ${m.name} [${m.language}] — ${m.extent}. ${m.note} (${m.location})`
                                  ),
                                },
                                {
                                  kind: 'verses',
                                  heading: 'Key Passages',
                                  items: activeBook.keyPassages.map((kp) => ({
                                    ref: `${formatCanonicalRef(kp.ref)} (${kp.title})`,
                                    text: getVerseFromBible(bible, kp.ref) || kp.note,
                                  })),
                                },
                              ],
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCreateNote(
                              `Book Overview: ${activeBook.name}`,
                              'Book Overviews',
                              `# Book of ${activeBook.name}\n\n**Author:** ${activeBook.author} (${activeBook.dateWritten})\n**Timeline Covered:** ${activeBook.timelineSpan}\n**Audience:** ${activeBook.audience}\n\n## Big Idea\n> ${activeBook.bigIdea}\n\n## Summary\n${activeBook.summary}\n\n## Why It Was Written\n${activeBook.whyWritten}\n\n## Oldest Surviving Ancient Manuscripts\n${activeBook.manuscripts
                                .map((m, i) => `${i + 1}. **${m.date} — ${m.name}** (${m.language}): ${m.extent}`)
                                .join('\n')}\n\n## Key Passages\n${activeBook.keyPassages
                                .map((kp) => `- **${formatCanonicalRef(kp.ref)}** (${kp.title}): ${kp.note}`)
                                .join('\n')}\n\n## My Study Notes\n\n`,
                              { linkedEntityIds: [activeBook.bookId, ...(activeBook.authorPersonId ? [activeBook.authorPersonId] : [])] }
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <StickyNote className="w-3.5 h-3.5" /> Add Note
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAskLocalAI(
                              `Provide an in-depth biblical study overview of the Book of ${activeBook.name} (authored by ${activeBook.author}, written ${activeBook.dateWritten}, covering ${activeBook.timelineSpan}), exploring its core themes (${activeBook.themes.join(', ')}), key passages (${activeBook.keyPassages.map((k) => formatCanonicalRef(k.ref)).join(', ')}), and how it points to Christ and redemptive history.`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    {/* Direction 1: Embedded Mini Stream-of-Time Strip + 1-Tap Jump into Full Timeline */}
                    {(() => {
                      const minT = -4050;
                      const maxT = 110;
                      const totalSpan = maxT - minT;
                      const s = Math.max(minT, Math.min(maxT, activeBook.spanStartYear));
                      const e = Math.max(s, Math.min(maxT, activeBook.spanEndYear));
                      const leftPct = Math.max(0, Math.min(97, ((s - minT) / totalSpan) * 100));
                      const widthPct = Math.max(2.5, Math.min(100 - leftPct, ((e - s) / totalSpan) * 100));
                      const jumpYear = Math.round((activeBook.spanStartYear + activeBook.spanEndYear) / 2);

                      return (
                        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--bronze-btn)] flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 shrink-0" /> Timeline Covered on the Stream of Time
                              </div>
                              <div className="text-xs sm:text-sm font-bold mt-0.5">{activeBook.timelineSpan}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onOpenTimelineAtYear(jumpYear)}
                              className="px-3 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold flex items-center gap-1 cursor-pointer hover:opacity-95 max-w-full whitespace-normal text-left"
                            >
                              <Clock className="w-3.5 h-3.5 shrink-0" /> Inspect Era on Stream of Time →
                            </button>
                          </div>

                          {/* Proportional 4,100-year visual bar */}
                          <div className="space-y-1">
                            <div className="relative h-5 rounded-full bg-[var(--bg-paper)] border border-[var(--border-warm)] overflow-hidden">
                              <div
                                className="absolute inset-y-0 rounded-full bg-[var(--bronze-btn)]"
                                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                title={`${formatYearRange(activeBook.spanStartYear, activeBook.spanEndYear)}`}
                              />
                              <span className="absolute left-2 top-0.5 text-[10px] font-mono text-[var(--ink-secondary)]">
                                4000 BC
                              </span>
                              <span className="absolute left-1/2 -translate-x-1/2 top-0.5 text-[10px] font-mono text-[var(--ink-secondary)]">
                                2000 BC
                              </span>
                              <span className="absolute right-2 top-0.5 text-[10px] font-mono text-[var(--ink-secondary)]">
                                AD 100
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)]">
                              <span>
                                Span: <strong className="font-mono text-[var(--ink-primary)]">{formatYearRange(activeBook.spanStartYear, activeBook.spanEndYear)}</strong>
                              </span>
                              <span>
                                Composition: <strong className="font-mono text-[var(--ink-primary)]">{activeBook.dateWritten}</strong>
                              </span>
                            </div>
                          </div>

                          {activeBookEmpires.length > 0 && (
                            <div className="pt-2 border-t border-[var(--border-warm)] space-y-1.5">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                                Parallel World Empires During This Book&apos;s Era
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {activeBookEmpires.map((emp) => (
                                  <button
                                    key={emp.id}
                                    type="button"
                                    onClick={() =>
                                      onOpenTimelineAtYear(
                                        Math.round((emp.historicalStart + emp.historicalEnd) / 2),
                                        emp.id
                                      )
                                    }
                                    className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] cursor-pointer text-left"
                                    style={{ borderLeftWidth: 3, borderLeftColor: STREAM_BY_ID[emp.stream].color }}
                                  >
                                    {emp.title.split('(')[0].trim()}{' '}
                                    <span className="font-mono text-[10px] text-[var(--ink-secondary)]">
                                      ({formatYearRange(emp.historicalStart, emp.historicalEnd)})
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Big Idea Banner */}
                    <div className="p-4 rounded-xl bg-[var(--bg-toolbar)]/70 border-l-4 border-[var(--bronze-btn)]">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--bronze-btn)] mb-1">
                        Core Message (Big Idea)
                      </div>
                      <p className="font-serif-editorial text-base sm:text-lg leading-relaxed text-[var(--ink-primary)]">
                        {activeBook.bigIdea}
                      </p>
                    </div>

                    {/* What It's About & Why It Was Written */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2 min-w-0 overflow-hidden break-words">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                          What the Book Is About (Summary)
                        </h3>
                        <p className="text-sm leading-relaxed text-[var(--ink-primary)]">{activeBook.summary}</p>
                        <div className="flex flex-wrap gap-1.5 pt-2">
                          {activeBook.themes.map((th) => (
                            <span
                              key={th}
                              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--bg-toolbar)] border border-[var(--border-warm)]"
                            >
                              #{th}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2.5 min-w-0 overflow-hidden break-words">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                          Why It Was Written (Purpose &amp; Audience)
                        </h3>
                        <p className="text-sm leading-relaxed text-[var(--ink-primary)]">{activeBook.whyWritten}</p>
                        <div className="pt-2 border-t border-[var(--border-warm)] text-xs text-[var(--ink-secondary)]">
                          <strong className="text-[var(--ink-primary)]">Original Audience:</strong> {activeBook.audience}
                        </div>
                      </div>
                    </div>

                    {/* Book Outline (clickable to jump to exact chapter!) */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Book Structure &amp; Outline (Tap Any Section to Read)
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {activeBook.outline.map((o) => (
                          <button
                            key={`${o.range}-${o.startChapter}`}
                            type="button"
                            onClick={() => onNavigateVerse(`${activeBook.bookId}.${o.startChapter}.1`)}
                            className="text-left p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] cursor-pointer transition-colors"
                          >
                            <div className="text-xs font-mono font-bold text-[var(--bronze-btn)]">{o.range} →</div>
                            <div className="text-xs sm:text-sm font-semibold mt-0.5">{o.title}</div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Verified Ancient Manuscripts Ladder (Strictly Oldest -> Newest, Ancient Texts Only!) */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--bronze-btn)] flex items-center gap-1.5">
                            <ScrollText className="w-4 h-4" /> Verified Ancient Manuscripts (Oldest → Newest · Ancient Texts Only)
                          </h3>
                          <p className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                            Historically verified ancient biblical witnesses sorted chronologically from oldest surviving manuscript to earliest complete codex.
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[var(--bg-toolbar)] border border-[var(--border-warm)]">
                          {activeBook.manuscripts.length} verified ancient copies
                        </span>
                      </div>

                      <div className="space-y-2">
                        {activeBook.manuscripts.map((m, idx) => (
                          <div
                            key={`${m.catalogId}-${idx}`}
                            className="p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] flex flex-col sm:flex-row sm:items-start gap-3 min-w-0 overflow-hidden break-words"
                          >
                            <div className="shrink-0 flex flex-wrap sm:flex-col items-center sm:items-start gap-1.5 sm:w-40">
                              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[var(--bronze-btn)] text-white">
                                #{idx + 1} · {m.date}
                              </span>
                              <span className="text-[11px] font-semibold text-[var(--ink-secondary)]">{m.language}</span>
                            </div>
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-serif-editorial font-bold text-sm sm:text-base break-words">{m.name}</span>
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--bg-paper)] border border-[var(--border-warm)] text-[var(--bronze-btn)] max-w-full break-words">
                                  {m.extent}
                                </span>
                              </div>
                              <p className="text-xs sm:text-sm text-[var(--ink-secondary)] leading-relaxed">{m.note}</p>
                              <div className="text-[11px] font-mono text-[var(--ink-secondary)]">
                                Archive / Repository: {m.location}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Key Passages with Live Bible Text */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Key Passages ({activeBook.keyPassages.length})
                      </h3>
                      <div className="grid grid-cols-1 gap-2">
                        {activeBook.keyPassages.map((kp) => {
                          const liveText = getVerseFromBible(bible, kp.ref);
                          return (
                            <button
                              key={kp.ref}
                              type="button"
                              onClick={() => onNavigateVerse(kp.ref)}
                              className="w-full text-left p-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] transition-colors cursor-pointer group"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                                <span className="text-xs font-bold text-[var(--bronze-btn)] group-hover:underline">
                                  {formatCanonicalRef(kp.ref)} — {kp.title} →
                                </span>
                                <span className="text-[10px] font-mono text-[var(--ink-secondary)]">{primaryTranslation}</span>
                              </div>
                              {liveText && (
                                <p className="font-serif-editorial text-sm leading-relaxed text-[var(--ink-primary)] mb-1">
                                  &ldquo;{liveText}&rdquo;
                                </p>
                              )}
                              <p className="text-xs text-[var(--ink-secondary)]">{kp.note}</p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-sm text-[var(--ink-secondary)]">Select any of the 66 books to view its full Editorial Study Dossier.</div>
                )}
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 1: FULL BIBLE CONCORDANCE                                   */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'concordance' && (
            <div className="flex-1 min-h-0 overflow-y-auto safe-bottom-scroll p-3 sm:p-5 space-y-4">
              <div className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      autoComplete="off"
                      value={concQuery}
                      onChange={(e) => {
                        setConcQuery(e.target.value);
                        setConcBookId('');
                      }}
                      placeholder={`Search every occurrence across all 66 books (${primaryTranslation})...`}
                      className="w-full pl-9 pr-8 py-2 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-sm focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {concQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setConcQuery('');
                          setConcBookId('');
                        }}
                        aria-label="Clear search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {(['ALL', 'OT', 'NT'] as const).map((tm) => (
                      <button
                        key={tm}
                        type="button"
                        onClick={() => {
                          setConcTestament(tm);
                          setConcBookId('');
                        }}
                        className={`px-2.5 py-2 rounded-lg text-xs font-bold cursor-pointer border ${
                          concTestament === tm
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-paper)] border-[var(--border-warm)]'
                        }`}
                      >
                        {tm}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setConcMatchMode((m) => (m === 'word' ? 'contains' : 'word'))}
                      className="px-2.5 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-paper)] border border-[var(--border-warm)] cursor-pointer"
                      title="Switch between Exact Whole Word vs Substring Contains"
                    >
                      {concMatchMode === 'word' ? 'Whole Word' : 'Contains'}
                    </button>
                  </div>
                </div>

                {/* Quick study word chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)] mr-1">
                    Quick Words:
                  </span>
                  {CONCORDANCE_QUICK_WORDS.map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => {
                        setConcQuery(w);
                        setConcBookId('');
                      }}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer border ${
                        concQuery.toLowerCase() === w
                          ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                          : 'bg-[var(--bg-paper)] border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              {concordanceResult && concQuery.trim().length >= 2 && (
                <>
                  {/* Stats + Actions Bar */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)]">
                      <div className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">Total Occurrences</div>
                      <div className="text-xl font-bold font-serif-editorial text-[var(--bronze-btn)]">
                        {concordanceResult.totalOccurrences.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)]">
                      <div className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">Verses / Books</div>
                      <div className="text-xl font-bold font-serif-editorial">
                        {concordanceResult.verseCount.toLocaleString()}{' '}
                        <span className="text-xs font-sans font-normal text-[var(--ink-secondary)]">
                          in {concordanceResult.bookCount} books
                        </span>
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)]">
                      <div className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">OT · NT Split</div>
                      <div className="text-sm font-bold mt-1">
                        OT {concordanceResult.otOccurrences.toLocaleString()} · NT{' '}
                        {concordanceResult.ntOccurrences.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          printStudyDocument({
                            title: `Bible Concordance: "${concordanceResult.query}" (${primaryTranslation})`,
                            subtitle: `${concordanceResult.totalOccurrences} occurrences across ${concordanceResult.verseCount} verses in ${concordanceResult.bookCount} books (OT ${concordanceResult.otOccurrences} · NT ${concordanceResult.ntOccurrences})`,
                            sections: [
                              {
                                kind: 'chips',
                                heading: 'Book Distribution',
                                items: concordanceResult.byBook.map((b) => `${b.bookName} (${b.occurrences})`),
                              },
                              {
                                kind: 'verses',
                                heading: `Occurrences (${concordanceResult.hits.length}${concordanceResult.truncated ? '+' : ''})`,
                                items: concordanceResult.hits.slice(0, 120).map((h) => ({
                                  ref: formatCanonicalRef(h.cid),
                                  text: h.text,
                                })),
                              },
                            ],
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3 h-3" /> Print
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onCreateNote(
                            `Concordance: "${concordanceResult.query}"`,
                            'Concordance Studies',
                            `# Concordance Study: "${concordanceResult.query}" (${primaryTranslation})\n\n**Total Occurrences:** ${concordanceResult.totalOccurrences} across ${concordanceResult.verseCount} verses in ${concordanceResult.bookCount} books (OT: ${concordanceResult.otOccurrences}, NT: ${concordanceResult.ntOccurrences}).\n\n## Key Verses\n${concordanceResult.hits
                              .slice(0, 15)
                              .map((h) => `- **${formatCanonicalRef(h.cid)}**: ${h.text}`)
                              .join('\n')}\n\n## My Reflections\n\n`
                          )
                        }
                        className="px-2 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <StickyNote className="w-3 h-3" /> Note
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onAskLocalAI(
                            `Perform a biblical concordance and theological word study of "${concordanceResult.query}" across Old and New Testaments, tracing its key appearances (${concordanceResult.hits
                              .slice(0, 6)
                              .map((h) => formatCanonicalRef(h.cid))
                              .join(', ')}) and original Hebrew/Greek roots.`
                          )
                        }
                        className="px-2 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" /> Local AI
                      </button>
                    </div>
                  </div>

                  {/* Linked Strong's Hebrew & Greek Entries */}
                  {matchingStrongsForConc.length > 0 && (
                    <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Matching Strong&apos;s Hebrew &amp; Greek Roots (Tap to Open Word Study)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {matchingStrongsForConc.map((w) => (
                          <button
                            key={w.strongsNumber}
                            type="button"
                            onClick={() => onOpenWordStudy(w.strongsNumber)}
                            className="px-2.5 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] text-xs flex items-center gap-1.5 cursor-pointer"
                          >
                            <span className="font-mono font-bold text-[var(--bronze-btn)]">{w.strongsNumber}</span>
                            <span className="font-semibold">{w.originalScript}</span>
                            <span className="text-[var(--ink-secondary)] italic">{w.transliteration}</span>
                            <span className="text-[11px] text-[var(--ink-secondary)] max-w-[140px] truncate">
                              · {w.shortDefinition}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Per-Book Distribution Chips */}
                  {concordanceResult.byBook.length > 0 && (
                    <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Filter by Book ({concordanceResult.byBook.length} books)
                        </span>
                        {concBookId && (
                          <button
                            type="button"
                            onClick={() => setConcBookId('')}
                            className="text-[11px] font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline"
                          >
                            Show All Books
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                        {concordanceResult.byBook.map((b) => {
                          const active = concBookId === b.bookId;
                          return (
                            <button
                              key={b.bookId}
                              type="button"
                              onClick={() => setConcBookId(active ? '' : b.bookId)}
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer border ${
                                active
                                  ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                                  : 'bg-[var(--bg-paper)] border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                              }`}
                            >
                              {b.bookName} ({b.occurrences})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Matching Verses List */}
                  <div className="space-y-2">
                    {concordanceResult.hits.length === 0 ? (
                      <div className="p-6 text-center rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] text-sm text-[var(--ink-secondary)]">
                        No occurrences of &ldquo;{concQuery}&rdquo; found in {primaryTranslation}. Try switching{' '}
                        <strong>Whole Word</strong> to <strong>Contains</strong>.
                      </div>
                    ) : (
                      <>
                        <div className="text-xs text-[var(--ink-secondary)]">
                          Showing {concordanceResult.hits.length.toLocaleString()} verse
                          {concordanceResult.hits.length === 1 ? '' : 's'}
                          {concordanceResult.truncated
                            ? ' (filter by a specific book above to view every verse in that book)'
                            : ''}
                          :
                        </div>
                        {concordanceResult.hits.map((h) => (
                          <button
                            key={h.cid}
                            type="button"
                            onClick={() => onNavigateVerse(h.cid)}
                            className="w-full text-left p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] cursor-pointer transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-bold text-[var(--bronze-btn)]">
                                {formatCanonicalRef(h.cid)} →
                              </span>
                              <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                                {h.testament} · {h.matchCount}×
                              </span>
                            </div>
                            <p className="text-sm leading-relaxed">
                              {renderHighlightedText(h.text, concQuery, concMatchMode)}
                            </p>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 2: COMPLETE BIBLE DICTIONARY (EASTON'S + SMITH'S + CURATED) */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'dictionary' && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Left Master List with A–Z Jump Bar & Source Filters */}
              <div
                className={`${
                  mobileShowDetail ? 'hidden lg:flex' : 'flex'
                } flex-col w-full lg:w-[345px] xl:w-[380px] shrink-0 border-r border-[var(--border-warm)] bg-[var(--bg-toolbar)]/40 min-h-0`}
              >
                <div className="p-3 space-y-2 border-b border-[var(--border-warm)] shrink-0">
                  <div className="relative">
                    <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoComplete="off"
                      value={dictQuery}
                      onChange={(e) => {
                        setDictQuery(e.target.value);
                        setDictLimit(150);
                      }}
                      placeholder={`Search ${effectiveDictEntries.length.toLocaleString()} entries (Easton's + Smith's) or Strong's...`}
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {dictQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setDictQuery('');
                          setDictLimit(150);
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* A–Z Quick Jump Bar */}
                  <div className="flex flex-wrap gap-1">
                    {ALPHABET.map((lt) => (
                      <button
                        key={lt}
                        type="button"
                        onClick={() => {
                          setDictLetter(lt);
                          setDictLimit(150);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold cursor-pointer border ${
                          dictLetter === lt
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                        }`}
                      >
                        {lt}
                      </button>
                    ))}
                  </div>

                  {/* Source Filter Pills (Option 2: Easton's + Smith's + Featured) */}
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {(
                      [
                        ['ALL', 'All Sources'],
                        ['Curated', 'Featured Modern'],
                        ['Easton', "Easton's (1897)"],
                        ['Smith', "Smith's"],
                      ] as const
                    ).map(([src, lbl]) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => {
                          setDictSource(src);
                          setDictLimit(150);
                        }}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          dictSource === src
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {/* Category Filter Pills */}
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {dictCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setDictCategory(cat);
                          setDictLimit(150);
                        }}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          dictCategory === cat
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-[var(--ink-secondary)]">
                    <span>
                      {dictLoading
                        ? 'Loading Easton’s + Smith’s full lexicon…'
                        : `Showing ${filteredDict.length.toLocaleString()} of ${dictSearchResult.totalMatches.toLocaleString()} matches`}
                    </span>
                    <span className="font-mono">{effectiveDictEntries.length.toLocaleString()} total</span>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto safe-bottom-scroll p-2 space-y-1.5">
                  {filteredDict.map((d) => {
                    const selected = activeDict?.id === d.id;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setSelectedDictId(d.id);
                          setMobileShowDetail(true);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[var(--bg-card)] border-[var(--border-selected)] shadow-sm'
                            : 'bg-[var(--bg-card)]/60 border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-serif-editorial font-bold text-sm truncate">{d.term}</span>
                          <span className="text-[10px] font-mono text-[var(--bronze-btn)] shrink-0">
                            {d.strongsNumbers?.[0] || d.sources.join('+')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ink-secondary)] mb-0.5">
                          <span className="truncate">{d.category}</span>
                          <span className="shrink-0 font-semibold">
                            {d.sources
                              .map((s) => (s === 'Curated' ? 'Modern' : s))
                              .join(' · ')}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--ink-secondary)] line-clamp-2">{d.summary}</div>
                      </button>
                    );
                  })}

                  {filteredDict.length < dictSearchResult.totalMatches && (
                    <button
                      type="button"
                      onClick={() => setDictLimit((l) => l + 200)}
                      className="w-full py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-selected)] text-xs font-bold text-[var(--bronze-btn)] cursor-pointer hover:bg-[var(--bg-toolbar)]"
                    >
                      Load More ({(dictSearchResult.totalMatches - filteredDict.length).toLocaleString()} remaining)
                    </button>
                  )}
                </div>
              </div>

              {/* Right Dual-Source Detail Pane */}
              <div
                className={`${
                  mobileShowDetail ? 'block' : 'hidden lg:block'
                } flex-1 min-w-0 min-h-0 overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Dictionary
                </button>

                {activeDict ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-[var(--bronze-btn)]">
                            {activeDict.category}
                          </span>
                          {activeDict.sources.map((src) => (
                            <span
                              key={src}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                src === 'Curated'
                                  ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700'
                                  : src === 'Easton'
                                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700'
                                    : 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-700'
                              }`}
                            >
                              {src === 'Curated' ? 'Modern Study' : src === 'Easton' ? "Easton's (1897)" : "Smith's"}
                            </span>
                          ))}
                          {activeDict.personId && (
                            <button
                              type="button"
                              onClick={() => onOpenPerson(activeDict.personId!)}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-card)] border border-[var(--border-selected)] text-[var(--bronze-btn)] inline-flex items-center gap-1 cursor-pointer hover:underline"
                            >
                              <User className="w-3 h-3" /> Open Person →
                            </button>
                          )}
                          {activeDict.placeId && (
                            <button
                              type="button"
                              onClick={() => onOpenPlace(activeDict.placeId!)}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-card)] border border-[var(--border-selected)] text-[var(--bronze-btn)] inline-flex items-center gap-1 cursor-pointer hover:underline"
                            >
                              <MapPin className="w-3 h-3" /> Open Place →
                            </button>
                          )}
                        </div>
                        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-bold">{activeDict.term}</h2>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setConcQuery(activeDict.term.split('(')[0].trim());
                            setConcBookId('');
                            setActiveTab('concordance');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Search className="w-3.5 h-3.5" /> Concordance
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            printStudyDocument({
                              title: `Bible Dictionary: ${activeDict.term}`,
                              subtitle: `${activeDict.category} · Sources: ${activeDict.sources.join(', ')}`,
                              sections: [
                                ...(activeDict.curated
                                  ? [{ kind: 'markdown' as const, heading: 'Modern Theological Study Summary', content: activeDict.curated }]
                                  : []),
                                ...(activeDict.easton
                                  ? [{ kind: 'markdown' as const, heading: "Easton's Bible Dictionary (1897 · Public Domain)", content: activeDict.easton }]
                                  : []),
                                ...(activeDict.smith
                                  ? [{ kind: 'markdown' as const, heading: "Smith's Bible Dictionary (Public Domain)", content: activeDict.smith }]
                                  : []),
                                ...(activeDict.strongsNumbers?.length
                                  ? [{ kind: 'chips' as const, heading: "Strong's Numbers", items: activeDict.strongsNumbers }]
                                  : []),
                                ...(activeDict.keyVerses?.length
                                  ? [
                                      {
                                        kind: 'verses' as const,
                                        heading: 'Key Scriptures',
                                        items: activeDict.keyVerses.map((v) => ({
                                          ref: formatCanonicalRef(v),
                                          text: getVerseFromBible(bible, v),
                                        })),
                                      },
                                    ]
                                  : []),
                              ],
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCreateNote(
                              `Dictionary: ${activeDict.term}`,
                              'Bible Dictionary',
                              `# ${activeDict.term}\n\n**Category:** ${activeDict.category}\n${
                                activeDict.strongsNumbers?.length
                                  ? `**Strong's:** ${activeDict.strongsNumbers.join(', ')}\n`
                                  : ''
                              }${activeDict.curated ? `\n## Modern Study Summary\n${activeDict.curated}\n` : ''}${
                                activeDict.easton ? `\n## Easton's Bible Dictionary (1897)\n${activeDict.easton}\n` : ''
                              }${activeDict.smith ? `\n## Smith's Bible Dictionary\n${activeDict.smith}\n` : ''}${
                                activeDict.keyVerses?.length
                                  ? `\n**Key Verses:** ${activeDict.keyVerses.map(formatCanonicalRef).join(', ')}\n`
                                  : ''
                              }\n## My Study Notes\n\n`,
                              { linkedEntityIds: [activeDict.id, ...(activeDict.strongsNumbers || [])] }
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <StickyNote className="w-3.5 h-3.5" /> Add Note
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAskLocalAI(
                              `Explain the biblical subject "${activeDict.term}"${
                                activeDict.strongsNumbers?.length ? ` (${activeDict.strongsNumbers.join(', ')})` : ''
                              } across Old and New Testament Scripture${
                                activeDict.keyVerses?.length
                                  ? `, citing ${activeDict.keyVerses.slice(0, 8).map(formatCanonicalRef).join(', ')}`
                                  : ''
                              }.`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    {/* Stacked Multi-Source Scholarly Perspectives */}
                    {activeDict.curated && (
                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border-2 border-[var(--border-selected)]/70 space-y-1.5 min-w-0 overflow-hidden break-words">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                          Modern Theological Study Summary
                        </div>
                        <p className="text-sm sm:text-base leading-relaxed whitespace-pre-line">{activeDict.curated}</p>
                      </div>
                    )}

                    {activeDict.easton && (
                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5 min-w-0 overflow-hidden break-words">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                            Easton&apos;s Bible Dictionary (1897 · Public Domain)
                          </span>
                        </div>
                        <p className="text-sm sm:text-base leading-relaxed whitespace-pre-line">{activeDict.easton}</p>
                      </div>
                    )}

                    {activeDict.smith && (
                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-1.5 min-w-0 overflow-hidden break-words">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                            Smith&apos;s Bible Dictionary (Public Domain)
                          </span>
                        </div>
                        <p className="text-sm sm:text-base leading-relaxed whitespace-pre-line">{activeDict.smith}</p>
                      </div>
                    )}

                    {(activeDict.strongsNumbers?.length ?? 0) > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Original Language Links (Strong&apos;s Lexicon)
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          {activeDict.strongsNumbers!.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => onOpenWordStudy(s)}
                              className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] text-xs font-mono font-bold text-[var(--bronze-btn)] cursor-pointer"
                            >
                              {s} · Open Word Study →
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {(activeDict.relatedTerms?.length ?? 0) > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Cross-Referenced Dictionary Entries
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                          {activeDict.relatedTerms!.map((rt) => {
                            const target = effectiveDictEntries.find(
                              (d) =>
                                d.term.toLowerCase() === rt.toLowerCase() ||
                                d.term.toLowerCase().startsWith(`${rt.toLowerCase()} (`)
                            );
                            return (
                              <button
                                key={rt}
                                type="button"
                                onClick={() => {
                                  if (target) {
                                    setSelectedDictId(target.id);
                                  } else {
                                    setDictQuery(rt);
                                    setDictLetter('ALL');
                                    setDictSource('ALL');
                                    setDictCategory('ALL');
                                  }
                                }}
                                className="px-2.5 py-1 rounded-full bg-[var(--bg-toolbar)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] text-xs font-semibold cursor-pointer"
                              >
                                {rt} {target ? '→' : '(Search)'}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {(activeDict.keyVerses?.length ?? 0) > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Cited Scriptures ({activeDict.keyVerses!.length})
                        </h3>
                        <div className="grid grid-cols-1 gap-2">{activeDict.keyVerses!.map(renderVerseCard)}</div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-sm text-[var(--ink-secondary)]">Select a dictionary term to view its article.</div>
                )}
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 3: PRAYERS OF THE BIBLE                                     */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'prayers' && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              <div
                className={`${
                  mobileShowDetail ? 'hidden lg:flex' : 'flex'
                } flex-col w-full lg:w-[330px] xl:w-[360px] shrink-0 border-r border-[var(--border-warm)] bg-[var(--bg-toolbar)]/40 min-h-0`}
              >
                <div className="p-3 space-y-2 border-b border-[var(--border-warm)] shrink-0">
                  <div className="relative">
                    <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoComplete="off"
                      value={prayerQuery}
                      onChange={(e) => setPrayerQuery(e.target.value)}
                      placeholder="Search prayers by person, occasion, theme..."
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {prayerQuery && (
                      <button
                        type="button"
                        onClick={() => setPrayerQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {(['ALL', 'OT', 'NT'] as const).map((tm) => (
                      <button
                        key={tm}
                        type="button"
                        onClick={() => setPrayerTestament(tm)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer border ${
                          prayerTestament === tm
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {tm}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {prayerCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setPrayerCategory(cat)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          prayerCategory === cat
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto safe-bottom-scroll p-2 space-y-1.5">
                  {filteredPrayers.map((p) => {
                    const selected = activePrayer?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPrayerId(p.id);
                          setMobileShowDetail(true);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[var(--bg-card)] border-[var(--border-selected)] shadow-sm'
                            : 'bg-[var(--bg-card)]/60 border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-serif-editorial font-bold text-sm truncate">{p.title}</span>
                          <span className="text-[10px] font-mono text-[var(--bronze-btn)] shrink-0">{p.testament}</span>
                        </div>
                        <div className="text-[11px] text-[var(--ink-secondary)]">
                          {p.speaker} · {formatCanonicalRef(p.startRef)}
                        </div>
                        <div className="text-[10px] text-[var(--ink-secondary)] mt-0.5 truncate">{p.occasion}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className={`${
                  mobileShowDetail ? 'block' : 'hidden lg:block'
                } flex-1 min-w-0 min-h-0 overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Prayers
                </button>

                {activePrayer ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-[var(--bronze-btn)]">
                            {activePrayer.testament} · {activePrayer.category}
                          </span>
                          {activePrayer.personId ? (
                            <button
                              type="button"
                              onClick={() => onOpenPerson(activePrayer.personId)}
                              className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 inline-flex items-center gap-1 cursor-pointer hover:underline"
                            >
                              <User className="w-3 h-3" /> {activePrayer.speaker} →
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                              {activePrayer.speaker}
                            </span>
                          )}
                        </div>
                        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-bold">{activePrayer.title}</h2>
                        <p className="text-xs sm:text-sm text-[var(--ink-secondary)] mt-1">
                          <strong>Occasion:</strong> {activePrayer.occasion}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            printStudyDocument({
                              title: `Prayer of the Bible: ${activePrayer.title}`,
                              subtitle: `${activePrayer.speaker} · ${activePrayer.category} · ${formatCanonicalRef(activePrayer.startRef)}`,
                              sections: [
                                {
                                  kind: 'meta',
                                  items: [
                                    { label: 'Speaker', value: activePrayer.speaker },
                                    { label: 'Occasion', value: activePrayer.occasion },
                                    { label: 'Themes', value: activePrayer.keyThemes.join(', ') },
                                  ],
                                },
                                { kind: 'markdown', heading: 'Overview', content: activePrayer.summary },
                                {
                                  kind: 'verses',
                                  heading: 'Scripture Text',
                                  items: activePrayer.keyVerses.map((v) => ({
                                    ref: formatCanonicalRef(v),
                                    text: getVerseFromBible(bible, v),
                                  })),
                                },
                              ],
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCreateNote(
                              `Prayer: ${activePrayer.title}`,
                              'Prayers of the Bible',
                              `# ${activePrayer.title}\n\n**Speaker:** ${activePrayer.speaker}\n**Occasion:** ${activePrayer.occasion}\n**Themes:** ${activePrayer.keyThemes.join(', ')}\n\n${activePrayer.summary}\n\n**Passages:** ${activePrayer.keyVerses
                                .map(formatCanonicalRef)
                                .join(', ')}\n\n## Personal Prayer & Reflection\n\n`,
                              { linkedEntityIds: [activePrayer.id, ...(activePrayer.personId ? [activePrayer.personId] : [])] }
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <StickyNote className="w-3.5 h-3.5" /> Add Note
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAskLocalAI(
                              `Analyze the biblical prayer "${activePrayer.title}" by ${activePrayer.speaker} (${activePrayer.keyVerses
                                .map(formatCanonicalRef)
                                .join(', ')}): its historical occasion, theology of God, structure, and devotional lessons.`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] text-sm sm:text-base leading-relaxed">
                      {activePrayer.summary}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {activePrayer.keyThemes.map((th) => (
                        <span
                          key={th}
                          className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--bg-toolbar)] border border-[var(--border-warm)]"
                        >
                          #{th}
                        </span>
                      ))}
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Prayer Passages ({activePrayer.keyVerses.length})
                      </h3>
                      <div className="grid grid-cols-1 gap-2">{activePrayer.keyVerses.map(renderVerseCard)}</div>
                    </div>
                  </>
                ) : (
                  <div className="text-sm text-[var(--ink-secondary)]">Select a prayer to read its Scripture text and context.</div>
                )}
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 4: HARMONY OF THE GOSPELS                                   */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'harmony' && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              <div
                className={`${
                  mobileShowDetail ? 'hidden lg:flex' : 'flex'
                } flex-col w-full lg:w-[340px] xl:w-[370px] shrink-0 border-r border-[var(--border-warm)] bg-[var(--bg-toolbar)]/40 min-h-0`}
              >
                <div className="p-3 space-y-2 border-b border-[var(--border-warm)] shrink-0">
                  <div className="relative">
                    <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoComplete="off"
                      value={harmonyQuery}
                      onChange={(e) => setHarmonyQuery(e.target.value)}
                      placeholder="Search events, miracles, parables, locations..."
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {harmonyQuery && (
                      <button
                        type="button"
                        onClick={() => setHarmonyQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['ALL', 'All Events'],
                        ['ALL4', 'All 4 Gospels'],
                        ['3PLUS', '3+ Gospels'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setHarmonyCoverage(k)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer border ${
                          harmonyCoverage === k
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {harmonyPeriods.map((per) => (
                      <button
                        key={per}
                        type="button"
                        onClick={() => setHarmonyPeriod(per)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          harmonyPeriod === per
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {per}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto safe-bottom-scroll p-2 space-y-1.5">
                  {filteredHarmony.map((h) => {
                    const selected = activeHarmony?.id === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => {
                          setSelectedHarmonyId(h.id);
                          setMobileShowDetail(true);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[var(--bg-card)] border-[var(--border-selected)] shadow-sm'
                            : 'bg-[var(--bg-card)]/60 border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono font-bold text-[var(--bronze-btn)]">
                            #{h.order} · {h.period}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                            {formatYearShort(h.approxYear)}
                          </span>
                        </div>
                        <div className="font-serif-editorial font-bold text-sm mt-0.5">{h.title}</div>
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {(
                            [
                              ['Matt', h.matthew],
                              ['Mark', h.mark],
                              ['Luke', h.luke],
                              ['John', h.john],
                            ] as const
                          ).map(([gName, refs]) => (
                            <span
                              key={gName}
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                refs.length > 0
                                  ? 'bg-[var(--bronze-btn)]/15 text-[var(--bronze-btn)] border border-[var(--bronze-btn)]/30'
                                  : 'bg-[var(--bg-paper)] text-[var(--ink-secondary)]/40 border border-transparent'
                              }`}
                            >
                              {gName}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className={`${
                  mobileShowDetail ? 'block' : 'hidden lg:block'
                } flex-1 min-w-0 min-h-0 overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Gospel Harmony
                </button>

                {activeHarmony ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-[var(--bronze-btn)]">
                            #{activeHarmony.order} · {activeHarmony.period}
                          </span>
                          {activeHarmony.placeId ? (
                            <button
                              type="button"
                              onClick={() => onOpenPlace(activeHarmony.placeId)}
                              className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200 border border-sky-300 dark:border-sky-700 inline-flex items-center gap-1 cursor-pointer hover:underline"
                            >
                              <MapPin className="w-3 h-3" /> {activeHarmony.location} →
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--ink-secondary)]">{activeHarmony.location}</span>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenTimelineAtYear(activeHarmony.approxYear)}
                            className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 border border-amber-300 dark:border-amber-700 inline-flex items-center gap-1 cursor-pointer hover:underline"
                          >
                            <Clock className="w-3 h-3" /> {formatYearShort(activeHarmony.approxYear)} on Stream →
                          </button>
                        </div>
                        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-bold">{activeHarmony.title}</h2>
                        <p className="text-sm text-[var(--ink-secondary)] mt-1">{activeHarmony.summary}</p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            printStudyDocument({
                              title: `Harmony of the Gospels #${activeHarmony.order}: ${activeHarmony.title}`,
                              subtitle: `${activeHarmony.period} · ${activeHarmony.location} · c. ${formatYearShort(activeHarmony.approxYear)}`,
                              sections: [
                                { kind: 'markdown', heading: 'Summary', content: activeHarmony.summary },
                                ...(
                                  [
                                    ['Matthew', activeHarmony.matthew],
                                    ['Mark', activeHarmony.mark],
                                    ['Luke', activeHarmony.luke],
                                    ['John', activeHarmony.john],
                                  ] as const
                                )
                                  .filter(([, refs]) => refs.length > 0)
                                  .map(([gName, refs]) => ({
                                    kind: 'verses' as const,
                                    heading: `Gospel of ${gName}`,
                                    items: refs.map((r) => ({
                                      ref: formatCanonicalRef(r),
                                      text: getVerseFromBible(bible, r),
                                    })),
                                  })),
                              ],
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCreateNote(
                              `Gospel Harmony: ${activeHarmony.title}`,
                              'Harmony of the Gospels',
                              `# ${activeHarmony.title}\n\n**Period:** ${activeHarmony.period} (${formatYearShort(activeHarmony.approxYear)})\n**Location:** ${activeHarmony.location}\n\n${activeHarmony.summary}\n\n${(
                                [
                                  ['Matthew', activeHarmony.matthew],
                                  ['Mark', activeHarmony.mark],
                                  ['Luke', activeHarmony.luke],
                                  ['John', activeHarmony.john],
                                ] as const
                              )
                                .filter(([, refs]) => refs.length > 0)
                                .map(([g, refs]) => `- **${g}:** ${refs.map(formatCanonicalRef).join(', ')}`)
                                .join('\n')}\n\n## Comparative Observations\n\n`,
                              { linkedEntityIds: [activeHarmony.id, ...(activeHarmony.placeId ? [activeHarmony.placeId] : [])] }
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <StickyNote className="w-3.5 h-3.5" /> Add Note
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAskLocalAI(
                              `Compare the parallel Gospel accounts of "${activeHarmony.title}" (${activeHarmony.keyVerses
                                .map(formatCanonicalRef)
                                .join(', ')}), highlighting each Evangelist's unique details, theological emphasis, and historical setting in ${activeHarmony.location}.`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    {/* Responsive Side-by-Side Parallel Gospel Comparison Grid */}
                    {(() => {
                      const activeGospels = (
                        [
                          { name: 'Matthew', accent: '#B47B1B', refs: activeHarmony.matthew },
                          { name: 'Mark', accent: '#A53838', refs: activeHarmony.mark },
                          { name: 'Luke', accent: '#2B6CB0', refs: activeHarmony.luke },
                          { name: 'John', accent: '#2F7D6D', refs: activeHarmony.john },
                        ] as const
                      ).filter((g) => g.refs.length > 0);
                      const colsClass =
                        activeGospels.length === 1
                          ? 'grid-cols-1'
                          : activeGospels.length === 2
                            ? 'grid-cols-1 md:grid-cols-2'
                            : activeGospels.length === 3
                              ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
                              : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4';

                      return (
                        <div className={`grid ${colsClass} gap-3`}>
                          {activeGospels.map((g) => (
                            <div
                              key={g.name}
                              className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] overflow-hidden flex flex-col"
                            >
                              <div
                                className="px-3 py-2 text-xs font-bold text-white flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5"
                                style={{ backgroundColor: g.accent }}
                              >
                                <span>Gospel of {g.name}</span>
                                <span className="font-mono text-[10px] opacity-90">{g.refs.length} key refs</span>
                              </div>
                              <div className="p-3 space-y-2.5 flex-1">
                                {g.refs.map((cid) => (
                                  <button
                                    key={cid}
                                    type="button"
                                    onClick={() => onNavigateVerse(cid)}
                                    className="w-full text-left p-2.5 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] cursor-pointer transition-colors"
                                  >
                                    <div className="text-[11px] font-bold text-[var(--bronze-btn)] mb-0.5">
                                      {formatCanonicalRef(cid)} →
                                    </div>
                                    <div className="text-xs sm:text-sm leading-relaxed">
                                      {getVerseFromBible(bible, cid) || 'Open in Bible Reader'}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div className="text-sm text-[var(--ink-secondary)]">Select an event to compare parallel Gospels.</div>
                )}
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 5: TABLES OF WEIGHTS, MEASURES & CURRENCY + CONVERTER       */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'measures' && (
            <div className="flex-1 min-h-0 overflow-y-auto safe-bottom-scroll p-3 sm:p-5 space-y-4">
              {/* Interactive Live Unit Converter */}
              {activeMeasure && convertedMeasure && (
                <div className="p-4 rounded-2xl bg-[var(--bg-card)] border-2 border-[var(--border-selected)]/70 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Calculator className="w-4 h-4 text-[var(--bronze-btn)]" />
                      <h2 className="font-serif-editorial font-bold text-base sm:text-lg">
                        Interactive Biblical Unit Converter
                      </h2>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          printStudyDocument({
                            title: 'Biblical Weights, Measures & Currency Reference',
                            subtitle: `${dataset.measures.length} OT & NT units · Active conversion: ${convertedMeasure.amount} × ${activeMeasure.name}`,
                            sections: [
                              {
                                kind: 'meta',
                                heading: `Active Conversion: ${convertedMeasure.amount} × ${activeMeasure.name}`,
                                items: convertedMeasure.details,
                              },
                              {
                                kind: 'list',
                                heading: 'Complete Biblical Reference Table',
                                items: dataset.measures.map(
                                  (m) =>
                                    `${m.name} (${m.category}, ${m.testament}): ${m.imperialDisplay} / ${m.metricDisplay} — ${m.notes}`
                                ),
                              },
                            ],
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" /> Print Table
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onCreateNote(
                            `Biblical Measure: ${activeMeasure.name}`,
                            'Weights & Measures',
                            `# ${activeMeasure.name}\n\n**Category:** ${activeMeasure.category} (${activeMeasure.testament})\n**Standard Equivalent:** ${activeMeasure.imperialDisplay} (${activeMeasure.metricDisplay})\n**Sample Conversion (${convertedMeasure.amount}×):** ${convertedMeasure.usCustomary} · ${convertedMeasure.metric}\n\n${activeMeasure.notes}\n\n**Scriptures:** ${activeMeasure.keyVerses
                              .map(formatCanonicalRef)
                              .join(', ')}\n\n## My Notes\n\n`,
                            { linkedEntityIds: [activeMeasure.id, ...activeMeasure.strongsNumbers] }
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <StickyNote className="w-3.5 h-3.5" /> Add Note
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onAskLocalAI(
                            `Explain the biblical weight/measure/currency "${activeMeasure.name}" (${activeMeasure.imperialDisplay} / ${activeMeasure.metricDisplay}) and its significance in ${activeMeasure.keyVerses
                              .map(formatCanonicalRef)
                              .join(', ')}.`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" /> Local AI
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <label className="sm:col-span-3 block">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Quantity
                      </span>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        autoComplete="off"
                        value={convertAmountStr}
                        onChange={(e) => setConvertAmountStr(e.target.value)}
                        className="mt-1 w-full px-3 py-2 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-sm font-mono font-bold focus:outline-none focus:border-[var(--border-selected)]"
                      />
                    </label>
                    <label className="sm:col-span-5 block">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Biblical Unit
                      </span>
                      <select
                        value={activeMeasure.id}
                        onChange={(e) => setSelectedMeasureId(e.target.value)}
                        className="mt-1 w-full px-3 py-2 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)] text-sm font-semibold focus:outline-none focus:border-[var(--border-selected)]"
                      >
                        {dataset.measures.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.category})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="sm:col-span-4 p-2.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)]">
                      <div className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">
                        Modern Equivalent
                      </div>
                      <div className="text-sm font-bold text-[var(--bronze-btn)]">{convertedMeasure.usCustomary}</div>
                      <div className="text-xs font-mono text-[var(--ink-secondary)]">{convertedMeasure.metric}</div>
                    </div>
                  </div>

                  {/* Quick Famous Bible Presets */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                      Bible Examples:
                    </span>
                    {MEASURE_PRESETS.map((pr) => (
                      <button
                        key={pr.label}
                        type="button"
                        onClick={() => {
                          setSelectedMeasureId(pr.unitId);
                          setConvertAmountStr(String(pr.amount));
                        }}
                        className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--bg-paper)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] cursor-pointer"
                      >
                        {pr.label}
                      </button>
                    ))}
                  </div>

                  {/* Selected Unit Detailed Notes + Strong's + Scriptures */}
                  <div className="pt-2 border-t border-[var(--border-warm)] grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
                    <div className="lg:col-span-7 space-y-2">
                      <p className="text-sm leading-relaxed">{activeMeasure.notes}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {activeMeasure.strongsNumbers.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => onOpenWordStudy(s)}
                            className="px-2 py-0.5 rounded bg-[var(--bg-toolbar)] border border-[var(--border-warm)] font-mono font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline"
                          >
                            {s}
                          </button>
                        ))}
                        {activeMeasure.keyVerses.map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => onNavigateVerse(v)}
                            className="px-2 py-0.5 rounded bg-[var(--bg-paper)] border border-[var(--border-warm)] font-semibold text-[var(--bronze-btn)] cursor-pointer hover:underline"
                          >
                            {formatCanonicalRef(v)} →
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="lg:col-span-5 grid grid-cols-2 gap-1.5">
                      {convertedMeasure.details.map((d) => (
                        <div key={d.label} className="p-2 rounded-lg bg-[var(--bg-paper)] border border-[var(--border-warm)]">
                          <div className="text-[10px] text-[var(--ink-secondary)]">{d.label}</div>
                          <div className="font-mono font-bold text-[11px]">{d.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Category Filter + Search */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                <div className="flex gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {measureCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setMeasureCategory(cat)}
                      className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border ${
                        measureCategory === cat
                          ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                          : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <div className="relative sm:w-64 shrink-0">
                  <Search className="w-3.5 h-3.5 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoComplete="off"
                    value={measureQuery}
                    onChange={(e) => setMeasureQuery(e.target.value)}
                    placeholder="Filter cubit, shekel, denarius..."
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                  />
                  {measureQuery && (
                    <button
                      type="button"
                      onClick={() => setMeasureQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Desktop Reference Table (md+) */}
              <div className="hidden md:block rounded-xl border border-[var(--border-warm)] bg-[var(--bg-card)] overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--bg-toolbar)] border-b border-[var(--border-warm)] text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                      <th className="py-2.5 px-3">Biblical Unit</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">US / Imperial</th>
                      <th className="py-2.5 px-3">Metric</th>
                      <th className="py-2.5 px-3">Key Passages</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMeasures.map((m) => {
                      const active = activeMeasure?.id === m.id;
                      return (
                        <tr
                          key={m.id}
                          onClick={() => {
                            setSelectedMeasureId(m.id);
                            setConvertAmountStr('1');
                          }}
                          className={`border-b border-[var(--border-warm)]/60 cursor-pointer transition-colors ${
                            active ? 'bg-amber-50/70 dark:bg-amber-950/30' : 'hover:bg-[var(--bg-toolbar)]/40'
                          }`}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-sm">{m.name}</div>
                            {m.altNames.length > 0 && (
                              <div className="text-[11px] text-[var(--ink-secondary)]">
                                Also: {m.altNames.join(', ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full bg-[var(--bg-paper)] border border-[var(--border-warm)] text-[10px] font-semibold">
                              {m.category}
                            </span>
                            <span className="ml-1.5 text-[10px] font-mono text-[var(--ink-secondary)]">{m.testament}</span>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold">{m.imperialDisplay}</td>
                          <td className="py-2.5 px-3 font-mono">{m.metricDisplay}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              {m.keyVerses.slice(0, 3).map((v) => (
                                <button
                                  key={v}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onNavigateVerse(v);
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-[var(--bg-paper)] border border-[var(--border-warm)] text-[10px] font-semibold text-[var(--bronze-btn)] hover:underline cursor-pointer"
                                >
                                  {formatCanonicalRef(v)}
                                </button>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Reference Cards (< md) */}
              <div className="md:hidden space-y-2">
                {filteredMeasures.map((m) => {
                  const active = activeMeasure?.id === m.id;
                  return (
                    <div
                      key={m.id}
                      onClick={() => {
                        setSelectedMeasureId(m.id);
                        setConvertAmountStr('1');
                      }}
                      className={`p-3 rounded-xl border cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-card)] border-[var(--border-selected)] shadow-sm'
                          : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm break-words">{m.name}</div>
                          <div className="text-[10px] text-[var(--ink-secondary)]">
                            {m.category} · {m.testament}
                          </div>
                        </div>
                        <div className="text-left sm:text-right min-w-0">
                          <div className="text-xs font-mono font-bold text-[var(--bronze-btn)]">{m.imperialDisplay}</div>
                          <div className="text-[10px] font-mono text-[var(--ink-secondary)]">{m.metricDisplay}</div>
                        </div>
                      </div>
                      <p className="text-xs text-[var(--ink-secondary)] mt-1.5">{m.notes}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════════ */}
          {/* TAB 6: PROPHECIES & FULFILLMENTS                                */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'prophecies' && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              <div
                className={`${
                  mobileShowDetail ? 'hidden lg:flex' : 'flex'
                } flex-col w-full lg:w-[340px] xl:w-[370px] shrink-0 border-r border-[var(--border-warm)] bg-[var(--bg-toolbar)]/40 min-h-0`}
              >
                <div className="p-3 space-y-2 border-b border-[var(--border-warm)] shrink-0">
                  <div className="relative">
                    <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoComplete="off"
                      value={prophecyQuery}
                      onChange={(e) => setProphecyQuery(e.target.value)}
                      placeholder="Search prophecies, prophets, fulfillments..."
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {prophecyQuery && (
                      <button
                        type="button"
                        onClick={() => setProphecyQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {(
                      [
                        ['ALL', 'All Types'],
                        ['explicit_fulfillment', 'Explicit NT'],
                        ['historical_fulfillment', 'Historical'],
                        ['typological', 'Typological'],
                        ['future_promise', 'Future Promise'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setProphecyType(k)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          prophecyType === k
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {prophecyCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setProphecyCategory(cat)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap cursor-pointer border ${
                          prophecyCategory === cat
                            ? 'bg-[var(--bronze-btn)] text-white border-[var(--bronze-btn)]'
                            : 'bg-[var(--bg-card)] border-[var(--border-warm)]'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto safe-bottom-scroll p-2 space-y-1.5">
                  {filteredProphecies.map((p) => {
                    const selected = activeProphecy?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedProphecyId(p.id);
                          setMobileShowDetail(true);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-colors ${
                          selected
                            ? 'bg-[var(--bg-card)] border-[var(--border-selected)] shadow-sm'
                            : 'bg-[var(--bg-card)]/60 border-[var(--border-warm)] hover:border-[var(--border-selected)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 mb-1">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${fulfillmentBadgeStyle(p.fulfillmentType)}`}
                          >
                            {formatFulfillmentLabel(p.fulfillmentType)}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                            {formatYearShort(p.approxProphecyYear)}
                          </span>
                        </div>
                        <div className="font-serif-editorial font-bold text-sm">{p.title}</div>
                        <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                          {p.prophet} · {p.prophecyRefs.slice(0, 2).map(formatCanonicalRef).join(', ')} →{' '}
                          {p.fulfillmentRefs.slice(0, 2).map(formatCanonicalRef).join(', ')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className={`${
                  mobileShowDetail ? 'block' : 'hidden lg:block'
                } flex-1 min-w-0 min-h-0 overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Prophecies
                </button>

                {activeProphecy ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${fulfillmentBadgeStyle(activeProphecy.fulfillmentType)}`}
                          >
                            {formatFulfillmentLabel(activeProphecy.fulfillmentType)}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-toolbar)] border border-[var(--border-warm)]">
                            {activeProphecy.category}
                          </span>
                          {activeProphecy.personId ? (
                            <button
                              type="button"
                              onClick={() => onOpenPerson(activeProphecy.personId)}
                              className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 inline-flex items-center gap-1 cursor-pointer hover:underline"
                            >
                              <User className="w-3 h-3" /> {activeProphecy.prophet} →
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-[var(--ink-secondary)]">
                              {activeProphecy.prophet}
                            </span>
                          )}
                        </div>
                        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-bold">{activeProphecy.title}</h2>
                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <button
                            type="button"
                            onClick={() => onOpenTimelineAtYear(activeProphecy.approxProphecyYear)}
                            className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Clock className="w-3 h-3 text-[var(--bronze-btn)]" />
                            Prophecy Era: {formatYearShort(activeProphecy.approxProphecyYear)} →
                          </button>
                          {activeProphecy.approxFulfillmentYear !== undefined && (
                            <button
                              type="button"
                              onClick={() => onOpenTimelineAtYear(activeProphecy.approxFulfillmentYear!)}
                              className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Clock className="w-3 h-3 text-emerald-600" />
                              Fulfillment Era: {formatYearShort(activeProphecy.approxFulfillmentYear)} →
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            printStudyDocument({
                              title: `Prophecy & Fulfillment: ${activeProphecy.title}`,
                              subtitle: `${activeProphecy.prophet} · ${formatFulfillmentLabel(activeProphecy.fulfillmentType)}`,
                              sections: [
                                {
                                  kind: 'markdown',
                                  heading: 'Prophecy Overview',
                                  content: activeProphecy.prophecySummary,
                                },
                                {
                                  kind: 'verses',
                                  heading: 'Prophecy Passages',
                                  items: activeProphecy.prophecyRefs.map((r) => ({
                                    ref: formatCanonicalRef(r),
                                    text: getVerseFromBible(bible, r),
                                  })),
                                },
                                {
                                  kind: 'markdown',
                                  heading: 'Fulfillment Overview',
                                  content: `${activeProphecy.fulfillmentSummary}\n\n${activeProphecy.notes}`,
                                },
                                {
                                  kind: 'verses',
                                  heading: 'Fulfillment / Echo Passages',
                                  items: activeProphecy.fulfillmentRefs.map((r) => ({
                                    ref: formatCanonicalRef(r),
                                    text: getVerseFromBible(bible, r),
                                  })),
                                },
                              ],
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCreateNote(
                              `Prophecy: ${activeProphecy.title}`,
                              'Prophecies & Fulfillments',
                              `# ${activeProphecy.title}\n\n**Classification:** ${formatFulfillmentLabel(activeProphecy.fulfillmentType)}\n**Prophet:** ${activeProphecy.prophet} (${formatYearShort(activeProphecy.approxProphecyYear)})\n\n## The Prophecy\n${activeProphecy.prophecySummary}\n**Passages:** ${activeProphecy.prophecyRefs.map(formatCanonicalRef).join(', ')}\n\n## The Fulfillment\n${activeProphecy.fulfillmentSummary}\n**Passages:** ${activeProphecy.fulfillmentRefs.map(formatCanonicalRef).join(', ')}\n\n## Scholarly Note\n${activeProphecy.notes}\n\n## My Reflections\n\n`,
                              { linkedEntityIds: [activeProphecy.id, ...(activeProphecy.personId ? [activeProphecy.personId] : [])] }
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <StickyNote className="w-3.5 h-3.5" /> Add Note
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onAskLocalAI(
                              `Examine the prophecy "${activeProphecy.title}" (${activeProphecy.prophecyRefs
                                .map(formatCanonicalRef)
                                .join(', ')}) and its ${formatFulfillmentLabel(activeProphecy.fulfillmentType).toLowerCase()} in ${activeProphecy.fulfillmentRefs
                                .map(formatCanonicalRef)
                                .join(', ')}, including historical context and covenantal meaning.`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    {/* Side-by-Side Prophecy vs Fulfillment Comparison */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0 overflow-hidden break-words">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                            1. The Prophecy ({formatYearShort(activeProphecy.approxProphecyYear)})
                          </h3>
                          <span className="text-[10px] text-[var(--ink-secondary)]">{activeProphecy.prophet}</span>
                        </div>
                        <p className="text-sm leading-relaxed">{activeProphecy.prophecySummary}</p>
                        <div className="space-y-2">{activeProphecy.prophecyRefs.map(renderVerseCard)}</div>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3 min-w-0 overflow-hidden break-words">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                            2. Fulfillment / Redemptive Realization
                          </h3>
                          {activeProphecy.approxFulfillmentYear !== undefined && (
                            <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                              {formatYearShort(activeProphecy.approxFulfillmentYear)}
                            </span>
                          )}
                        </div>
                        <p className="text-sm leading-relaxed">{activeProphecy.fulfillmentSummary}</p>
                        <div className="space-y-2">{activeProphecy.fulfillmentRefs.map(renderVerseCard)}</div>
                      </div>
                    </div>

                    {activeProphecy.notes && (
                      <div className="p-3.5 rounded-xl bg-[var(--bg-toolbar)]/70 border border-[var(--border-warm)] text-xs sm:text-sm leading-relaxed text-[var(--ink-secondary)]">
                        <strong className="text-[var(--ink-primary)]">Historical &amp; Hermeneutical Note:</strong>{' '}
                        {activeProphecy.notes}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-sm text-[var(--ink-secondary)]">Select a prophecy to compare prophecy and fulfillment texts.</div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
