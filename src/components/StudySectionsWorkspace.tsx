import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookA,
  BookOpen,
  Calculator,
  Clock,
  Columns4,
  Flame,
  HandHeart,
  MapPin,
  Printer,
  Scale,
  Search,
  Sparkles,
  StickyNote,
  User,
  X,
} from 'lucide-react';
import type {
  BibleDictionaryEntry,
  BiblePrayerEntry,
  BiblicalMeasureEntry,
  GospelHarmonyEntry,
  LexiconWord,
  ProphecyFulfillmentEntry,
  ProphecyFulfillmentType,
  StudySectionDeepLink,
  StudySectionsDataset,
  StudySectionTab,
} from '../types/models';
import { formatCanonicalRef, parseCanonicalId } from '../data/books';
import { loadBibleTranslation, loadStrongsLexicon, type BibleTextData } from '../engines/dataLoader';
import { printStudyDocument } from '../engines/printHelper';
import { formatYearShort } from '../engines/synchronologyEngine';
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
  loadStudySections,
  runBibleConcordance,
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
  { id: 'concordance', label: 'Full Concordance', shortLabel: 'Concordance', icon: Search },
  { id: 'dictionary', label: 'Bible Dictionary', shortLabel: 'Dictionary', icon: BookA },
  { id: 'prayers', label: 'Prayers of the Bible', shortLabel: 'Prayers', icon: HandHeart },
  { id: 'harmony', label: 'Harmony of the Gospels', shortLabel: 'Gospel Harmony', icon: Columns4 },
  { id: 'measures', label: 'Weights, Measures & Currency', shortLabel: 'Weights & Measures', icon: Scale },
  { id: 'prophecies', label: 'Prophecies & Fulfillments', shortLabel: 'Prophecies', icon: Flame },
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
  const [activeTab, setActiveTab] = useState<StudySectionTab>('concordance');
  const [dataset, setDataset] = useState<StudySectionsDataset>(EMPTY_STUDY_SECTIONS);
  const [loading, setLoading] = useState(true);
  const [bible, setBible] = useState<BibleTextData | null>(null);
  const [lexiconList, setLexiconList] = useState<LexiconWord[]>([]);

  // Mobile master/detail toggle for split-pane tabs
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(mobileInitialDetail);

  // Tab 1: Full Concordance state
  const [concQuery, setConcQuery] = useState('grace');
  const [concTestament, setConcTestament] = useState<'ALL' | 'OT' | 'NT'>('ALL');
  const [concBookId, setConcBookId] = useState<string>('');
  const [concMatchMode, setConcMatchMode] = useState<'word' | 'contains'>('word');

  // Tab 2: Bible Dictionary state
  const [dictQuery, setDictQuery] = useState('');
  const [dictCategory, setDictCategory] = useState('ALL');
  const [selectedDictId, setSelectedDictId] = useState('dict-grace');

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

  // Load dataset + active translation + Strong's lexicon
  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([loadStudySections(), loadStrongsLexicon().catch(() => ({ list: [] as LexiconWord[] }))]).then(
      ([data, lex]) => {
        if (!alive) return;
        setDataset(data);
        setLexiconList(lex.list);
        if (data.dictionary.length > 0 && !data.dictionary.some((d) => d.id === selectedDictId)) {
          setSelectedDictId(data.dictionary[0].id);
        }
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
      }
    );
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
    if (deepLink.tab === 'concordance') {
      if (deepLink.query) {
        setConcQuery(deepLink.query);
        setConcBookId('');
        setConcTestament('ALL');
      }
    } else if (deepLink.tab === 'dictionary' && deepLink.itemId) {
      setSelectedDictId(deepLink.itemId);
      setDictQuery('');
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

  // ── 2. Dictionary computations ──────────────────────────────────────────────
  const dictCategories = useMemo(
    () => ['ALL', ...Array.from(new Set(dataset.dictionary.map((d) => d.category))).sort()],
    [dataset.dictionary]
  );

  const filteredDict = useMemo(() => {
    const q = compileSearchQuery(dictQuery);
    const list = dataset.dictionary.filter((d) => dictCategory === 'ALL' || d.category === dictCategory);
    if (!q.folded) return list;
    return list
      .map((d) => {
        const strongsHit = q.strongsNorm && d.strongsNumbers.some((s) => s.toLowerCase() === q.strongsNorm) ? 1100 : 0;
        const sc = Math.max(
          strongsHit,
          scoreTextField(d.term, q, { exact: 1050, startWord: 950, prefix: 850, word: 720, substring: 300 }),
          scoreTextField(d.summary, q, { word: 420, allTokens: 320, substring: 150 }),
          scoreTextField(d.definition, q, { word: 260, allTokens: 200, substring: 80 })
        );
        return { d, sc };
      })
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || a.d.term.localeCompare(b.d.term))
      .map((x) => x.d);
  }, [dataset.dictionary, dictCategory, dictQuery]);

  const activeDict: BibleDictionaryEntry | undefined =
    dataset.dictionary.find((d) => d.id === selectedDictId) || filteredDict[0];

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
        className="w-full text-left p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] transition-colors cursor-pointer group"
      >
        <div className="flex items-center justify-between gap-2 mb-1">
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
              Concordance · {dataset.dictionary.length} Dictionary Articles · {dataset.prayers.length} Prayers ·{' '}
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
          {/* TAB 2: BIBLE DICTIONARY                                         */}
          {/* ═══════════════════════════════════════════════════════════════ */}
          {activeTab === 'dictionary' && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Left Master List */}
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
                      value={dictQuery}
                      onChange={(e) => setDictQuery(e.target.value)}
                      placeholder="Search terms, theology, or Strong's (G5485)..."
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-warm)] text-xs focus:outline-none focus:border-[var(--border-selected)]"
                    />
                    {dictQuery && (
                      <button
                        type="button"
                        onClick={() => setDictQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {dictCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setDictCategory(cat)}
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
                            {d.strongsNumbers[0] || ''}
                          </span>
                        </div>
                        <div className="text-[10px] text-[var(--ink-secondary)] mb-0.5">{d.category}</div>
                        <div className="text-xs text-[var(--ink-secondary)] line-clamp-2">{d.summary}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Detail Pane */}
              <div
                className={`${
                  mobileShowDetail ? 'flex' : 'hidden lg:flex'
                } flex-1 min-w-0 min-h-0 flex-col overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden inline-flex items-center gap-1.5 self-start px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Dictionary
                </button>

                {activeDict ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div>
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-[var(--bronze-btn)] mb-1.5">
                          {activeDict.category}
                        </span>
                        <h2 className="font-serif-editorial text-2xl sm:text-3xl font-bold">{activeDict.term}</h2>
                        <p className="text-sm text-[var(--ink-secondary)] mt-1">{activeDict.summary}</p>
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
                              subtitle: activeDict.category,
                              sections: [
                                { kind: 'markdown', heading: 'Definition', content: `${activeDict.summary}\n\n${activeDict.definition}` },
                                ...(activeDict.strongsNumbers.length
                                  ? [{ kind: 'chips' as const, heading: "Strong's Numbers", items: activeDict.strongsNumbers }]
                                  : []),
                                {
                                  kind: 'verses',
                                  heading: 'Key Scriptures',
                                  items: activeDict.keyVerses.map((v) => ({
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
                              `Dictionary: ${activeDict.term}`,
                              'Bible Dictionary',
                              `# ${activeDict.term}\n\n**Category:** ${activeDict.category}\n${
                                activeDict.strongsNumbers.length
                                  ? `**Strong's:** ${activeDict.strongsNumbers.join(', ')}\n`
                                  : ''
                              }\n${activeDict.definition}\n\n**Key Verses:** ${activeDict.keyVerses
                                .map(formatCanonicalRef)
                                .join(', ')}\n\n## My Study Notes\n\n`,
                              { linkedEntityIds: [activeDict.id, ...activeDict.strongsNumbers] }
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
                              `Explain the biblical concept "${activeDict.term}" (${activeDict.strongsNumbers.join(', ')}) across Old and New Testament Scripture, citing ${activeDict.keyVerses
                                .map(formatCanonicalRef)
                                .join(', ')}.`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Local AI Insights
                        </button>
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] text-sm sm:text-base leading-relaxed">
                      {activeDict.definition}
                    </div>

                    {activeDict.strongsNumbers.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Original Language Links (Strong&apos;s Lexicon)
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          {activeDict.strongsNumbers.map((s) => (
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

                    {activeDict.relatedTerms.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                          Related Dictionary Articles
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                          {activeDict.relatedTerms.map((rt) => {
                            const target = dataset.dictionary.find(
                              (d) =>
                                d.term.toLowerCase() === rt.toLowerCase() ||
                                d.term.toLowerCase().startsWith(`${rt.toLowerCase()} (`)
                            );
                            return (
                              <button
                                key={rt}
                                type="button"
                                onClick={() => {
                                  if (target) setSelectedDictId(target.id);
                                  else {
                                    setConcQuery(rt);
                                    setActiveTab('concordance');
                                  }
                                }}
                                className="px-2.5 py-1 rounded-full bg-[var(--bg-toolbar)] border border-[var(--border-warm)] hover:border-[var(--border-selected)] text-xs font-semibold cursor-pointer"
                              >
                                {rt} {target ? '→' : '(Concordance)'}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ink-secondary)]">
                        Key Scriptures ({activeDict.keyVerses.length})
                      </h3>
                      <div className="grid grid-cols-1 gap-2">{activeDict.keyVerses.map(renderVerseCard)}</div>
                    </div>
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
                  mobileShowDetail ? 'flex' : 'hidden lg:flex'
                } flex-1 min-w-0 min-h-0 flex-col overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden inline-flex items-center gap-1.5 self-start px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Prayers
                </button>

                {activePrayer ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div>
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
                  mobileShowDetail ? 'flex' : 'hidden lg:flex'
                } flex-1 min-w-0 min-h-0 flex-col overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden inline-flex items-center gap-1.5 self-start px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Gospel Harmony
                </button>

                {activeHarmony ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div>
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
                                className="px-3 py-2 text-xs font-bold text-white flex items-center justify-between"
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
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm">{m.name}</div>
                          <div className="text-[10px] text-[var(--ink-secondary)]">
                            {m.category} · {m.testament}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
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
                  mobileShowDetail ? 'flex' : 'hidden lg:flex'
                } flex-1 min-w-0 min-h-0 flex-col overflow-y-auto safe-bottom-scroll p-4 sm:p-6 space-y-4`}
              >
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="lg:hidden inline-flex items-center gap-1.5 self-start px-3 py-1.5 rounded-lg bg-[var(--bg-toolbar)] border border-[var(--border-warm)] text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Prophecies
                </button>

                {activeProphecy ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-warm)] pb-4">
                      <div>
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
                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--bronze-btn)]">
                            1. The Prophecy ({formatYearShort(activeProphecy.approxProphecyYear)})
                          </h3>
                          <span className="text-[10px] text-[var(--ink-secondary)]">{activeProphecy.prophet}</span>
                        </div>
                        <p className="text-sm leading-relaxed">{activeProphecy.prophecySummary}</p>
                        <div className="space-y-2">{activeProphecy.prophecyRefs.map(renderVerseCard)}</div>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-warm)] space-y-3">
                        <div className="flex items-center justify-between">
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
