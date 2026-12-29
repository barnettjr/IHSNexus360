import type { BibleBook, BookTimelineContext } from '../types/models';

export const BOOKS: BibleBook[] = [
  { id: 'GEN', name: 'Genesis', testament: 'OT', category: 'Pentateuch', chapters: 50, aliases: ['gen', 'ge', 'gn', 'genesis'] },
  { id: 'EXO', name: 'Exodus', testament: 'OT', category: 'Pentateuch', chapters: 40, aliases: ['exo', 'ex', 'exod', 'exodus'] },
  { id: 'LEV', name: 'Leviticus', testament: 'OT', category: 'Pentateuch', chapters: 27, aliases: ['lev', 'le', 'lv', 'leviticus'] },
  { id: 'NUM', name: 'Numbers', testament: 'OT', category: 'Pentateuch', chapters: 36, aliases: ['num', 'nu', 'nm', 'nb', 'numbers'] },
  { id: 'DEU', name: 'Deuteronomy', testament: 'OT', category: 'Pentateuch', chapters: 34, aliases: ['deu', 'deut', 'dt', 'deuteronomy'] },
  { id: 'JOS', name: 'Joshua', testament: 'OT', category: 'History', chapters: 24, aliases: ['jos', 'josh', 'joshua'] },
  { id: 'JDG', name: 'Judges', testament: 'OT', category: 'History', chapters: 21, aliases: ['jdg', 'judg', 'jg', 'judges'] },
  { id: 'RUT', name: 'Ruth', testament: 'OT', category: 'History', chapters: 4, aliases: ['rut', 'ru', 'ruth'] },
  { id: '1SA', name: '1 Samuel', testament: 'OT', category: 'History', chapters: 31, aliases: ['1sa', '1sam', '1 sam', '1 samuel', 'i samuel'] },
  { id: '2SA', name: '2 Samuel', testament: 'OT', category: 'History', chapters: 24, aliases: ['2sa', '2sam', '2 sam', '2 samuel', 'ii samuel'] },
  { id: '1KI', name: '1 Kings', testament: 'OT', category: 'History', chapters: 22, aliases: ['1ki', '1kgs', '1 kgs', '1 kings', 'i kings'] },
  { id: '2KI', name: '2 Kings', testament: 'OT', category: 'History', chapters: 25, aliases: ['2ki', '2kgs', '2 kgs', '2 kings', 'ii kings'] },
  { id: '1CH', name: '1 Chronicles', testament: 'OT', category: 'History', chapters: 29, aliases: ['1ch', '1chr', '1 chr', '1 chronicles', 'i chronicles'] },
  { id: '2CH', name: '2 Chronicles', testament: 'OT', category: 'History', chapters: 36, aliases: ['2ch', '2chr', '2 chr', '2 chronicles', 'ii chronicles'] },
  { id: 'EZR', name: 'Ezra', testament: 'OT', category: 'History', chapters: 10, aliases: ['ezr', 'ezra'] },
  { id: 'NEH', name: 'Nehemiah', testament: 'OT', category: 'History', chapters: 13, aliases: ['neh', 'nehemiah'] },
  { id: 'EST', name: 'Esther', testament: 'OT', category: 'History', chapters: 10, aliases: ['est', 'esth', 'esther'] },
  { id: 'JOB', name: 'Job', testament: 'OT', category: 'Wisdom', chapters: 42, aliases: ['job', 'jb'] },
  { id: 'PSA', name: 'Psalms', testament: 'OT', category: 'Wisdom', chapters: 150, aliases: ['psa', 'ps', 'psalm', 'psalms', 'pss'] },
  { id: 'PRO', name: 'Proverbs', testament: 'OT', category: 'Wisdom', chapters: 31, aliases: ['pro', 'prov', 'pr', 'proverbs'] },
  { id: 'ECC', name: 'Ecclesiastes', testament: 'OT', category: 'Wisdom', chapters: 12, aliases: ['ecc', 'eccl', 'eccles', 'ecclesiastes'] },
  { id: 'SNG', name: 'Song of Solomon', testament: 'OT', category: 'Wisdom', chapters: 8, aliases: ['sng', 'song', 'sos', 'cant', 'song of solomon', 'song of songs'] },
  { id: 'ISA', name: 'Isaiah', testament: 'OT', category: 'Major Prophets', chapters: 66, aliases: ['isa', 'is', 'isaiah'] },
  { id: 'JER', name: 'Jeremiah', testament: 'OT', category: 'Major Prophets', chapters: 52, aliases: ['jer', 'je', 'jr', 'jeremiah'] },
  { id: 'LAM', name: 'Lamentations', testament: 'OT', category: 'Major Prophets', chapters: 5, aliases: ['lam', 'la', 'lamentations'] },
  { id: 'EZK', name: 'Ezekiel', testament: 'OT', category: 'Major Prophets', chapters: 48, aliases: ['ezk', 'ezek', 'eze', 'ezekiel'] },
  { id: 'DAN', name: 'Daniel', testament: 'OT', category: 'Major Prophets', chapters: 12, aliases: ['dan', 'da', 'dn', 'daniel'] },
  { id: 'HOS', name: 'Hosea', testament: 'OT', category: 'Minor Prophets', chapters: 14, aliases: ['hos', 'ho', 'hosea'] },
  { id: 'JOL', name: 'Joel', testament: 'OT', category: 'Minor Prophets', chapters: 3, aliases: ['jol', 'jl', 'joel'] },
  { id: 'AMO', name: 'Amos', testament: 'OT', category: 'Minor Prophets', chapters: 9, aliases: ['amo', 'am', 'amos'] },
  { id: 'OBA', name: 'Obadiah', testament: 'OT', category: 'Minor Prophets', chapters: 1, aliases: ['oba', 'ob', 'obad', 'obadiah'] },
  { id: 'JON', name: 'Jonah', testament: 'OT', category: 'Minor Prophets', chapters: 4, aliases: ['jon', 'jnh', 'jonah'] },
  { id: 'MIC', name: 'Micah', testament: 'OT', category: 'Minor Prophets', chapters: 7, aliases: ['mic', 'mc', 'micah'] },
  { id: 'NAM', name: 'Nahum', testament: 'OT', category: 'Minor Prophets', chapters: 3, aliases: ['nam', 'nah', 'na', 'nahum'] },
  { id: 'HAB', name: 'Habakkuk', testament: 'OT', category: 'Minor Prophets', chapters: 3, aliases: ['hab', 'hb', 'habakkuk'] },
  { id: 'ZEP', name: 'Zephaniah', testament: 'OT', category: 'Minor Prophets', chapters: 3, aliases: ['zep', 'zeph', 'zp', 'zephaniah'] },
  { id: 'HAG', name: 'Haggai', testament: 'OT', category: 'Minor Prophets', chapters: 2, aliases: ['hag', 'hg', 'haggai'] },
  { id: 'ZEC', name: 'Zechariah', testament: 'OT', category: 'Minor Prophets', chapters: 14, aliases: ['zec', 'zech', 'zc', 'zechariah'] },
  { id: 'MAL', name: 'Malachi', testament: 'OT', category: 'Minor Prophets', chapters: 4, aliases: ['mal', 'ml', 'malachi'] },
  { id: 'MAT', name: 'Matthew', testament: 'NT', category: 'Gospels', chapters: 28, aliases: ['mat', 'matt', 'mt', 'matthew'] },
  { id: 'MRK', name: 'Mark', testament: 'NT', category: 'Gospels', chapters: 16, aliases: ['mrk', 'mk', 'mar', 'mark'] },
  { id: 'LUK', name: 'Luke', testament: 'NT', category: 'Gospels', chapters: 24, aliases: ['luk', 'lk', 'lu', 'luke'] },
  { id: 'JHN', name: 'John', testament: 'NT', category: 'Gospels', chapters: 21, aliases: ['jhn', 'jn', 'joh', 'john'] },
  { id: 'ACT', name: 'Acts', testament: 'NT', category: 'History', chapters: 28, aliases: ['act', 'ac', 'acts'] },
  { id: 'ROM', name: 'Romans', testament: 'NT', category: 'Pauline Epistles', chapters: 16, aliases: ['rom', 'ro', 'rm', 'romans'] },
  { id: '1CO', name: '1 Corinthians', testament: 'NT', category: 'Pauline Epistles', chapters: 16, aliases: ['1co', '1cor', '1 cor', '1 corinthians', 'i corinthians'] },
  { id: '2CO', name: '2 Corinthians', testament: 'NT', category: 'Pauline Epistles', chapters: 13, aliases: ['2co', '2cor', '2 cor', '2 corinthians', 'ii corinthians'] },
  { id: 'GAL', name: 'Galatians', testament: 'NT', category: 'Pauline Epistles', chapters: 6, aliases: ['gal', 'ga', 'galatians'] },
  { id: 'EPH', name: 'Ephesians', testament: 'NT', category: 'Pauline Epistles', chapters: 6, aliases: ['eph', 'ephes', 'ephesians'] },
  { id: 'PHP', name: 'Philippians', testament: 'NT', category: 'Pauline Epistles', chapters: 4, aliases: ['php', 'phil', 'pp', 'philippians'] },
  { id: 'COL', name: 'Colossians', testament: 'NT', category: 'Pauline Epistles', chapters: 4, aliases: ['col', 'colossians'] },
  { id: '1TH', name: '1 Thessalonians', testament: 'NT', category: 'Pauline Epistles', chapters: 5, aliases: ['1th', '1thess', '1 thess', '1 thessalonians'] },
  { id: '2TH', name: '2 Thessalonians', testament: 'NT', category: 'Pauline Epistles', chapters: 3, aliases: ['2th', '2thess', '2 thess', '2 thessalonians'] },
  { id: '1TI', name: '1 Timothy', testament: 'NT', category: 'Pauline Epistles', chapters: 6, aliases: ['1ti', '1tim', '1 tim', '1 timothy'] },
  { id: '2TI', name: '2 Timothy', testament: 'NT', category: 'Pauline Epistles', chapters: 4, aliases: ['2ti', '2tim', '2 tim', '2 timothy'] },
  { id: 'TIT', name: 'Titus', testament: 'NT', category: 'Pauline Epistles', chapters: 3, aliases: ['tit', 'ti', 'titus'] },
  { id: 'PHM', name: 'Philemon', testament: 'NT', category: 'Pauline Epistles', chapters: 1, aliases: ['phm', 'phlm', 'philemon'] },
  { id: 'HEB', name: 'Hebrews', testament: 'NT', category: 'General Epistles', chapters: 13, aliases: ['heb', 'hebrews'] },
  { id: 'JAS', name: 'James', testament: 'NT', category: 'General Epistles', chapters: 5, aliases: ['jas', 'jam', 'jm', 'james'] },
  { id: '1PE', name: '1 Peter', testament: 'NT', category: 'General Epistles', chapters: 5, aliases: ['1pe', '1pet', '1 pet', '1 peter'] },
  { id: '2PE', name: '2 Peter', testament: 'NT', category: 'General Epistles', chapters: 3, aliases: ['2pe', '2pet', '2 pet', '2 peter'] },
  { id: '1JN', name: '1 John', testament: 'NT', category: 'General Epistles', chapters: 5, aliases: ['1jn', '1john', '1 john'] },
  { id: '2JN', name: '2 John', testament: 'NT', category: 'General Epistles', chapters: 1, aliases: ['2jn', '2john', '2 john'] },
  { id: '3JN', name: '3 John', testament: 'NT', category: 'General Epistles', chapters: 1, aliases: ['3jn', '3john', '3 john'] },
  { id: 'JUD', name: 'Jude', testament: 'NT', category: 'General Epistles', chapters: 1, aliases: ['jud', 'jude'] },
  { id: 'REV', name: 'Revelation', testament: 'NT', category: 'Apocalyptic', chapters: 22, aliases: ['rev', 're', 'revelation', 'revelations'] },
];

export const BOOK_BY_ID: Record<string, BibleBook> = Object.fromEntries(BOOKS.map((b) => [b.id, b]));
export const BOOK_ORDER: Record<string, number> = Object.fromEntries(BOOKS.map((b, i) => [b.id, i]));

const ALIAS_TO_BOOK: Record<string, BibleBook> = {};
for (const b of BOOKS) {
  ALIAS_TO_BOOK[b.id.toLowerCase()] = b;
  ALIAS_TO_BOOK[b.name.toLowerCase()] = b;
  for (const a of b.aliases) ALIAS_TO_BOOK[a.toLowerCase()] = b;
}

export function formatCanonicalRef(canonicalId: string): string {
  const parts = canonicalId.split('.');
  if (parts.length !== 3) return canonicalId;
  const book = BOOK_BY_ID[parts[0]];
  return `${book ? book.name : parts[0]} ${parts[1]}:${parts[2]}`;
}

export function parseCanonicalId(canonicalId: string): { bookId: string; chapter: number; verse: number } | null {
  const parts = canonicalId.split('.');
  if (parts.length !== 3) return null;
  const ch = Number(parts[1]);
  const vs = Number(parts[2]);
  if (!BOOK_BY_ID[parts[0]] || !Number.isInteger(ch) || !Number.isInteger(vs)) return null;
  return { bookId: parts[0], chapter: ch, verse: vs };
}

export function compareCanonicalIds(a: string, b: string): number {
  const pa = parseCanonicalId(a);
  const pb = parseCanonicalId(b);
  if (!pa || !pb) return a.localeCompare(b);
  const oa = BOOK_ORDER[pa.bookId] ?? 999;
  const ob = BOOK_ORDER[pb.bookId] ?? 999;
  if (oa !== ob) return oa - ob;
  if (pa.chapter !== pb.chapter) return pa.chapter - pb.chapter;
  return pa.verse - pb.verse;
}

const BOOK_PATTERN = BOOKS.flatMap((b) => [b.name, ...b.aliases])
  .sort((a, b) => b.length - a.length)
  .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

const REF_REGEX = new RegExp(`\\b(${BOOK_PATTERN})\\.?\\s+(\\d{1,3}):(\\d{1,3})(?:[-–](\\d{1,3}))?\\b`, 'gi');

export function extractScriptureReferences(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  REF_REGEX.lastIndex = 0;
  while ((match = REF_REGEX.exec(text)) !== null) {
    const rawBook = match[1].toLowerCase().replace(/\s+/g, ' ').trim();
    const book = ALIAS_TO_BOOK[rawBook];
    if (!book) continue;
    const ch = parseInt(match[2], 10);
    const vs = parseInt(match[3], 10);
    if (ch < 1 || ch > book.chapters || vs < 1 || vs > 176) continue;
    const cid = `${book.id}.${ch}.${vs}`;
    if (!seen.has(cid)) {
      seen.add(cid);
      found.push(cid);
    }
  }
  return found;
}

export function validateScriptureReferences(text: string): { valid: string[]; invalidRaw: string[] } {
  const valid: string[] = [];
  const invalidRaw: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  REF_REGEX.lastIndex = 0;
  while ((match = REF_REGEX.exec(text)) !== null) {
    const rawBook = match[1].toLowerCase().replace(/\s+/g, ' ').trim();
    const book = ALIAS_TO_BOOK[rawBook];
    const ch = parseInt(match[2], 10);
    const vs = parseInt(match[3], 10);
    if (!book || ch < 1 || ch > book.chapters || vs < 1 || vs > 176) {
      invalidRaw.push(match[0]);
      continue;
    }
    const cid = `${book.id}.${ch}.${vs}`;
    if (!seen.has(cid)) {
      seen.add(cid);
      valid.push(cid);
    }
  }
  return { valid, invalidRaw };
}

export const BOOK_CHRONOLOGY: Record<string, BookTimelineContext> = {
  GEN: { bookId: 'GEN', era: 'Creation & Patriarchs', category: 'Patriarchs', dateRange: 'Creation – c. 1805 BC', anchorYear: -2091, historicalSetting: 'Primeval history and the patriarchal era of Abraham, Isaac, Jacob, and Joseph in Mesopotamia, Canaan, and Egypt.' },
  EXO: { bookId: 'EXO', era: 'Exodus & Sinai', category: 'Exodus', dateRange: 'c. 1526 – 1445 BC', anchorYear: -1446, historicalSetting: "Israel's deliverance from Egypt through the Passover, crossing the Red Sea, and receiving the Law at Mount Sinai." },
  LEV: { bookId: 'LEV', era: 'Exodus & Sinai', category: 'Exodus', dateRange: 'c. 1445 BC', anchorYear: -1445, historicalSetting: 'Worship, sacrifices, priesthood, and holiness laws given at the Tabernacle at Mount Sinai.' },
  NUM: { bookId: 'NUM', era: 'Wilderness Wandering', category: 'Exodus', dateRange: 'c. 1445 – 1406 BC', anchorYear: -1425, historicalSetting: "Israel's 40-year wilderness journey from Sinai through Kadesh-Barnea to the plains of Moab." },
  DEU: { bookId: 'DEU', era: 'Wilderness Wandering', category: 'Exodus', dateRange: 'c. 1406 BC', anchorYear: -1406, historicalSetting: "Moses' final covenant renewal addresses on the plains of Moab before entering Canaan." },
  JOS: { bookId: 'JOS', era: 'Conquest of Canaan', category: 'Exodus', dateRange: 'c. 1406 – 1375 BC', anchorYear: -1406, historicalSetting: 'Israel crosses the Jordan under Joshua, conquers Jericho and Canaan, and divides the land.' },
  JDG: { bookId: 'JDG', era: 'Era of the Judges', category: 'Judges', dateRange: 'c. 1375 – 1050 BC', anchorYear: -1200, historicalSetting: 'Cycles of apostasy, oppression, crying out, and deliverance under Deborah, Gideon, and Samson.' },
  RUT: { bookId: 'RUT', era: 'Era of the Judges', category: 'Judges', dateRange: 'c. 1140 BC', anchorYear: -1140, historicalSetting: 'Covenant faithfulness in Bethlehem during the Judges; Ruth and Boaz become ancestors of David.' },
  '1SA': { bookId: '1SA', era: 'Transition to Monarchy', category: 'Kingdom', dateRange: 'c. 1100 – 1010 BC', anchorYear: -1050, historicalSetting: 'Ministry of Samuel, anointing and decline of King Saul, and the rise of David.' },
  '2SA': { bookId: '2SA', era: 'United Kingdom', category: 'Kingdom', dateRange: 'c. 1010 – 970 BC', anchorYear: -995, historicalSetting: "King David's 40-year reign from Hebron and Jerusalem, and the Davidic Covenant." },
  '1KI': { bookId: '1KI', era: 'United & Divided Kingdom', category: 'Kingdom', dateRange: 'c. 970 – 853 BC', anchorYear: -931, historicalSetting: "Solomon's Temple, the 931 BC division into Israel and Judah, and Elijah on Mount Carmel." },
  '2KI': { bookId: '2KI', era: 'Divided Kingdom to Exile', category: 'Prophecy', dateRange: 'c. 853 – 586 BC', anchorYear: -722, historicalSetting: 'Elisha, fall of Samaria (722 BC), Hezekiah & Josiah, and fall of Jerusalem (586 BC).' },
  '1CH': { bookId: '1CH', era: 'United Kingdom', category: 'Kingdom', dateRange: 'c. 1010 – 970 BC', anchorYear: -995, historicalSetting: "Priestly and royal history focusing on David's worship and preparations for the Temple." },
  '2CH': { bookId: '2CH', era: 'Temple Era to Cyrus', category: 'Kingdom', dateRange: 'c. 970 – 538 BC', anchorYear: -800, historicalSetting: "Solomon's Temple, Judah's revivals under Hezekiah and Josiah, exile, and Cyrus's decree." },
  EZR: { bookId: 'EZR', era: 'Exile & Return', category: 'Exile', dateRange: '538 – 458 BC', anchorYear: -516, historicalSetting: 'Return of exiles under Zerubbabel, Second Temple rebuilt (516 BC), and Ezra teaching the Law.' },
  NEH: { bookId: 'NEH', era: 'Exile & Return', category: 'Exile', dateRange: '445 – 432 BC', anchorYear: -445, historicalSetting: "Nehemiah rebuilds Jerusalem's walls in 52 days under Persian King Artaxerxes." },
  EST: { bookId: 'EST', era: 'Persian Diaspora', category: 'Exile', dateRange: 'c. 483 – 473 BC', anchorYear: -478, historicalSetting: "God's providence preserves the Jewish people in Susa under Xerxes I, instituting Purim." },
  JOB: { bookId: 'JOB', era: 'Patriarchal Setting', category: 'Patriarchs', dateRange: 'c. 2000 – 1800 BC', anchorYear: -1950, historicalSetting: 'Wisdom drama in the land of Uz exploring righteous suffering and God’s sovereign wisdom.' },
  PSA: { bookId: 'PSA', era: 'Israel’s Worship Hymnal', category: 'Kingdom', dateRange: 'c. 1440 – 450 BC', anchorYear: -1000, historicalSetting: 'Inspired hymnal of praise, lament, royal Messiahship, and covenant devotion.' },
  PRO: { bookId: 'PRO', era: 'United Kingdom (Solomon)', category: 'Kingdom', dateRange: 'c. 970 – 700 BC', anchorYear: -950, historicalSetting: 'Solomonic wisdom literature grounded in the fear of the LORD.' },
  ECC: { bookId: 'ECC', era: 'United Kingdom (Solomon)', category: 'Kingdom', dateRange: 'c. 935 BC', anchorYear: -935, historicalSetting: 'Reflections of the Preacher on meaning under the sun and fearing God.' },
  SNG: { bookId: 'SNG', era: 'United Kingdom (Solomon)', category: 'Kingdom', dateRange: 'c. 960 BC', anchorYear: -960, historicalSetting: 'Poetic celebration of covenant love composed in the era of Solomon.' },
  ISA: { bookId: 'ISA', era: 'Assyrian Crisis & Messianic Hope', category: 'Prophecy', dateRange: 'c. 740 – 680 BC', anchorYear: -740, historicalSetting: 'Prophetic ministry in Jerusalem across Uzziah, Jotham, Ahaz, and Hezekiah.' },
  JER: { bookId: 'JER', era: 'Final Days of Judah', category: 'Exile', dateRange: 'c. 627 – 580 BC', anchorYear: -605, historicalSetting: 'Warnings before Babylon’s siege and the promise of the New Covenant (Jer 31:31).' },
  LAM: { bookId: 'LAM', era: 'Fall of Jerusalem', category: 'Exile', dateRange: '586 BC', anchorYear: -586, historicalSetting: 'Five acrostic laments mourning Jerusalem and declaring God’s unfailing mercies.' },
  EZK: { bookId: 'EZK', era: 'Babylonian Exile', category: 'Exile', dateRange: '593 – 571 BC', anchorYear: -593, historicalSetting: 'Visions of God’s glory, a new heart, and the Valley of Dry Bones in Babylon.' },
  DAN: { bookId: 'DAN', era: 'Babylonian & Persian Exile', category: 'Exile', dateRange: '605 – 536 BC', anchorYear: -580, historicalSetting: 'Faithful witness in Babylon and Persia under Nebuchadnezzar, Darius, and Cyrus.' },
  HOS: { bookId: 'HOS', era: 'Divided Kingdom (Israel)', category: 'Prophecy', dateRange: 'c. 755 – 715 BC', anchorYear: -745, historicalSetting: 'Prophet illustrating God’s steadfast covenant love amid Israel’s unfaithfulness.' },
  JOL: { bookId: 'JOL', era: 'Day of the LORD', category: 'Prophecy', dateRange: 'c. 835 BC', anchorYear: -835, historicalSetting: 'Locust plague pointing to the Day of the LORD and the outpouring of the Spirit.' },
  AMO: { bookId: 'AMO', era: 'Divided Kingdom', category: 'Prophecy', dateRange: 'c. 760 BC', anchorYear: -760, historicalSetting: 'Shepherd from Tekoa confronting social injustice in prosperous Northern Israel.' },
  OBA: { bookId: 'OBA', era: 'Judgment on Edom', category: 'Exile', dateRange: 'c. 586 BC', anchorYear: -586, historicalSetting: 'Oracle pronouncing judgment on Edom’s pride and betrayal of Judah.' },
  JON: { bookId: 'JON', era: 'Assyrian Era', category: 'Prophecy', dateRange: 'c. 770 BC', anchorYear: -770, historicalSetting: 'Prophet sent to Nineveh demonstrating God’s compassion toward Gentile nations.' },
  MIC: { bookId: 'MIC', era: 'Assyrian Crisis', category: 'Prophecy', dateRange: 'c. 735 – 700 BC', anchorYear: -730, historicalSetting: 'Contemporary of Isaiah foretelling Messiah’s birth in Bethlehem Ephrathah.' },
  NAM: { bookId: 'NAM', era: 'Decline of Assyria', category: 'Prophecy', dateRange: 'c. 630 BC', anchorYear: -630, historicalSetting: 'Oracle announcing the impending fall of Nineveh (612 BC).' },
  HAB: { bookId: 'HAB', era: 'Rise of Babylon', category: 'Prophecy', dateRange: 'c. 608 BC', anchorYear: -608, historicalSetting: 'Dialogue over Babylon’s rise culminating in "the righteous shall live by faith."' },
  ZEP: { bookId: 'ZEP', era: 'Reign of King Josiah', category: 'Prophecy', dateRange: 'c. 625 BC', anchorYear: -625, historicalSetting: 'Warning of the Day of the LORD alongside King Josiah’s revival.' },
  HAG: { bookId: 'HAG', era: 'Post-Exilic Return', category: 'Exile', dateRange: '520 BC', anchorYear: -520, historicalSetting: 'Stirring returned exiles to resume rebuilding the Second Temple.' },
  ZEC: { bookId: 'ZEC', era: 'Post-Exilic Return', category: 'Exile', dateRange: '520 – 480 BC', anchorYear: -519, historicalSetting: 'Night visions and vivid Messianic prophecies of the coming King.' },
  MAL: { bookId: 'MAL', era: 'Close of OT Era', category: 'Exile', dateRange: 'c. 430 BC', anchorYear: -430, historicalSetting: 'Final OT prophet foretelling Elijah’s forerunner before the Messiah.' },
  MAT: { bookId: 'MAT', era: 'Life & Ministry of Jesus', category: 'Gospels', dateRange: 'c. 5 BC – AD 30', anchorYear: 28, historicalSetting: 'Presents Jesus as the promised Davidic King fulfilling Old Testament Scripture.' },
  MRK: { bookId: 'MRK', era: 'Life & Ministry of Jesus', category: 'Gospels', dateRange: 'c. AD 27 – 30', anchorYear: 29, historicalSetting: 'Portrays Jesus as the Suffering Servant who came to give His life as a ransom.' },
  LUK: { bookId: 'LUK', era: 'Life & Ministry of Jesus', category: 'Gospels', dateRange: 'c. 5 BC – AD 30', anchorYear: 29, historicalSetting: 'Researched historical account highlighting Christ’s compassion for all nations.' },
  JHN: { bookId: 'JHN', era: 'Life & Ministry of Jesus', category: 'Gospels', dateRange: 'c. AD 27 – 30', anchorYear: 30, historicalSetting: 'Theological Gospel of the eternal Logos, seven signs, and seven "I AM" declarations.' },
  ACT: { bookId: 'ACT', era: 'Early Church & Mission', category: 'Early Church', dateRange: 'c. AD 30 – 62', anchorYear: 47, historicalSetting: 'The Spirit empowers the Gospel from Jerusalem to Judea, Samaria, Greece, and Rome.' },
  ROM: { bookId: 'ROM', era: 'Paul’s Third Journey', category: 'Early Church', dateRange: 'c. AD 57 (Corinth)', anchorYear: 57, historicalSetting: 'Paul’s comprehensive exposition of justification by faith and life in the Spirit.' },
  '1CO': { bookId: '1CO', era: 'Paul’s Third Journey', category: 'Early Church', dateRange: 'c. AD 55 (Ephesus)', anchorYear: 55, historicalSetting: 'Addressing church unity, spiritual gifts, Christian love, and the resurrection.' },
  '2CO': { bookId: '2CO', era: 'Paul’s Third Journey', category: 'Early Church', dateRange: 'c. AD 55–56', anchorYear: 56, historicalSetting: 'Defense of apostolic ministry and God’s power perfected in weakness.' },
  GAL: { bookId: 'GAL', era: 'Early Apostolic Mission', category: 'Early Church', dateRange: 'c. AD 48–49', anchorYear: 49, historicalSetting: 'Defense of justification by grace through faith alone against legalism.' },
  EPH: { bookId: 'EPH', era: 'Paul’s Roman Imprisonment', category: 'Early Church', dateRange: 'c. AD 60–62', anchorYear: 61, historicalSetting: 'Riches of grace in Christ, Jew-Gentile unity in the Church, and the Armor of God.' },
  PHP: { bookId: 'PHP', era: 'Paul’s Roman Imprisonment', category: 'Early Church', dateRange: 'c. AD 61–62', anchorYear: 61, historicalSetting: 'Epistle of joy from Roman chains featuring the Christ-hymn (Phil 2).' },
  COL: { bookId: 'COL', era: 'Paul’s Roman Imprisonment', category: 'Early Church', dateRange: 'c. AD 60–62', anchorYear: 61, historicalSetting: 'Exalting the cosmic supremacy and full sufficiency of Christ.' },
  '1TH': { bookId: '1TH', era: 'Paul’s Second Journey', category: 'Early Church', dateRange: 'c. AD 50–51', anchorYear: 51, historicalSetting: 'Encouraging persecuted believers in Thessalonica with hope in Christ’s return.' },
  '2TH': { bookId: '2TH', era: 'Paul’s Second Journey', category: 'Early Church', dateRange: 'c. AD 51–52', anchorYear: 52, historicalSetting: 'Clarifying the Day of the Lord and urging steadfastness.' },
  '1TI': { bookId: '1TI', era: 'Pastoral Ministry', category: 'Early Church', dateRange: 'c. AD 62–64', anchorYear: 63, historicalSetting: 'Instruction to Timothy in Ephesus on sound doctrine and church leadership.' },
  '2TI': { bookId: '2TI', era: 'Paul’s Final Imprisonment', category: 'Early Church', dateRange: 'c. AD 66–67', anchorYear: 67, historicalSetting: 'Paul’s final testament before martyrdom: preach the God-breathed Word.' },
  TIT: { bookId: 'TIT', era: 'Pastoral Ministry', category: 'Early Church', dateRange: 'c. AD 63–65', anchorYear: 64, historicalSetting: 'Guiding Titus on Crete to appoint elders and adorn sound doctrine.' },
  PHM: { bookId: 'PHM', era: 'Paul’s Roman Imprisonment', category: 'Early Church', dateRange: 'c. AD 60–62', anchorYear: 61, historicalSetting: 'Personal appeal for gospel reconciliation between Philemon and Onesimus.' },
  HEB: { bookId: 'HEB', era: 'Pre-AD 70 Church', category: 'Early Church', dateRange: 'c. AD 64–68', anchorYear: 66, historicalSetting: 'Demonstrating Christ’s supremacy over angels, Moses, and Levitical sacrifices.' },
  JAS: { bookId: 'JAS', era: 'Early Jerusalem Church', category: 'Early Church', dateRange: 'c. AD 45–49', anchorYear: 46, historicalSetting: 'Practical New Testament wisdom on trials, speech, and active faith.' },
  '1PE': { bookId: '1PE', era: 'Neronian Persecution', category: 'Early Church', dateRange: 'c. AD 62–64', anchorYear: 63, historicalSetting: 'Strengthening scattered believers across Asia Minor with living hope.' },
  '2PE': { bookId: '2PE', era: 'Neronian Persecution', category: 'Early Church', dateRange: 'c. AD 65–67', anchorYear: 66, historicalSetting: 'Warning against false teachers and reminding of Christ’s certain return.' },
  '1JN': { bookId: '1JN', era: 'Late Apostolic Era', category: 'Early Church', dateRange: 'c. AD 85–90', anchorYear: 88, historicalSetting: 'Assurance of eternal life, walking in the light, and testing the spirits.' },
  '2JN': { bookId: '2JN', era: 'Late Apostolic Era', category: 'Early Church', dateRange: 'c. AD 85–90', anchorYear: 89, historicalSetting: 'Walking in truth and love while guarding against deceivers.' },
  '3JN': { bookId: '3JN', era: 'Late Apostolic Era', category: 'Early Church', dateRange: 'c. AD 85–90', anchorYear: 89, historicalSetting: 'Commending Gaius’s faithful hospitality to gospel workers.' },
  JUD: { bookId: 'JUD', era: 'Late Apostolic Era', category: 'Early Church', dateRange: 'c. AD 65–80', anchorYear: 68, historicalSetting: 'Urgent call to contend for the faith once for all delivered to the saints.' },
  REV: { bookId: 'REV', era: 'Domitian Persecution (Patmos)', category: 'Early Church', dateRange: 'c. AD 95', anchorYear: 95, historicalSetting: 'Apocalyptic unveiling of the risen Lamb triumphant and the New Jerusalem.' },
};
