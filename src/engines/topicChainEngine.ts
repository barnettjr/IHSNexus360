import { compareCanonicalIds, extractScriptureReferences, formatCanonicalRef } from '../data/books';
import { loadBibleTranslation, loadSermons } from './dataLoader';
import { userDb } from '../db/storage';
import type { BiblicalTopic, SermonItem } from '../types/models';

/**
 * Normalize topic titles & sermon tags for reliable case-insensitive matching
 * (e.g. "End times" <-> "#End Times" <-> "End-Times").
 */
export function normalizeTopicKey(raw: string): string {
  return raw
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingTopic(tag: string, topics: BiblicalTopic[]): BiblicalTopic | undefined {
  const norm = normalizeTopicKey(tag);
  if (!norm) return undefined;

  // 1. Exact normalized match
  const exact = topics.find((t) => normalizeTopicKey(t.name) === norm);
  if (exact) return exact;

  // 2. Singular/plural variant match (e.g. "End Time" <-> "End Times")
  const singular = norm.endsWith('s') && norm.length > 4 ? norm.slice(0, -1) : `${norm}s`;
  const pluralMatch = topics.find((t) => normalizeTopicKey(t.name) === singular);
  if (pluralMatch) return pluralMatch;

  return undefined;
}

interface ConceptSeed {
  triggers: string[];
  expandedTerms: string[];
  anchorVerses: string[];
}

// Local deterministic biblical concept thesaurus (Zero Cloud AI!)
const CONCEPT_SEEDS: ConceptSeed[] = [
  {
    triggers: ['end times', 'end time', 'eschatology', 'last days', 'latter days', 'second coming', 'tribulation', 'antichrist', 'rapture', 'millennium', 'mark of the beast', 'apocalypse', 'end of the world'],
    expandedTerms: ['last days', 'latter days', 'end of the world', 'second coming', 'antichrist', 'tribulation', 'day of the lord', 'millennium', 'prophecy', 'judgment', 'resurrection', 'coming', 'revelation', 'beast', 'signs'],
    anchorVerses: [
      'DAN.12.1', 'DAN.12.2', 'JOL.2.28', 'JOL.2.31', 'ZEC.14.4',
      'MAT.24.3', 'MAT.24.6', 'MAT.24.14', 'MAT.24.30', 'MAT.24.36',
      'LUK.21.25', 'LUK.21.27', '1TH.4.16', '1TH.4.17', '1TH.5.2',
      '2TH.2.3', '2TI.3.1', '2PE.3.10', '1JN.2.18',
      'REV.1.7', 'REV.6.1', 'REV.13.11', 'REV.13.16', 'REV.19.11', 'REV.20.4', 'REV.21.1', 'REV.22.12',
    ],
  },
  {
    triggers: ['spiritual discernment', 'discernment', 'testing spirits', 'false prophets', 'false teachers', 'deception'],
    expandedTerms: ['discern', 'discernment', 'wisdom', 'false prophets', 'test the spirits', 'deceive', 'understanding', 'watchfulness', 'truth'],
    anchorVerses: [
      '1KI.3.9', 'PRO.2.3', 'PRO.3.21', 'PRO.14.15', 'MAT.7.15',
      'ACT.17.11', 'ROM.12.2', '1CO.2.14', '1CO.12.10', 'PHP.1.9',
      '1TH.5.21', 'HEB.5.14', '1JN.4.1',
    ],
  },
  {
    triggers: ['biblical prophecy', 'prophecy', 'prophecies', 'prophets', 'prophetic', 'messianic'],
    expandedTerms: ['prophecy', 'prophet', 'prophesy', 'fulfill', 'vision', 'foretell', 'messiah', 'revelation'],
    anchorVerses: [
      'DEU.18.18', 'ISA.7.14', 'ISA.9.6', 'ISA.53.5', 'JER.29.11',
      'DAN.9.25', 'MIC.5.2', 'JOL.2.28', 'MAT.1.22', 'LUK.24.27',
      '1CO.14.1', '1TH.5.20', '2PE.1.20', '2PE.1.21', 'REV.19.10',
    ],
  },
  {
    triggers: ['spiritual warfare', 'armor of god', 'armour of god', 'satan', 'demons', 'devil', 'enemy'],
    expandedTerms: ['warfare', 'armor', 'armour', 'satan', 'devil', 'principalities', 'resist', 'victory', 'shield', 'sword of the spirit'],
    anchorVerses: [
      'DEU.20.4', '2CH.20.15', 'PSA.18.39', 'ISA.54.17', 'MAT.4.10',
      'LUK.10.19', 'ROM.8.37', '2CO.10.3', '2CO.10.4', 'EPH.6.11',
      'EPH.6.12', 'EPH.6.13', 'JAS.4.7', '1PE.5.8', 'REV.12.11',
    ],
  },
  {
    triggers: ['revival', 'awakening', 'renewal', 'repentance'],
    expandedTerms: ['revive', 'revival', 'renew', 'repent', 'restore', 'outpouring', 'holy spirit', 'humble'],
    anchorVerses: [
      '2CH.7.14', 'PSA.51.10', 'PSA.80.19', 'PSA.85.6', 'ISA.57.15',
      'HOS.6.2', 'HAB.3.2', 'ACT.2.17', 'ACT.3.19', 'ROM.12.2', 'EPH.5.14',
    ],
  },
  {
    triggers: ['holy spirit', 'spirit of god', 'pentecost', 'spiritual gifts', 'fruit of the spirit'],
    expandedTerms: ['holy spirit', 'spirit', 'comforter', 'counselor', 'anointing', 'pentecost', 'gifts', 'fruit'],
    anchorVerses: [
      'GEN.1.2', 'JOL.2.28', 'EZK.36.27', 'MAT.3.16', 'JHN.14.16',
      'JHN.14.26', 'JHN.16.13', 'ACT.1.8', 'ACT.2.4', 'ROM.8.11',
      'ROM.8.26', '1CO.12.4', 'GAL.5.22', 'EPH.1.13',
    ],
  },
  {
    triggers: ['perseverance', 'endurance', 'steadfastness', 'suffering', 'trials', 'patience'],
    expandedTerms: ['endure', 'endurance', 'persevere', 'steadfast', 'patience', 'trial', 'tribulation', 'run the race'],
    anchorVerses: [
      'ISA.40.31', 'MAT.24.13', 'ROM.5.3', 'ROM.5.4', 'ROM.8.18',
      '1CO.15.58', '2CO.4.16', 'GAL.6.9', 'HEB.10.36', 'HEB.12.1',
      'JAS.1.2', 'JAS.1.12', '1PE.5.10', 'REV.2.10',
    ],
  },
  {
    triggers: ['discipleship', 'evangelism', 'great commission', 'missions', 'witness', 'following jesus'],
    expandedTerms: ['disciple', 'gospel', 'preach', 'witness', 'commission', 'follow', 'send', 'nations'],
    anchorVerses: [
      'ISA.6.8', 'MAT.4.19', 'MAT.16.24', 'MAT.28.19', 'MAT.28.20',
      'MRK.16.15', 'LUK.9.23', 'JHN.13.35', 'ACT.1.8', 'ROM.10.14', '2TI.2.2',
    ],
  },
  {
    triggers: ['marriage', 'husband', 'wife', 'family', 'parenting', 'children'],
    expandedTerms: ['marriage', 'husband', 'wife', 'one flesh', 'family', 'children', 'parents', 'household'],
    anchorVerses: [
      'GEN.2.24', 'DEU.6.6', 'JOS.24.15', 'PRO.18.22', 'PRO.22.6',
      'PRO.31.10', 'ECC.4.9', 'MAT.19.6', '1CO.13.4', 'EPH.5.22',
      'EPH.5.25', 'EPH.6.1', 'COL.3.18', '1PE.3.7',
    ],
  },
  {
    triggers: ['anxiety', 'worry', 'fear', 'peace', 'comfort', 'grief', 'depression'],
    expandedTerms: ['anxious', 'anxiety', 'fear', 'afraid', 'worry', 'peace', 'comfort', 'rest', 'troubled', 'cast your care'],
    anchorVerses: [
      'PSA.23.4', 'PSA.34.4', 'PSA.46.1', 'PSA.55.22', 'PSA.94.19',
      'PRO.12.25', 'ISA.41.10', 'MAT.6.25', 'MAT.11.28', 'JHN.14.27',
      'PHP.4.6', 'PHP.4.7', '2TI.1.7', '1PE.5.7',
    ],
  },
  {
    triggers: ['healing', 'sickness', 'health', 'miracles', 'deliverance'],
    expandedTerms: ['heal', 'healing', 'health', 'restore', 'miracle', 'deliver', 'stripes', 'physician'],
    anchorVerses: [
      'EXO.15.26', 'PSA.30.2', 'PSA.103.3', 'PSA.147.3', 'ISA.53.5',
      'JER.17.14', 'JER.30.17', 'MAT.4.23', 'MAT.8.17', 'JAS.5.14', 'JAS.5.15', '1PE.2.24',
    ],
  },
  {
    triggers: ['grace', 'mercy', 'salvation', 'redemption', 'forgiveness', 'justification', 'gospel'],
    expandedTerms: ['grace', 'mercy', 'salvation', 'save', 'redeem', 'forgive', 'justify', 'righteousness', 'blood', 'cross'],
    anchorVerses: [
      'PSA.103.8', 'ISA.1.18', 'ISA.53.5', 'JHN.1.17', 'JHN.3.16',
      'ROM.3.23', 'ROM.3.24', 'ROM.5.8', 'ROM.6.23', 'ROM.8.1',
      '2CO.12.9', 'EPH.2.8', 'EPH.2.9', 'TIT.2.11', 'HEB.4.16', '1JN.1.9',
    ],
  },
  {
    triggers: ['worship', 'praise', 'thanksgiving', 'gratitude'],
    expandedTerms: ['worship', 'praise', 'thanksgiving', 'thankful', 'sing', 'glorify', 'exalt', 'adore'],
    anchorVerses: [
      'PSA.95.6', 'PSA.100.4', 'PSA.150.6', 'JHN.4.23', 'JHN.4.24',
      'ROM.12.1', 'COL.3.16', '1TH.5.18', 'HEB.12.28', 'HEB.13.15', 'REV.4.11',
    ],
  },
  {
    triggers: ['heaven', 'eternal life', 'new jerusalem', 'eternity', 'paradise'],
    expandedTerms: ['heaven', 'eternal', 'eternity', 'new jerusalem', 'new heaven', 'paradise', 'mansions', 'kingdom'],
    anchorVerses: [
      'PSA.16.11', 'ISA.65.17', 'MAT.6.20', 'JHN.3.16', 'JHN.14.2',
      '1CO.2.9', '2CO.5.1', 'PHP.3.20', '1PE.1.4', 'REV.21.1', 'REV.21.4', 'REV.22.5',
    ],
  },
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'about', 'over',
  'under', 'biblical', 'study', 'topic', 'chain', 'personal', 'thompson', 'god', 'lord', 'christ', 'jesus',
]);

export interface TopicChainBuildResult {
  keyVerses: string[];
  relatedTopics: string[];
  linkedSermonCount: number;
  linkedNoteCount: number;
  generatedDescription: string;
}

/**
 * 100% Local deterministic Thompson Chain Builder.
 * Automatically discovers and connects:
 *   1) Canonical Scriptures (from concept thesaurus, matching Thompson topics, matching sermons, Bible full-text, and personal notes)
 *   2) Related Thompson Chain Topics (across all 5,333+ topics)
 *   3) Matching Sermons (case-insensitive topic tag & summary match)
 *   4) Bidirectional Personal Notes links in IndexedDB
 */
export async function buildLocalTopicConnections(
  topicId: string,
  topicName: string,
  description: string,
  allTopics: BiblicalTopic[],
  primaryTranslation: string,
  seedVerses: string[] = []
): Promise<TopicChainBuildResult> {
  const normName = normalizeTopicKey(topicName);
  const rawTokens = normName.split(' ').filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const descTokens = normalizeTopicKey(description)
    .split(' ')
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));

  // Find any matching concept seeds
  const matchedSeeds = CONCEPT_SEEDS.filter((seed) =>
    seed.triggers.some((tr) => normName === tr || normName.includes(tr) || tr.includes(normName))
  );

  const searchTerms = Array.from(
    new Set([
      normName,
      ...rawTokens,
      ...descTokens.slice(0, 4),
      ...matchedSeeds.flatMap((s) => s.expandedTerms),
    ])
  ).filter((t) => t.length >= 3);

  const verseScores = new Map<string, number>();
  const addVerse = (cid: string, weight: number) => {
    verseScores.set(cid, (verseScores.get(cid) || 0) + weight);
  };

  // 1. Seed verses (e.g., from a sermon where the user clicked "+ #End Times", or explicit refs in description)
  for (const v of seedVerses) addVerse(v, 100);
  for (const v of extractScriptureReferences(`${topicName}\n${description}`)) addVerse(v, 100);
  for (const seed of matchedSeeds) {
    for (const v of seed.anchorVerses) addVerse(v, 80);
  }

  // 2. Load Bible, Sermons, and Notes in parallel
  const [bible, sermons, notes] = await Promise.all([
    loadBibleTranslation(primaryTranslation).catch(() => ({} as Record<string, string[][]>)),
    loadSermons().catch(() => [] as SermonItem[]),
    userDb.notes.toArray().catch(() => []),
  ]);

  // 3. Match related sermons across all 70,418 sermons (fast lower-case pass) & harvest their verses!
  const matchedSermons: SermonItem[] = [];
  for (const s of sermons) {
    let exactTag = false;
    let partialTag = false;
    for (const t of s.topics) {
      const tl = t.toLowerCase();
      if (tl === normName) { exactTag = true; break; }
      if (tl.includes(normName) || (normName.length >= 5 && normName.includes(tl))) partialTag = true;
    }
    const tLow = !exactTag && !partialTag ? s.title.toLowerCase() : '';
    const titleHit =
      Boolean(tLow) &&
      (tLow.includes(normName) || (rawTokens.length >= 2 && rawTokens.every((tk) => tLow.includes(tk))));

    if (exactTag || partialTag || titleHit) {
      matchedSermons.push(s);
      if (matchedSermons.length <= 60) {
        for (const r of s.refs) {
          addVerse(r, exactTag ? 75 : 45);
        }
      }
    }
  }

  // 4. Find related Thompson Chain Topics across all 5,333+ topics
  const scoredTopics: Array<{ topic: BiblicalTopic; score: number }> = [];
  for (const t of allTopics) {
    if (t.id === topicId) continue;
    const tn = normalizeTopicKey(t.name);
    const td = normalizeTopicKey(t.description || '');
    let score = 0;

    if (tn === normName) score += 120;
    else if (tn.includes(normName) || (tn.length >= 4 && normName.includes(tn))) score += 85;

    for (const tk of rawTokens) {
      if (new RegExp(`\\b${tk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(tn)) score += 45;
      else if (tn.includes(tk)) score += 20;
      else if (td.includes(tk)) score += 10;
    }

    for (const exp of matchedSeeds.flatMap((s) => s.expandedTerms)) {
      if (tn === exp) score += 65;
      else if (tn.includes(exp)) score += 32;
      else if (td.includes(exp)) score += 8;
    }

    // Bonus for shared verses with already-identified anchor/sermon verses
    let sharedV = 0;
    for (const kv of t.keyVerses) {
      if (verseScores.has(kv)) sharedV++;
    }
    if (sharedV > 0) score += Math.min(50, sharedV * 18);

    if (score >= 30) {
      scoredTopics.push({ topic: t, score });
    }
  }
  scoredTopics.sort((a, b) => b.score - a.score || b.topic.keyVerses.length - a.topic.keyVerses.length);
  const topRelated = scoredTopics.slice(0, 12);
  const relatedTopicIds = topRelated.map((x) => x.topic.id);

  // Harvest canonical verses from the top matching Thompson topics
  for (const { topic: rel, score } of topRelated.slice(0, 6)) {
    for (const kv of rel.keyVerses.slice(0, 6)) {
      addVerse(kv, score >= 60 ? 50 : 28);
    }
  }

  // 5. Full-text Bible search across user's primary translation (exact phrase + multi-term hits)
  const phraseRx =
    normName.length >= 4 ? new RegExp(`\\b${normName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
  const expandedPhrases = matchedSeeds
    .flatMap((s) => s.expandedTerms)
    .filter((p) => p.includes(' '))
    .slice(0, 6);

  let textHits = 0;
  for (const [bk, chaps] of Object.entries(bible)) {
    if (!Array.isArray(chaps)) continue;
    for (let ci = 0; ci < chaps.length; ci++) {
      const vsArr = chaps[ci];
      if (!Array.isArray(vsArr)) continue;
      for (let vi = 0; vi < vsArr.length; vi++) {
        const txt = vsArr[vi];
        if (typeof txt !== 'string') continue;
        const low = txt.toLowerCase();
        const cid = `${bk}.${ci + 1}.${vi + 1}`;

        if (phraseRx && phraseRx.test(txt)) {
          addVerse(cid, 65);
          textHits++;
        } else if (expandedPhrases.some((ph) => low.includes(ph))) {
          addVerse(cid, 42);
          textHits++;
        } else if (rawTokens.length >= 2 && rawTokens.every((tk) => low.includes(tk))) {
          addVerse(cid, 38);
          textHits++;
        } else if (rawTokens.length === 1 && rawTokens[0].length >= 4 && new RegExp(`\\b${rawTokens[0]}\\b`, 'i').test(txt)) {
          addVerse(cid, 24);
          textHits++;
        } else if (searchTerms.length >= 3) {
          let hitCnt = 0;
          for (const term of searchTerms.slice(0, 10)) {
            if (low.includes(term)) hitCnt++;
          }
          if (hitCnt >= 3) {
            addVerse(cid, 22);
            textHits++;
          }
        }
        if (textHits >= 80) break;
      }
      if (textHits >= 80) break;
    }
    if (textHits >= 80) break;
  }

  // 6. Link existing Personal Notes mentioning this topic & harvest their scripture references
  let linkedNoteCount = 0;
  for (const note of notes) {
    const noteNorm = normalizeTopicKey(`${note.title} ${note.content}`);
    const mentionsTopic =
      noteNorm.includes(normName) ||
      (rawTokens.length >= 2 && rawTokens.every((tk) => noteNorm.includes(tk))) ||
      (note.linkedTopicIds || []).includes(topicId);

    if (mentionsTopic) {
      linkedNoteCount++;
      for (const r of note.linkedRefs || []) addVerse(r, 40);
      if (!(note.linkedTopicIds || []).includes(topicId)) {
        await userDb.notes
          .put({
            ...note,
            linkedTopicIds: [...(note.linkedTopicIds || []), topicId],
          })
          .catch(() => {});
      }
    }
  }

  // 7. Pick top 24 highest-scored verses and order them canonically (Genesis -> Revelation)
  const topVerses = Array.from(verseScores.entries())
    .sort((a, b) => b[1] - a[1] || compareCanonicalIds(a[0], b[0]))
    .slice(0, 24)
    .map(([cid]) => cid)
    .sort(compareCanonicalIds);

  const sampleRefs = topVerses.slice(0, 4).map(formatCanonicalRef).join(', ');
  const generatedDescription =
    description.trim() ||
    `Thompson Chain topic study for ${topicName}${sampleRefs ? ` spanning ${sampleRefs}` : ''} · ${topVerses.length} linked scriptures, ${relatedTopicIds.length} related topics${matchedSermons.length > 0 ? `, and ${matchedSermons.length} sermons` : ''}.`;

  return {
    keyVerses: topVerses,
    relatedTopics: relatedTopicIds,
    linkedSermonCount: matchedSermons.length,
    linkedNoteCount,
    generatedDescription,
  };
}
