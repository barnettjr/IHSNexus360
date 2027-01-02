import { describe, expect, it } from 'vitest';
import synchronologyData from '../../public/data/synchronology.json';
import peopleData from '../../public/data/people.json';
import placesData from '../../public/data/places.json';
import studySectionsData from '../../public/data/study_sections.json';
import bookOverviewsData from '../../public/data/book_overviews.json';
import fullDictionaryData from '../../public/data/bible_dictionary.json';
import crossRefsData from '../../public/data/cross_refs.json';
import {
  extractScriptureReferences,
  findScriptureRefSpans,
  findStrongsRefSpans,
  formatCanonicalRef,
  parseVerseEmbeddedReferences,
  validateScriptureReferences,
} from '../data/books';
import { assertNoCloudAI, isLoopbackUrl } from './privacyGuard';
import { findMatchingTopic, normalizeTopicKey } from './topicChainEngine';
import { parseEditorialBlocks } from '../components/RichEditorialPreview';
import {
  getContemporariesForPerson,
  getHistoricalEmpiresForPlace,
  getSynchronologyForVerse,
  getSynchronologySnapshotForYear,
  isSynchronologyEntryActiveAtYear,
  mapCustomEventToSynchronology,
} from './synchronologyEngine';
import type {
  BiblicalPerson,
  BiblicalPlace,
  BookOverviewEntry,
  FullDictionaryEntry,
  StudySectionsDataset,
  SynchronologyEntry,
} from '../types/models';
import {
  convertBiblicalMeasure,
  formatBookOverviewRagContext,
  formatStudySectionsRagContext,
  getBookOverviewById,
  getStudyLinksForPerson,
  getStudyLinksForPlace,
  getStudyLinksForVerse,
  runBibleConcordance,
  searchBookOverviews,
  searchFullDictionary,
  searchStudySections,
} from './studySectionsEngine';
import { computeTableSyncMerge, filterExportableKv, type UserBackupPayload } from '../db/storage';
import { decryptPayload, encryptPayload } from './cryptoAndDriveSync';
import {
  buildLexiconSearchIndex,
  compileSearchQuery,
  matchRelevantTopicsForDocument,
  scoreIndexedLexiconWord,
  scorePerson,
  scorePlace,
} from './searchRanking';
import {
  buildReverseCrossRefMap,
  getBidirectionalTskRefs,
} from './dataLoader';
import {
  computeGraphLayout,
  decodeGraphRef,
  encodeGraphRef,
  GRAPH_KIND_META,
  type GraphItem,
  type GraphKind,
} from './knowledgeGraphEngine';

describe('IHS Nexus 360 Web Core Engines', () => {
  it('extracts and validates canonical Scripture references accurately', () => {
    const refs = extractScriptureReferences('Compare Genesis 1:1 with John 1:1 and Romans 10:13.');
    expect(refs).toEqual(['GEN.1.1', 'JHN.1.1', 'ROM.10.13']);
    expect(formatCanonicalRef('ROM.10.13')).toBe('Romans 10:13');

    const val = validateScriptureReferences('Valid: John 3:16; Invalid: Genesis 99:99');
    expect(val.valid).toContain('JHN.3.16');
    expect(val.invalidRaw.length).toBe(1);
  });

  it('enforces strict ZERO CLOUD AI via PrivacyGuard', () => {
    expect(() => assertNoCloudAI('https://api.openai.com/v1/chat/completions')).toThrow();
    expect(() => assertNoCloudAI('https://generativelanguage.googleapis.com/v1beta/models')).toThrow();
    expect(() => assertNoCloudAI('https://api.anthropic.com/v1/messages')).toThrow();
    expect(isLoopbackUrl('http://127.0.0.1:11434/api/chat')).toBe(true);
    expect(isLoopbackUrl('http://localhost:1234/v1/chat/completions')).toBe(true);
    expect(isLoopbackUrl('https://example.com')).toBe(false);
  });

  it('matches sermon topic tags case-insensitively to custom and built-in Thompson topics', () => {
    expect(normalizeTopicKey('#End-Times')).toBe('end times');
    const matched = findMatchingTopic('End Times', [
      {
        id: 't-user-1',
        chainNumber: 5334,
        name: 'End times',
        category: 'Custom Topic',
        description: '',
        keyVerses: [],
        relatedTopics: [],
      },
    ]);
    expect(matched?.id).toBe('t-user-1');
  });

  it('extracts AMP & translation embedded cross-reference blocks into clickable chips while preserving amplifications', () => {
    const ampPsalm110 =
      'The Lord (Father) says to my Lord (the Messiah, His Son), "Sit at My right hand Until I make Your enemies a footstool for Your feet [subjugating them into complete submission]." [Josh 10:24; Matt 26:64; Acts 2:34; 1 Cor 15:25; Col 3:1; Heb 12:2]';
    const parsed = parseVerseEmbeddedReferences(ampPsalm110, 'PSA', 110);
    expect(parsed.displayText).toBe(
      'The Lord (Father) says to my Lord (the Messiah, His Son), "Sit at My right hand Until I make Your enemies a footstool for Your feet [subjugating them into complete submission]."'
    );
    expect(parsed.refs.map((r) => r.canonicalId)).toEqual([
      'JOS.10.24',
      'MAT.26.64',
      'ACT.2.34',
      '1CO.15.25',
      'COL.3.1',
      'HEB.12.2',
    ]);

    // Same-book continuations, ranges, single-chapter books, and relative verse markers
    const multi = parseVerseEmbeddedReferences(
      'He was pierced for our transgressions [cf. Isa 53:4-5, 11; 54:10; Jude 9; v. 12].',
      'PSA',
      22
    );
    expect(multi.displayText).toBe('He was pierced for our transgressions.');
    expect(multi.refs).toEqual([
      { canonicalId: 'ISA.53.4', label: 'Isaiah 53:4–5' },
      { canonicalId: 'ISA.53.11', label: 'Isaiah 53:11' },
      { canonicalId: 'ISA.54.10', label: 'Isaiah 54:10' },
      { canonicalId: 'JUD.1.9', label: 'Jude 1:9' },
      { canonicalId: 'JUD.1.12', label: 'Jude 1:12' },
    ]);

    // Mixed amplification prose + reference keeps prose intact AND still produces clickable chips
    const mixed = parseVerseEmbeddedReferences(
      'The rock was Christ [literally, the spiritual Rock; cf. 1 Cor 10:4].',
      'EXO',
      17
    );
    expect(mixed.displayText).toBe('The rock was Christ [literally, the spiritual Rock; cf. 1 Cor 10:4].');
    expect(mixed.refs).toEqual([{ canonicalId: '1CO.10.4', label: '1 Corinthians 10:4' }]);
  });

  it('ranks exact & diacritic-folded Strong’s Lexicon, People, and Places matches first', () => {
    const words = [
      { strongsNumber: 'H7237', language: 'Hebrew' as const, originalScript: 'רַבָּה', transliteration: 'Rabbâh', pronunciation: "rab-baw'", shortDefinition: 'Rabbah, Rabbath.', fullDefinition: 'Rabbah, the name of two places', rootWord: '' },
      { strongsNumber: 'H7676', language: 'Hebrew' as const, originalScript: 'שַׁבָּת', transliteration: 'shabbâth', pronunciation: "shab-bawth'", shortDefinition: '([phrase] every) sabbath.', fullDefinition: 'intermission, i.e (specifically) the Sabbath', rootWord: '' },
      { strongsNumber: 'H8593', language: 'Hebrew' as const, originalScript: 'תַּעַר', transliteration: 'taʻar', pronunciation: "tah'-ar", shortDefinition: '(pen-) knife, razor, scabbard, shave, sheath.', fullDefinition: 'a knife or razor; also a scabbard', rootWord: '' },
      { strongsNumber: 'G4521', language: 'Greek' as const, originalScript: 'σάββατον', transliteration: 'sábbaton', pronunciation: '', shortDefinition: 'sabbath (day), week', fullDefinition: 'the Sabbath', rootWord: '' },
      { strongsNumber: 'G5', language: 'Greek' as const, originalScript: 'Ἀββᾶ', transliteration: 'Abbâ', pronunciation: '', shortDefinition: 'Abba', fullDefinition: 'father as a vocative | KJV usage: Abba', rootWord: '' },
      { strongsNumber: 'G912', language: 'Greek' as const, originalScript: 'Βαραββᾶς', transliteration: 'Barabbâs', pronunciation: '', shortDefinition: 'Barabbas', fullDefinition: 'Barabbas, an Israelite', rootWord: '' },
      { strongsNumber: 'H2617', language: 'Hebrew' as const, originalScript: 'חֵסֵד', transliteration: 'chêçêd', pronunciation: "kheh'-sed", shortDefinition: 'favour, kindly, lovingkindness, mercy.', fullDefinition: 'kindness; piety', rootWord: '' },
    ];
    const index = buildLexiconSearchIndex(words);
    const qAbba = compileSearchQuery('abba');
    const rankedAbba = index
      .map((item) => ({ sn: item.word.strongsNumber, sc: scoreIndexedLexiconWord(item, qAbba, item.word.strongsNumber === 'H7676' ? 108 : 3) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc);
    expect(rankedAbba[0].sn).toBe('G5');

    // Strong's Hebrew samekh 'ç' transliteration matches "chesed" -> H2617 #1
    const qChesed = compileSearchQuery('chesed');
    const rankedChesed = index
      .map((item) => ({ sn: item.word.strongsNumber, sc: scoreIndexedLexiconWord(item, qChesed, 240) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc);
    expect(rankedChesed[0].sn).toBe('H2617');

    // Places: exact "Ur" outranks "Jerusalem" mentioning "during"/"buried"
    const qUr = compileSearchQuery('ur');
    const urScore = scorePlace({ id: 'pl-ur', name: 'Ur', type: 'City', desc: 'Birthplace of Abraham', lat: 30.96, lon: 46.1, vc: 5 }, qUr);
    const jerScore = scorePlace({ id: 'pl-jer', name: 'Jerusalem', type: 'City', desc: 'Capital during David’s reign', lat: 31.78, lon: 35.23, vc: 800 }, qUr);
    expect(urScore).toBeGreaterThan(jerScore);

    // People: exact "David" outranks someone mentioning "David" in bio
    const qDavid = compileSearchQuery('david');
    const davidScore = scorePerson({ id: 'p-david', name: 'David', bio: 'King of Israel', vc: 950, rels: [] }, qDavid);
    const aaronScore = scorePerson({ id: 'p-other', name: 'Abiathar', bio: 'Priest loyal to David', vc: 30, rels: [] }, qDavid);
    expect(davidScore).toBeGreaterThan(aaronScore);
  });

  it('finds inline Scripture spans accurately and prevents false-positive substring topic links like Ader/Adin', () => {
    const spans = findScriptureRefSpans('See Genesis 3:15 and Revelation 21:1-4 (time is 3:15).');
    expect(spans.map((s) => ({ raw: s.raw, cid: s.canonicalId }))).toEqual([
      { raw: 'Genesis 3:15', cid: 'GEN.3.15' },
      { raw: 'Revelation 21:1-4', cid: 'REV.21.1' },
    ]);

    const matched = matchRelevantTopicsForDocument(
      'End Times - Deep Study',
      'A careful reader and leader studying Revelation 21:1, Matthew 24:30, and Daniel 12:1.',
      ['REV.21.1', 'MAT.24.30', 'DAN.12.1'],
      [
        { id: 't-ader', chainNumber: 95, name: 'Ader', category: 'People', description: '', keyVerses: [], relatedTopics: [] },
        { id: 't-adin', chainNumber: 97, name: 'Adin', category: 'People', description: '', keyVerses: [], relatedTopics: [] },
        { id: 't-end', chainNumber: 5334, name: 'End Times', category: 'Prophecy', description: '', keyVerses: ['REV.21.1', 'MAT.24.30'], relatedTopics: [] },
        { id: 't-sc', chainNumber: 3200, name: 'Second Coming', category: 'Prophecy', description: '', keyVerses: ['MAT.24.30', 'REV.21.1', 'DAN.12.1'], relatedTopics: [] },
      ],
      10
    );
    expect(matched).toEqual(['t-end', 't-sc']);
    expect(matched).not.toContain('t-ader');
    expect(matched).not.toContain('t-adin');
  });

  it('parses GFM Markdown tables (headers, alignments, rows, and inline cells) for Preview mode', () => {
    const md = [
      '## Daniel 2 Statue',
      '| Material | Traditional Interpretation |',
      '|---|---|',
      '| Gold | Babylon |',
      '| Silver | Medo-Persia |',
      '| Bronze | Greece |',
      '| Iron | Rome |',
      '| Iron mixed with clay | A divided or unstable final phase |',
    ].join('\n');

    const blocks = parseEditorialBlocks(md);
    expect(blocks.length).toBe(2);
    expect(blocks[0]).toEqual({ type: 'h2', text: 'Daniel 2 Statue' });
    expect(blocks[1].type).toBe('table');
    if (blocks[1].type === 'table') {
      expect(blocks[1].headers).toEqual(['Material', 'Traditional Interpretation']);
      expect(blocks[1].alignments).toEqual(['left', 'left']);
      expect(blocks[1].rows.length).toBe(5);
      expect(blocks[1].rows[0]).toEqual(['Gold', 'Babylon']);
      expect(blocks[1].rows[4]).toEqual(['Iron mixed with clay', 'A divided or unstable final phase']);
    }

    // Also supports explicit alignments and pipe tables without outer pipes
    const aligned = parseEditorialBlocks('Book | Chapter | Count\n:--- | :---: | ---:\nDaniel | Daniel 2:31 | 12');
    expect(aligned.length).toBe(1);
    if (aligned[0].type === 'table') {
      expect(aligned[0].alignments).toEqual(['left', 'center', 'right']);
      expect(aligned[0].rows[0]).toEqual(['Daniel', 'Daniel 2:31', '12']);
    }
  });

  it('detects clickable Hebrew (H#) and Greek (G#) Strong’s links in notes cleanly', () => {
    const spans = findStrongsRefSpans('Compare chesed (H2617 / H#0430) with charis (G5485) and Abba (G0005), ignore H99999 and 5G.');
    expect(spans.map((s) => ({ raw: s.raw, sn: s.strongsNumber }))).toEqual([
      { raw: 'H2617', sn: 'H2617' },
      { raw: 'H#0430', sn: 'H430' },
      { raw: 'G5485', sn: 'G5485' },
      { raw: 'G0005', sn: 'G5' },
    ]);
  });

  it('powers Adams Stream of Time synchronology, dual chronology overlaps, contemporaries, places, and custom pins', () => {
    const entries = synchronologyData as SynchronologyEntry[];
    expect(entries.length).toBeGreaterThanOrEqual(140);

    // 740 BC Historical: Isaiah, Uzziah/Jotham, Assyria's Tiglath-Pileser III, AND First Olympics / Founding of Rome!
    const snap740 = getSynchronologySnapshotForYear(-740, 'historical', entries);
    const ids740 = snap740.map((e) => e.id);
    expect(ids740).toContain('prp-isaiah');
    expect(ids740).toContain('kju-10-uzziah');
    expect(ids740).toContain('mes-tiglath3');
    expect(ids740).toContain('grc-olympics-rome');

    // 586 BC Historical: Fall of Jerusalem, Jeremiah, Daniel, Ezekiel & Babylon (Gold)!
    const snap586 = getSynchronologySnapshotForYear(-586, 'historical', entries);
    const ids586 = snap586.map((e) => e.id);
    expect(ids586).toContain('kju-20-zedekiah');
    expect(ids586).toContain('prp-jeremiah');
    expect(ids586).toContain('prp-daniel');
    expect(ids586).toContain('bab-nebuchadnezzar');

    // 1900 BC Adams/Ussher: Shem (600 yrs) overlaps Abraham!
    const snap1900Ussher = getSynchronologySnapshotForYear(-1900, 'ussher', entries);
    const ids1900 = snap1900Ussher.map((e) => e.id);
    expect(ids1900).toContain('pat-shem');
    expect(ids1900).toContain('pat-abraham');

    // Verse context for Daniel 2:38 surfaces Gold · Babylon & Nebuchadnezzar
    const danCtx = getSynchronologyForVerse('DAN.2.38', entries, 'historical');
    expect(danCtx.danielKingdom).toBe('Gold · Babylon');
    expect(danCtx.rulingEmpires.some((e) => e.id === 'bab-nebuchadnezzar')).toBe(true);

    // NT verses like Colossians 1:13 and John 1:1 stay in the AD Roman era (never hijacked by 4004 BC Creation citing COL.1.16 / JHN.1.1!)
    const colCtx = getSynchronologyForVerse('COL.1.13', entries, 'historical');
    expect(colCtx.anchorYear).toBeGreaterThanOrEqual(55);
    expect(colCtx.anchorYear).toBeLessThanOrEqual(68);
    expect(colCtx.danielKingdom).toBe('Iron · Rome');
    expect(colCtx.rulingEmpires.some((e) => e.id === 'rom-nero-martyrdoms')).toBe(true);
    expect(colCtx.contemporaryLeaders.some((e) => e.id === 'pat-adam')).toBe(false);

    const johnCtx = getSynchronologyForVerse('JHN.1.1', entries, 'historical');
    expect(johnCtx.anchorYear).toBeGreaterThanOrEqual(-5);
    expect(johnCtx.contemporaryLeaders.some((e) => e.id === 'pat-adam')).toBe(false);

    // Contemporaries for Isaiah include Hezekiah, Micah, and Sennacherib / Tiglath-Pileser III
    const isaSync = getContemporariesForPerson('Isaiah', entries, 'historical');
    const isaContempNames = isaSync.contemporaries.map((c) => c.name);
    expect(isaContempNames).toContain('Hezekiah');
    expect(isaContempNames).toContain('Micah');
    expect(isaSync.rulingEmpires.some((e) => e.id === 'mes-sennacherib')).toBe(true);

    // Historical empires for Jerusalem span Babylon, Persia, Greece & Rome
    const jerSync = getHistoricalEmpiresForPlace('Jerusalem', entries, 'historical');
    expect(jerSync.entries.length).toBeGreaterThanOrEqual(20);
    expect(jerSync.danielKingdoms).toContain('Gold · Babylon');
    expect(jerSync.danielKingdoms).toContain('Iron · Rome');

    // Custom user pins map cleanly into Stream of Time with optional End Year & Stream selection
    const pin = mapCustomEventToSynchronology({
      id: 'ev-user-1',
      title: 'My Exile Notes',
      category: 'Exile',
      description: 'Notes on Daniel 9:24',
      dateDisplay: '605–536 BC',
      yearNumeric: -605,
      endYearNumeric: -536,
      stream: 'personal',
      dateBasis: 'estimated_historical',
      dateExplanation: 'Personal pin',
      keyVerses: ['DAN.9.24'],
      isUserCreated: true,
    });
    expect(pin.stream).toBe('personal');
    expect(pin.historicalStart).toBe(-605);
    expect(pin.historicalEnd).toBe(-536);
    expect(pin.isUserCreated).toBe(true);
  });

  it('links people.json bidirectionally and matches Jesus Christ (jesus_905) unambiguously without cross-linking namesakes', () => {
    const people = peopleData as BiblicalPerson[];
    const entries = synchronologyData as SynchronologyEntry[];
    const byId = new Map(people.map((p) => [p.id, p]));

    // 1. Jesus Christ (jesus_905) has BOTH relatives/apostles AND Adams Synchronology; Jesus (Justus) (jesus_904) does NOT hijack Jesus Christ's timeline!
    const jesusChrist = byId.get('jesus_905')!;
    const jesusJustus = byId.get('jesus_904')!;
    expect(jesusChrist.name).toBe('Jesus Christ');
    expect(jesusJustus.name).toBe('Jesus (Justus)');
    expect((jesusChrist.rels || []).some((r) => r.id === 'mary_1938')).toBe(true);
    expect((jesusChrist.rels || []).some((r) => r.id === 'john_1677')).toBe(true);

    const jesusChristSync = getContemporariesForPerson(jesusChrist.name, entries, 'historical', jesusChrist.id, jesusChrist.alt || []);
    const jesusJustusSync = getContemporariesForPerson(jesusJustus.name, entries, 'historical', jesusJustus.id, jesusJustus.alt || []);
    expect(jesusChristSync.matchedEntries.some((e) => e.id === 'cov-incarnation')).toBe(true);
    expect(jesusChristSync.matchedEntries.some((e) => e.id === 'cov-ministry-cross')).toBe(true);
    expect(jesusChristSync.historicalSpan).toEqual({ start: -5, end: 30 });
    expect(jesusChristSync.contemporaries.some((c) => c.personId === 'mary_1938')).toBe(true);
    expect(jesusChristSync.contemporaries.some((c) => c.personId === 'lazarus_1812')).toBe(true);
    expect(jesusJustusSync.matchedEntries.length).toBe(0);

    // 2. Searching "jesus" ranks Jesus Christ #1 above Jesus (Justus)
    const qJesus = compileSearchQuery('jesus');
    expect(scorePerson(jesusChrist, qJesus)).toBeGreaterThan(scorePerson(jesusJustus, qJesus));

    // 3. Jacob (Israel) vs Jacob (father of Joseph) stay strictly separated
    const patriarchJacob = byId.get('israel_682')!;
    const fatherOfJoseph = byId.get('jacob_683')!;
    expect(getContemporariesForPerson(patriarchJacob.name, entries, 'historical', patriarchJacob.id).matchedEntries.some((e) => e.id === 'pat-jacob')).toBe(true);
    expect(getContemporariesForPerson(fatherOfJoseph.name, entries, 'historical', fatherOfJoseph.id).matchedEntries.length).toBe(0);

    // 4. Every personLinks ID in synchronology.json exists in people.json, and all people.json relationships are 100% bidirectional
    for (const entry of entries) {
      for (const pid of Object.values(entry.personLinks || {})) {
        expect(byId.has(pid)).toBe(true);
      }
    }
    let asymmetric = 0;
    for (const p of people) {
      for (const r of p.rels || []) {
        if (r.id && byId.has(r.id)) {
          const target = byId.get(r.id)!;
          if (!(target.rels || []).some((tr) => tr.id === p.id)) asymmetric++;
        }
      }
    }
    expect(asymmetric).toBe(0);
  });

  it('powers Study Sections (Concordance, Dictionary, Prayers, Gospel Harmony, Weights/Measures Converter & Prophecies) with full cross-app linking', () => {
    const study = studySectionsData as StudySectionsDataset;
    const people = peopleData as BiblicalPerson[];
    const places = placesData as BiblicalPlace[];
    const peopleById = new Map(people.map((p) => [p.id, p]));
    const placesById = new Map(places.map((p) => [p.id, p]));

    // 1. Dataset completeness & strict referential integrity
    expect(study.dictionary.length).toBeGreaterThanOrEqual(100);
    expect(study.prayers.length).toBeGreaterThanOrEqual(40);
    expect(study.harmony.length).toBeGreaterThanOrEqual(55);
    expect(study.measures.length).toBeGreaterThanOrEqual(30);
    expect(study.prophecies.length).toBeGreaterThanOrEqual(35);

    for (const pr of study.prayers) {
      if (pr.personId) expect(peopleById.has(pr.personId)).toBe(true);
    }
    for (const pr of study.prophecies) {
      if (pr.personId) expect(peopleById.has(pr.personId)).toBe(true);
    }
    for (const h of study.harmony) {
      if (h.placeId) expect(placesById.has(h.placeId)).toBe(true);
    }

    // 2. Live 66-book Concordance counts occurrences, OT/NT split, and book distribution accurately
    const miniBible = {
      GEN: [['In the beginning God created the heaven and the earth.', 'And Noah found grace in the eyes of the LORD.']],
      JHN: [['And the Word was made flesh, and dwelt among us, full of grace and truth.', 'And of his fulness have all we received, and grace for grace.']],
      EPH: [['For by grace are ye saved through faith; and that not of yourselves.']],
    };
    const conc = runBibleConcordance(miniBible, 'grace');
    expect(conc.totalOccurrences).toBe(5);
    expect(conc.verseCount).toBe(4);
    expect(conc.bookCount).toBe(3);
    expect(conc.otOccurrences).toBe(1);
    expect(conc.ntOccurrences).toBe(4);
    expect(conc.hits.find((h) => h.cid === 'JHN.1.2')?.matchCount).toBe(2);

    // 3. Interactive Biblical Unit Converter (Noah's Ark 300 cubits & Unforgiving Servant 10,000 talents)
    const cubit = study.measures.find((m) => m.id === 'meas-cubit')!;
    const arkLen = convertBiblicalMeasure(cubit, 300);
    expect(arkLen.usCustomary).toContain('450');
    expect(arkLen.metric).toContain('137.16');

    const talent = study.measures.find((m) => m.id === 'meas-talent-weight')!;
    const debt = convertBiblicalMeasure(talent, 10000);
    expect(debt.wageContext).toContain('60,000,000');

    // 4. Verse cross-linking surfaces Prophecies, Gospel Harmony, Prayers, Measures & Dictionary
    const micahLinks = getStudyLinksForVerse('MIC.5.2', 'But thou, Bethlehem Ephratah...', study);
    expect(micahLinks.prophecies.some((p) => p.id === 'proph-bethlehem-birth')).toBe(true);

    const feedingLinks = getStudyLinksForVerse('MAT.14.17', 'We have here but five loaves, and two fishes.', study);
    expect(feedingLinks.harmony.some((h) => h.title.toLowerCase().includes('5,000'))).toBe(true);

    const arkLinks = getStudyLinksForVerse('GEN.6.15', 'The length of the ark shall be three hundred cubits.', study);
    expect(arkLinks.measures.some((m) => m.id === 'meas-cubit')).toBe(true);

    const prayerLinks = getStudyLinksForVerse('MAT.6.9', 'After this manner therefore pray ye: Our Father which art in heaven.', study);
    expect(prayerLinks.prayers.some((p) => p.title.toLowerCase().includes("lord's prayer"))).toBe(true);

    // 5. Person, Place, Search, and Local AI RAG linking
    const jesusLinks = getStudyLinksForPerson('jesus_905', 'Jesus Christ', study);
    expect(jesusLinks.prayers.length).toBeGreaterThanOrEqual(4);

    const jerusalemLinks = getStudyLinksForPlace('jerusalem_636', 'Jerusalem', study);
    expect(jerusalemLinks.harmony.length).toBeGreaterThanOrEqual(10);

    const hits = searchStudySections('denarius', study, 10);
    expect(hits.some((h) => h.tab === 'measures' && h.id === 'meas-denarius')).toBe(true);

    const rag = formatStudySectionsRagContext('MIC.5.2', 'Bethlehem Ephratah', 'Micah Bethlehem prophecy', study);
    expect(rag).toContain('Prophecy & Fulfillment');
    expect(rag).toContain('Bethlehem');
  });

  it('propagates creations, edits, and deletions cleanly via tombstone CRDT merge and strips local-only passphrase keys', async () => {
    interface MiniNote {
      id: string;
      title: string;
      updatedAt: string;
    }

    const t1 = '2026-12-01T10:00:00.000Z';
    const t2 = '2026-12-01T11:00:00.000Z';
    const t3 = '2026-12-01T12:00:00.000Z';

    // Case 1: Local deleted note-1 at t2; remote still has note-1 updated at t1 -> deletion MUST win (no resurrection!)
    // Case 2: Remote deleted note-2 at t2; local still has note-2 updated at t1 -> local copy MUST be deleted!
    // Case 3: Remote edited note-3 at t3 vs local at t1 -> remote newer edit wins!
    // Case 4: note-4 was deleted at t1, then re-created at t3 -> live note-4 wins & tombstone clears!
    const localNotes: MiniNote[] = [
      { id: 'note-2', title: 'Stale local note deleted remotely', updatedAt: t1 },
      { id: 'note-3', title: 'Old local draft', updatedAt: t1 },
      { id: 'note-4', title: 'Re-created note', updatedAt: t3 },
    ];
    const remoteNotes: MiniNote[] = [
      { id: 'note-1', title: 'Deleted locally on this device', updatedAt: t1 },
      { id: 'note-3', title: 'Newer remote edit', updatedAt: t3 },
      { id: 'note-5', title: 'Brand new remote note', updatedAt: t2 },
    ];
    const plan = computeTableSyncMerge(
      localNotes,
      remoteNotes,
      (n) => n.id,
      (n) => n.updatedAt,
      { 'note-1': t2, 'note-4': t1 },
      { 'note-2': t2 }
    );

    expect(plan.toPut.map((n) => n.id).sort()).toEqual(['note-3', 'note-5']);
    expect(plan.toPut.find((n) => n.id === 'note-3')?.title).toBe('Newer remote edit');
    expect(plan.toDeleteIds).toEqual(['note-2']);
    expect(plan.mergedTombstones['note-1']).toBe(t2);
    expect(plan.mergedTombstones['note-2']).toBe(t2);
    expect(plan.mergedTombstones['note-4']).toBeUndefined();

    // Local-only device vault keys MUST never be exported in backups or Drive payloads
    const filteredKv = filterExportableKv([
      { key: 'sermon_v2:123', value: '{}' },
      { key: '__local_sync_passphrase__', value: 'secret' },
      { key: '__local_sync_key__', value: 'secret' },
      { key: '__sync_tombstones__', value: '{}' },
    ]);
    expect(filteredKv.map((r) => r.key)).toEqual(['sermon_v2:123']);

    // E2EE AES-256-GCM round-trip preserves tombstones cleanly
    const samplePayload: UserBackupPayload = {
      schemaVersion: 2,
      exportedAt: t3,
      notes: [],
      highlights: [],
      bookmarks: [],
      customTopics: [],
      customConnections: [],
      customTimelineEvents: [],
      libraryDocuments: [],
      devotionalProgress: [],
      tombstones: { notes: { 'note-1': t2 }, bookmarks: { 'JHN.3.16': t2 } },
    };
    const env = await encryptPayload(samplePayload, 'MyStrongTestPassphrase!');
    const decrypted = await decryptPayload(env, 'MyStrongTestPassphrase!');
    expect(decrypted.tombstones?.notes?.['note-1']).toBe(t2);
    expect(decrypted.tombstones?.bookmarks?.['JHN.3.16']).toBe(t2);
  });

  it('validates all 66 Book Overviews (oldest-to-newest ancient manuscripts only) and complete Easton+Smith Bible Dictionary', () => {
    const overviews = bookOverviewsData as BookOverviewEntry[];
    const fullDict = fullDictionaryData as FullDictionaryEntry[];
    const people = peopleData as BiblicalPerson[];
    const peopleById = new Map(people.map((p) => [p.id, p]));

    // 1. All 66 canonical books present with strictly verified ancient manuscripts sorted oldest -> newest
    expect(overviews.length).toBe(66);
    for (const b of overviews) {
      if (b.authorPersonId) expect(peopleById.has(b.authorPersonId)).toBe(true);
      expect(b.manuscripts.length).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < b.manuscripts.length; i++) {
        // Strictly ancient manuscripts only (<= AD 1050)
        expect(b.manuscripts[i].sortYear).toBeLessThanOrEqual(1050);
        if (i > 0) {
          expect(b.manuscripts[i].sortYear).toBeGreaterThanOrEqual(b.manuscripts[i - 1].sortYear);
        }
      }
    }

    // Spot-check landmark ancient manuscript accuracy
    const numOv = getBookOverviewById('NUM', overviews)!;
    expect(numOv.manuscripts[0].name).toContain('Ketef Hinnom');
    const isaOv = getBookOverviewById('ISA', overviews)!;
    expect(isaOv.manuscripts[0].catalogId).toBe('1QIsaᵃ');
    const jhnOv = getBookOverviewById('JHN', overviews)!;
    expect(jhnOv.manuscripts[0].catalogId).toBe('𝔓52');
    const estOv = getBookOverviewById('EST', overviews)!;
    expect(estOv.manuscripts[0].catalogId).toBe('P967');

    // Search & RAG for Book Overviews
    expect(searchBookOverviews('1QIsa', overviews, 5)[0]?.id).toBe('ISA');
    const ragBook = formatBookOverviewRagContext('ISA', overviews);
    expect(ragBook).toContain('Great Isaiah Scroll');

    // 2. Complete Easton's + Smith's + Curated Bible Dictionary (~6,000+ entries)
    expect(fullDict.length).toBeGreaterThanOrEqual(5500);
    expect(fullDict.some((d) => d.sources.includes('Easton') && d.sources.includes('Smith'))).toBe(true);

    const abba = searchFullDictionary('abba', fullDict, { limit: 5 }).items[0];
    expect(abba.id).toBe('dict-abba');
    expect(abba.sources).toEqual(expect.arrayContaining(['Curated', 'Easton', 'Smith']));

    const bethlehem = searchFullDictionary('bethlehem', fullDict, { limit: 5 }).items[0];
    expect(bethlehem.term.toLowerCase()).toBe('bethlehem');
    expect(bethlehem.sources).toEqual(expect.arrayContaining(['Easton', 'Smith']));

    const sanhedrin = searchFullDictionary('sanhedrin', fullDict, { limit: 5 }).items[0];
    expect(sanhedrin.term.toLowerCase()).toBe('sanhedrin');
  });

  it('guarantees 1-to-1 consistency between isSynchronologyEntryActiveAtYear and getSynchronologySnapshotForYear', () => {
    const entries = synchronologyData as SynchronologyEntry[];

    // At 1620 BC Historical (tolerance=5): Joseph (1915-1805 BC) and Jacob's Blessing (1859-1858 BC) have ended,
    // while Israel's Sojourn (1805-1446 BC), Middle Kingdom Egypt, Old Babylon, and Hittite Empire ARE active.
    const snap1620 = getSynchronologySnapshotForYear(-1620, 'historical', entries, 5);
    const activeByPredicate1620 = entries.filter((e) =>
      isSynchronologyEntryActiveAtYear(e, -1620, 'historical', 5)
    );
    expect(new Set(snap1620.map((e) => e.id))).toEqual(new Set(activeByPredicate1620.map((e) => e.id)));
    expect(snap1620.some((e) => e.title.includes('Joseph in Egypt'))).toBe(false);
    expect(snap1620.some((e) => e.title.includes("Jacob's Blessing"))).toBe(false);
    expect(snap1620.some((e) => e.title.includes('Levi, Kohath, Amram'))).toBe(true);

    // At 1859 BC (or 1860 BC with 5-year slider step tolerance), BOTH Joseph and Jacob's Blessing ARE active!
    const snap1860 = getSynchronologySnapshotForYear(-1860, 'historical', entries, 5);
    const activeByPredicate1860 = entries.filter((e) =>
      isSynchronologyEntryActiveAtYear(e, -1860, 'historical', 5)
    );
    expect(new Set(snap1860.map((e) => e.id))).toEqual(new Set(activeByPredicate1860.map((e) => e.id)));
    expect(snap1860.some((e) => e.title.includes('Joseph in Egypt'))).toBe(true);
    expect(snap1860.some((e) => e.title.includes("Jacob's Blessing"))).toBe(true);
  });

  it('powers bidirectional TSK cross-refs, custom graph link refs, and zero-overlap Constellation/Mind Map/Hierarchy layouts', () => {
    const xrefs = crossRefsData as Record<string, string[]>;
    const revMap = buildReverseCrossRefMap(xrefs);

    // 1. Bidirectional TSK recovers incoming Scripture links on Deuteronomy 29:29 (8 outgoing -> 15 total including Prov 25:2 & Rev 10:4!)
    const biDeut = getBidirectionalTskRefs('DEU.29.29', xrefs, revMap);
    const biRefs = biDeut.map((x) => x.ref);
    expect(biDeut.length).toBeGreaterThanOrEqual(15);
    expect(biRefs).toContain('DAN.2.22');
    expect(biRefs).toContain('PRO.25.2');
    expect(biRefs).toContain('JOB.15.8');
    expect(biRefs).toContain('REV.10.4');
    expect(biDeut.find((x) => x.ref === 'PRO.25.2')?.direction).toBe('incoming');

    // 2. Typed custom link reference encoding & decoding stays 100% compatible with plain verse canonical IDs
    expect(encodeGraphRef('verse', 'DEU.29.29')).toBe('DEU.29.29');
    expect(decodeGraphRef('DEU.29.29')).toEqual({ kind: 'verse', targetId: 'DEU.29.29' });
    expect(encodeGraphRef('topic', 't-42')).toBe('topic:t-42');
    expect(decodeGraphRef('topic:t-42')).toEqual({ kind: 'topic', targetId: 't-42' });
    expect(encodeGraphRef('study', 'DEU', 'books')).toBe('study:books:DEU');
    expect(decodeGraphRef('study:books:DEU')).toEqual({ kind: 'study', studyTab: 'books', targetId: 'DEU' });

    // 3. Zero-overlap bounding-box invariant across 54 nodes + expanded sub-nodes in all 3 layouts!
    const kinds: GraphKind[] = ['verse', 'topic', 'lexicon', 'sermon', 'note', 'person', 'place', 'era', 'study'];
    const syntheticItems: GraphItem[] = [];
    for (let i = 0; i < 48; i++) {
      const k = i < 18 ? 'verse' : kinds[i % kinds.length];
      syntheticItems.push({
        id: `${k}:n-${i}`,
        kind: k,
        targetId: `n-${i}`,
        label: `Node ${i} (${k})`,
        sub: `Sub ${i}`,
        color: GRAPH_KIND_META[k].color,
        tier: i % 5 === 0 ? 'inferred' : 'direct',
        reasons: ['Test link'],
      });
    }
    // Add 6 expanded children attached to outer nodes
    for (let j = 0; j < 6; j++) {
      syntheticItems.push({
        id: `verse:exp-${j}`,
        kind: 'verse',
        targetId: `exp-${j}`,
        label: `Expanded Child ${j}`,
        sub: 'Expanded',
        color: GRAPH_KIND_META.verse.color,
        tier: 'expanded',
        parentId: 'topic:n-19',
        reasons: ['Expanded'],
      });
    }

    for (const layoutMode of ['Constellation', 'Mind Map', 'Hierarchy'] as const) {
      const res = computeGraphLayout(syntheticItems, layoutMode);
      expect(res.nodes.length).toBe(54);
      for (let aIdx = 0; aIdx < res.nodes.length; aIdx++) {
        const a = res.nodes[aIdx];
        for (let bIdx = aIdx + 1; bIdx < res.nodes.length; bIdx++) {
          const b = res.nodes[bIdx];
          const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1;
          const overlapY = Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    }
  });
});
