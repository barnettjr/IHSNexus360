import type {
  BiblicalPerson,
  BiblicalPlace,
  BiblicalTopic,
  LexiconWord,
} from '../types/models';

/**
 * Unicode-aware text folding for search & relevance ranking:
 * strips Latin/Greek accents, combining diacritics, and Hebrew niqqud/cantillation marks.
 */
export function foldSearchText(raw: string): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u0591-\u05C7]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Transliteration folding that additionally strips Hebrew/Greek aleph, ayin, breathing,
 * apostrophe, and hyphen marks so e.g. "Abbâ" -> "abba", "ʼâb" -> "ab", "taʻar" -> "taar",
 * "agápē" -> "agape", "cháris" -> "charis".
 */
export function foldTransliteration(raw: string): string {
  if (!raw) return '';
  // Strong's Hebrew transliteration uses 'ç' for samekh (ס = 's'), e.g. chêçêd -> chesed
  const normalized = raw.replace(/ç/gi, 's');
  return foldSearchText(normalized).replace(/[\u02BB\u02BC\u02BE\u02BF'‘’`´ʻʼ-]/g, '');
}

/**
 * Normalizes a Strong's number query (e.g. "G0005" -> "g5", "H0430" -> "h430").
 */
export function normalizeStrongsQuery(raw: string): string | null {
  const m = raw.trim().match(/^([hg])0*(\d{1,5})$/i);
  if (!m) return null;
  return `${m[1].toLowerCase()}${Number(m[2])}`;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface CompiledSearchQuery {
  raw: string;
  folded: string;
  foldedTranslit: string;
  strongsNorm: string | null;
  tokens: string[];
  wordRx: RegExp | null;
  wordPrefixRx: RegExp | null;
  tokenWordRxs: RegExp[];
}

export function compileSearchQuery(query: string): CompiledSearchQuery {
  const raw = query.trim();
  const folded = foldSearchText(raw);
  const foldedTranslit = foldTransliteration(raw);
  const strongsNorm = normalizeStrongsQuery(raw);
  if (!folded) {
    return {
      raw,
      folded: '',
      foldedTranslit: '',
      strongsNorm: null,
      tokens: [],
      wordRx: null,
      wordPrefixRx: null,
      tokenWordRxs: [],
    };
  }
  const tokens = folded.split(/[\s,;:/()[\]"'’‘-]+/).filter((t) => t.length >= 2);
  const esc = escapeRegex(folded);
  const wordRx = new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:$|[^\\p{L}\\p{N}])`, 'u');
  const wordPrefixRx = new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}`, 'u');
  const tokenWordRxs = tokens.map(
    (t) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(t)}(?:$|[^\\p{L}\\p{N}])`, 'u')
  );
  return { raw, folded, foldedTranslit, strongsNorm, tokens, wordRx, wordPrefixRx, tokenWordRxs };
}

export interface FieldScoreWeights {
  exact?: number;
  startWord?: number;
  prefix?: number;
  word?: number;
  wordPrefix?: number;
  allTokens?: number;
  substring?: number;
}

const DEFAULT_WEIGHTS: Required<FieldScoreWeights> = {
  exact: 1000,
  startWord: 920,
  prefix: 800,
  word: 680,
  wordPrefix: 540,
  allTokens: 480,
  substring: 240,
};

/**
 * Scores a pre-folded text field against a compiled query.
 * Always prefers exact > starts-with-word > prefix > whole-word > word-prefix > all-tokens > substring.
 */
export function scoreFoldedField(
  foldedText: string,
  q: CompiledSearchQuery,
  weights?: FieldScoreWeights
): number {
  if (!foldedText || !q.folded) return 0;
  const w = weights ? { ...DEFAULT_WEIGHTS, ...weights } : DEFAULT_WEIGHTS;

  if (foldedText === q.folded) return w.exact;

  if (foldedText.includes(q.folded)) {
    if (foldedText.startsWith(q.folded)) {
      const nextChar = foldedText.charAt(q.folded.length);
      if (!nextChar || /[^\p{L}\p{N}]/u.test(nextChar)) return w.startWord;
      return w.prefix;
    }
    if (q.wordRx && q.wordRx.test(foldedText)) return w.word;
    if (q.wordPrefixRx && q.wordPrefixRx.test(foldedText)) return w.wordPrefix;
    return w.substring;
  }

  // Multi-word out-of-order match (e.g. "holy spirit" matching "Spirit, The Holy")
  if (q.tokens.length >= 2) {
    let allSub = true;
    for (const tok of q.tokens) {
      if (!foldedText.includes(tok)) {
        allSub = false;
        break;
      }
    }
    if (allSub) {
      const allWhole = q.tokenWordRxs.every((rx) => rx.test(foldedText));
      return allWhole ? w.allTokens : Math.round(w.substring * 0.85);
    }
  }

  return 0;
}

export function scoreTextField(
  text: string,
  q: CompiledSearchQuery,
  weights?: FieldScoreWeights
): number {
  if (!text || !q.folded) return 0;
  return scoreFoldedField(foldSearchText(text), q, weights);
}

export interface IndexedLexiconWord {
  word: LexiconWord;
  strongsLow: string;
  strongsNorm: string;
  origFolded: string;
  translitFolded: string;
  pronFolded: string;
  shortFolded: string;
  shortGlosses: string[];
  fullFolded: string;
  fullHeadFolded: string;
}

export function buildLexiconSearchIndex(words: LexiconWord[]): IndexedLexiconWord[] {
  return words.map((word) => {
    const strongsLow = word.strongsNumber.toLowerCase();
    const strongsNorm = normalizeStrongsQuery(word.strongsNumber) || strongsLow;
    const origFolded = foldSearchText(word.originalScript);
    const translitFolded = foldTransliteration(word.transliteration);
    const pronFolded = foldTransliteration(word.pronunciation || '');
    const shortFolded = foldSearchText(word.shortDefinition);
    // Split shortDefinition glosses cleanly (e.g. "God, Lord, master, Sir" or "grace(- ious)")
    const shortGlosses = shortFolded
      .split(/[,;]+/)
      .map((part) =>
        part
          .replace(/\([^)]*\)/g, '')
          .replace(/\[[^\]]*\]/g, '')
          .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '')
          .trim()
      )
      .filter(Boolean);
    const fullFolded = foldSearchText(word.fullDefinition || '');
    const kjvIdx = fullFolded.indexOf('| kjv usage');
    const fullHeadFolded = (kjvIdx >= 0 ? fullFolded.slice(0, kjvIdx) : fullFolded).trim();
    return {
      word,
      strongsLow,
      strongsNorm,
      origFolded,
      translitFolded,
      pronFolded,
      shortFolded,
      shortGlosses,
      fullFolded,
      fullHeadFolded,
    };
  });
}

/**
 * High-precision Strong's Lexicon relevance scorer.
 * Ensures searching "abba" puts G5 (Ἀββᾶ · Abbâ · Abba) at #1 far above
 * incidental substrings like Rabbâh, shabbâth, Barabbâs, or scabbard.
 */
export function scoreIndexedLexiconWord(
  idx: IndexedLexiconWord,
  q: CompiledSearchQuery,
  occCount = 0
): number {
  if (!q.folded) return 0;

  let best = 0;

  // 1. Strong's number matching (handles G5 == G0005, H430 == H0430)
  if (q.strongsNorm && idx.strongsNorm === q.strongsNorm) {
    best = Math.max(best, 1300);
  } else if (idx.strongsLow === q.folded) {
    best = Math.max(best, 1300);
  } else if (idx.strongsLow.startsWith(q.folded)) {
    best = Math.max(best, 660);
  } else if (idx.strongsLow.includes(q.folded)) {
    best = Math.max(best, 340);
  }

  // 2. Original Hebrew/Greek script & transliteration matching (diacritic- & aleph/ayin-insensitive)
  let translitMatchedExactOrPrefix = false;
  if (q.foldedTranslit) {
    if (idx.translitFolded === q.foldedTranslit || idx.origFolded === q.folded) {
      best = Math.max(best, 1150);
      translitMatchedExactOrPrefix = true;
    } else if (idx.pronFolded && idx.pronFolded === q.foldedTranslit) {
      best = Math.max(best, 1020);
      translitMatchedExactOrPrefix = true;
    } else if (
      idx.translitFolded.startsWith(q.foldedTranslit) ||
      idx.origFolded.startsWith(q.folded)
    ) {
      best = Math.max(best, 860);
      translitMatchedExactOrPrefix = true;
    } else if (
      idx.translitFolded.includes(q.foldedTranslit) ||
      idx.origFolded.includes(q.folded)
    ) {
      best = Math.max(best, 300);
    }
  }

  // 3. Primary English gloss / shortDefinition matching
  let glossMatched = false;
  if (idx.shortFolded) {
    const cleanEntireShort = idx.shortFolded.replace(/[.]+$/, '').trim();
    if (cleanEntireShort === q.folded) {
      best = Math.max(best, 1072);
      glossMatched = true;
    } else if (idx.shortGlosses.includes(q.folded)) {
      best = Math.max(best, 1060);
      glossMatched = true;
    } else {
      const sScore = scoreFoldedField(idx.shortFolded, q, {
        exact: 1072,
        startWord: 880,
        prefix: 820,
        word: 780,
        wordPrefix: 600,
        allTokens: 520,
        substring: 180,
      });
      if (sScore > 0) {
        best = Math.max(best, sScore);
        if (sScore >= 600) glossMatched = true;
      }
    }
  }

  // 4. Full lexical definition (headword gloss weighted higher than body/incidental mention)
  if (best < 920 && idx.fullHeadFolded) {
    const headScore = scoreFoldedField(idx.fullHeadFolded, q, {
      exact: 980,
      startWord: 900,
      prefix: 760,
      word: 640,
      wordPrefix: 460,
      allTokens: 420,
      substring: 120,
    });
    if (headScore > best) best = headScore;
  } else if (best === 0 && idx.fullFolded) {
    const fullScore = scoreFoldedField(idx.fullFolded, q, {
      exact: 700,
      startWord: 520,
      prefix: 440,
      word: 260,
      wordPrefix: 200,
      allTokens: 210,
      substring: 90,
    });
    if (fullScore > best) best = fullScore;
  }

  if (best === 0) return 0;

  // Bonus when both transliteration AND English gloss match (e.g. G5 Abbâ / Abba)
  if (translitMatchedExactOrPrefix && glossMatched) best += 30;

  // Biblical prominence tie-breaker (max +55 so high-frequency foundational words like
  // χάρις/ἀγάπη/κύριος outrank 1-occurrence hapax legomena within the same exact-gloss tier,
  // while never overriding a higher match tier like exact transliteration vs substring).
  if (occCount > 0) {
    best += Math.min(55, Math.log10(occCount + 1) * 19);
  }

  return best;
}

export function scoreTopic(topic: BiblicalTopic, q: CompiledSearchQuery): number {
  if (!q.folded) return 0;
  const qNum = q.folded.startsWith('#') ? q.folded.slice(1) : q.folded;
  const numStr = String(topic.chainNumber);
  if (numStr === qNum || `#${numStr}` === q.folded) return 1100;

  let best = scoreTextField(topic.name, q, {
    exact: 1100,
    startWord: 960,
    prefix: 820,
    word: 700,
    wordPrefix: 560,
    allTokens: 540,
    substring: 340,
  });

  if (best < 320 && `#${numStr}`.includes(q.folded)) {
    best = Math.max(best, 310);
  }
  if (best < 240) {
    const catScore = scoreTextField(topic.category, q, {
      exact: 260,
      startWord: 230,
      prefix: 200,
      word: 180,
      wordPrefix: 150,
      allTokens: 140,
      substring: 110,
    });
    if (catScore > best) best = catScore;
  }
  if (best < 140 && topic.description) {
    const descScore = scoreTextField(topic.description, q, {
      exact: 180,
      startWord: 150,
      prefix: 130,
      word: 120,
      wordPrefix: 90,
      allTokens: 100,
      substring: 50,
    });
    if (descScore > best) best = descScore;
  }

  return best;
}

export function scorePerson(person: BiblicalPerson, q: CompiledSearchQuery): number {
  if (!q.folded) return 0;
  const baseName = person.name.split('(')[0].trim();
  let best = scoreTextField(person.name, q, {
    exact: 1080,
    startWord: 1000,
    prefix: 840,
    word: 700,
    wordPrefix: 560,
    allTokens: 520,
    substring: 340,
  });
  if (baseName !== person.name) {
    const baseScore = scoreTextField(baseName, q, {
      exact: 1000,
      startWord: 940,
      prefix: 820,
      word: 690,
      wordPrefix: 550,
      allTokens: 510,
      substring: 330,
    });
    if (baseScore > best) best = baseScore;
  }
  for (const alt of person.alt || []) {
    const altScore = scoreTextField(alt, q, {
      exact: 1000,
      startWord: 880,
      prefix: 760,
      word: 640,
      wordPrefix: 500,
      allTokens: 460,
      substring: 290,
    });
    if (altScore > best) best = altScore;
  }
  if (best < 240 && person.bio) {
    const bioScore = scoreTextField(person.bio, q, {
      exact: 260,
      startWord: 230,
      prefix: 210,
      word: 200,
      wordPrefix: 150,
      allTokens: 160,
      substring: 85,
    });
    if (bioScore > best) best = bioScore;
  }
  if (best === 0) return 0;
  const vc = person.vc ?? person.verses?.length ?? 0;
  return best + Math.min(60, Math.log10(vc + 1) * 20);
}

export function scorePlace(place: BiblicalPlace, q: CompiledSearchQuery): number {
  if (!q.folded) return 0;
  const baseName = place.name.split('(')[0].trim();
  let best = scoreTextField(place.name, q, {
    exact: 1080,
    startWord: 980,
    prefix: 840,
    word: 700,
    wordPrefix: 560,
    allTokens: 520,
    substring: 340,
  });
  if (baseName !== place.name) {
    const baseScore = scoreTextField(baseName, q, {
      exact: 1050,
      startWord: 940,
      prefix: 820,
      word: 690,
      wordPrefix: 550,
      allTokens: 510,
      substring: 330,
    });
    if (baseScore > best) best = baseScore;
  }
  if (best < 240 && place.type) {
    const typeScore = scoreTextField(place.type, q, {
      exact: 260,
      startWord: 230,
      prefix: 200,
      word: 190,
      wordPrefix: 150,
      allTokens: 140,
      substring: 100,
    });
    if (typeScore > best) best = typeScore;
  }
  if (best < 240 && place.desc) {
    const descScore = scoreTextField(place.desc, q, {
      exact: 250,
      startWord: 220,
      prefix: 200,
      word: 190,
      wordPrefix: 140,
      allTokens: 150,
      substring: 80,
    });
    if (descScore > best) best = descScore;
  }
  if (best === 0) return 0;
  const vc = place.vc ?? place.verses?.length ?? 0;
  return best + Math.min(35, Math.log10(vc + 1) * 14);
}

/**
 * Matches the most relevant Thompson Chain topics for a Personal Note or Research Library document
 * using whole-word boundaries (preventing false positives like "#95 Ader" inside "leader" or
 * "#97 Adin" inside "reading") and ranking by title match, body mentions, and shared Scripture verses.
 */
export function matchRelevantTopicsForDocument(
  title: string,
  content: string,
  linkedRefs: string[],
  topics: BiblicalTopic[],
  limit = 10
): string[] {
  const foldedTitle = foldSearchText(title);
  const foldedBody = foldSearchText(content);
  const refSet = new Set(linkedRefs);
  const scored: Array<{ score: number; sharedVerses: number; id: string }> = [];

  for (const tp of topics) {
    const nameFolded = foldSearchText(tp.name);
    if (nameFolded.length < 3) continue;

    let score = 0;
    let sharedVerses = 0;

    // 1. Canonical Scripture overlap (strongest objective link!)
    if (refSet.size > 0 && tp.keyVerses.length > 0) {
      for (const v of tp.keyVerses) {
        if (refSet.has(v)) sharedVerses++;
      }
      if (sharedVerses > 0) {
        score += sharedVerses * 28;
      }
    }

    // 2. Whole-word title & body match (strictly requires non-letter boundaries!)
    const inTitleSub = foldedTitle.includes(nameFolded);
    const inBodySub = nameFolded.length >= 4 && foldedBody.includes(nameFolded);
    if (inTitleSub || inBodySub) {
      const rx = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(nameFolded)}(?:$|[^\\p{L}\\p{N}])`, 'u');
      if (inTitleSub && rx.test(foldedTitle)) {
        score += 140;
      }
      if (inBodySub && rx.test(foldedBody)) {
        // Longer/multi-word topic names are more specific than short 4-char words
        score += nameFolded.includes(' ') ? 70 : nameFolded.length >= 6 ? 48 : 34;
      }
    }

    // Require either a whole-word name match or at least 2 shared verses (or 1 shared verse on small notes)
    const minThreshold = refSet.size >= 15 ? 48 : 28;
    if (score >= minThreshold) {
      scored.push({ score, sharedVerses, id: tp.id });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.sharedVerses - a.sharedVerses);
  return scored.slice(0, limit).map((x) => x.id);
}

