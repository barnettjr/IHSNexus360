import {
  BOOKS,
  extractScriptureReferences,
  findStrongsRefSpans,
  formatCanonicalRef,
  parseCanonicalId,
  parseVerseEmbeddedReferences,
} from '../data/books';
import { userDb } from '../db/storage';
import type {
  BiblicalPerson,
  BiblicalPlace,
  BiblicalTopic,
  BookOverviewEntry,
  CommentaryEntry,
  FullDictionaryEntry,
  LibraryDocument,
  PersonalNote,
  ScriptureConnection,
  SermonItem,
  StudySectionTab,
  StudySectionsDataset,
  SynchronologyEntry,
} from '../types/models';
import {
  findVersesMentioningName,
  getBidirectionalTskRefs,
  getConnectionsForVerse,
  getVerseTextSync,
  loadBibleTranslation,
  loadCommentariesForVerse,
  loadCrossRefs,
  loadPeople,
  loadPlaces,
  loadReverseCrossRefs,
  loadSermons,
  loadStepBibleInterlinear,
  loadStrongsLexicon,
  loadStrongsOccurrences,
  type BibleTextData,
} from './dataLoader';
import {
  EMPTY_STUDY_SECTIONS,
  findStudyItemById,
  formatFulfillmentLabel,
  getBookOverviewById,
  getStudyLinksForPerson,
  getStudyLinksForPlace,
  getStudyLinksForStrongs,
  getStudyLinksForTopic,
  getStudyLinksForVerse,
  loadBookOverviews,
  loadFullBibleDictionary,
  loadStudySections,
  searchFullDictionary,
} from './studySectionsEngine';
import {
  STREAM_BY_ID,
  formatYearRange,
  getContemporariesForPerson,
  getHistoricalEmpiresForPlace,
  getSynchronologyForVerse,
  loadSynchronologyEntries,
} from './synchronologyEngine';
import { compileSearchQuery, scoreTextField } from './searchRanking';

export type GraphKind =
  | 'verse'
  | 'topic'
  | 'lexicon'
  | 'sermon'
  | 'note'
  | 'library'
  | 'person'
  | 'place'
  | 'era'
  | 'study';

export type GraphLayoutMode = 'Constellation' | 'Mind Map' | 'Hierarchy';

export interface GraphNodeRef {
  kind: GraphKind;
  targetId: string;
  label: string;
  sub: string;
  color: string;
  yearHint?: number;
  studyTab?: StudySectionTab;
}

export interface GraphItem extends GraphNodeRef {
  id: string;
  tier: 'direct' | 'inferred' | 'custom' | 'expanded';
  parentId?: string;
  reasons: string[];
  customConnectionId?: string;
  relationshipType?: string;
}

export interface SecondaryEdge {
  id: string;
  fromId: string;
  toId: string;
  color: string;
  label?: string;
  dashed?: boolean;
}

export interface PlacedGraphNode extends GraphItem {
  x: number;
  y: number;
  w: number;
  h: number;
  ring: 1 | 2 | 3;
}

export interface GraphLayoutResult {
  width: number;
  height: number;
  cx: number;
  cy: number;
  innerRadiusX: number;
  innerRadiusY: number;
  outerRadiusX: number;
  outerRadiusY: number;
  nodes: PlacedGraphNode[];
}

export interface NodePreviewPayload {
  kind: GraphKind;
  targetId: string;
  title: string;
  subtitle: string;
  badge: string;
  color: string;
  body: string;
  commentaryExcerpt?: { source: string; text: string };
  extraMeta: Array<{ label: string; value: string }>;
  keyVerses?: string[];
  reasons: string[];
  customConnectionId?: string;
  studyTab?: StudySectionTab;
  yearHint?: number;
}

export interface GraphDiscoverySuggestion {
  id: string;
  target: GraphNodeRef;
  relationshipType: string;
  rationale: string;
  sourceBadge: string;
}

export interface GraphEntitySearchHit {
  ref: GraphNodeRef;
  score: number;
}

export interface CustomRelationshipOption {
  id: string;
  label: string;
  hint: string;
}

export const CUSTOM_RELATIONSHIP_OPTIONS: CustomRelationshipOption[] = [
  { id: 'cross_reference', label: 'Cross-Reference', hint: 'Direct scriptural parallel or quotation' },
  { id: 'fulfillment', label: 'Prophecy & Fulfillment', hint: 'OT promise fulfilled or realized in NT/history' },
  { id: 'thematic_echo', label: 'Thematic Echo', hint: 'Shared doctrine, covenant motif, or theology' },
  { id: 'typology', label: 'Typology / Shadow', hint: 'Pattern or type pointing forward to Christ' },
  { id: 'contrast', label: 'Contrast / Tension', hint: 'Deliberate biblical contrast or balance' },
  { id: 'lexical_root', label: 'Shared Original Word', hint: 'Connected Hebrew/Aramaic/Greek lemma' },
  { id: 'historical_context', label: 'Historical Context', hint: 'Same era, empire, speaker, or setting' },
  { id: 'personal_study', label: 'Personal Study Link', hint: 'Your own devotional or sermon insight' },
];

export const GRAPH_KIND_META: Record<
  GraphKind,
  { color: string; badge: string; label: string; softBg: string }
> = {
  verse: { color: '#2563EB', badge: 'SCRIPTURE', label: 'Scriptures', softBg: '#EFF6FF' },
  topic: { color: '#7C3AED', badge: 'TOPIC', label: 'Topics & Chains', softBg: '#F5F3FF' },
  lexicon: { color: '#4F46E5', badge: 'LEXICON', label: 'Lexicon', softBg: '#EEF2FF' },
  sermon: { color: '#0284C7', badge: 'SERMON', label: 'Sermons', softBg: '#F0F9FF' },
  note: { color: '#B45309', badge: 'NOTE', label: 'Personal Notes', softBg: '#FFFBEB' },
  library: { color: '#0D9488', badge: 'LIBRARY', label: 'Library Docs', softBg: '#F0FDFA' },
  person: { color: '#D97706', badge: 'PERSON', label: 'People', softBg: '#FFFBEB' },
  place: { color: '#059669', badge: 'PLACE', label: 'Places', softBg: '#ECFDF5' },
  era: { color: '#0F766E', badge: 'EMPIRE / ERA', label: 'Empires & Eras', softBg: '#F0FDFA' },
  study: { color: '#DB2777', badge: 'STUDY REF', label: 'Study Sections', softBg: '#FDF2F8' },
};

export const ALL_GRAPH_KINDS: GraphKind[] = [
  'verse',
  'topic',
  'lexicon',
  'sermon',
  'note',
  'library',
  'person',
  'place',
  'era',
  'study',
];

const STOP_NAMES = new Set([
  'God', 'Lord', 'Man', 'Son', 'King', 'City', 'Land', 'East', 'West', 'North',
  'South', 'One', 'All', 'Dan', 'Gad', 'Ram', 'Sin', 'Ai', 'Ar', 'So', 'On', 'No',
]);

const CANONICAL_VERSE_RX = /^[1-3]?[A-Z]{2,3}\.\d+\.\d+$/;

export function makeNodeId(kind: GraphKind, targetId: string, studyTab?: StudySectionTab): string {
  switch (kind) {
    case 'verse':
      return `v:${targetId}`;
    case 'topic':
      return `t:${targetId}`;
    case 'lexicon':
      return `l:${targetId}`;
    case 'sermon':
      return `sr:${targetId}`;
    case 'note':
      return `n:${targetId}`;
    case 'library':
      return `d:${targetId}`;
    case 'person':
      return `p:${targetId}`;
    case 'place':
      return `pl:${targetId}`;
    case 'era':
      return `e:${targetId}`;
    case 'study':
      return `st:${studyTab || 'dictionary'}:${targetId}`;
  }
}

export function encodeGraphRef(kind: GraphKind, targetId: string, studyTab?: StudySectionTab): string {
  if (kind === 'verse') return targetId;
  if (kind === 'study') return `study:${studyTab || 'dictionary'}:${targetId}`;
  return `${kind}:${targetId}`;
}

export function decodeGraphRef(
  encoded: string
): { kind: GraphKind; targetId: string; studyTab?: StudySectionTab } | null {
  if (!encoded) return null;
  if (CANONICAL_VERSE_RX.test(encoded)) {
    return { kind: 'verse', targetId: encoded };
  }
  const parts = encoded.split(':');
  if (parts[0] === 'study' && parts.length >= 3) {
    return {
      kind: 'study',
      studyTab: parts[1] as StudySectionTab,
      targetId: parts.slice(2).join(':'),
    };
  }
  if (parts.length >= 2 && (ALL_GRAPH_KINDS as string[]).includes(parts[0])) {
    return {
      kind: parts[0] as GraphKind,
      targetId: parts.slice(1).join(':'),
    };
  }
  return null;
}

export function makeVerseFocusNode(cid: string): GraphNodeRef {
  return {
    kind: 'verse',
    targetId: cid,
    label: formatCanonicalRef(cid),
    sub: 'Scripture Passage',
    color: '#8E622B',
  };
}

export async function saveCustomGraphConnection(
  from: GraphNodeRef,
  to: GraphNodeRef,
  relationshipType: string,
  explanation: string
): Promise<ScriptureConnection> {
  const sourceRef = encodeGraphRef(from.kind, from.targetId, from.studyTab);
  const targetRef = encodeGraphRef(to.kind, to.targetId, to.studyTab);
  const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const isVersePair = from.kind === 'verse' && to.kind === 'verse';
  const record: ScriptureConnection = {
    id,
    sourceRef,
    targetRef,
    otherRef: targetRef,
    otherLabel: to.label,
    relationshipType: relationshipType || 'personal_study',
    category: isVersePair ? 'custom' : 'custom_graph',
    explanation:
      explanation.trim() ||
      `Personal connection linking ${from.label} and ${to.label} (${relationshipType.replace(/_/g, ' ')}).`,
    supportingEvidence: `${from.label} ↔ ${to.label}`,
    sourceDataset: 'User Custom Link',
    confidence: 'user_verified',
  };
  await userDb.customConnections.put(record);
  return record;
}

export async function deleteCustomGraphConnection(connectionId: string): Promise<void> {
  await userDb.customConnections.delete(connectionId);
}

export interface GraphBuildContext {
  primaryTranslation: string;
  topics: BiblicalTopic[];
  notes: PersonalNote[];
  libraryDocs: LibraryDocument[];
  includeDynamicBridges: boolean;
}

export interface BuiltGraphBundle {
  items: GraphItem[];
  secondaryEdges: SecondaryEdge[];
  directScriptureCount: number;
  inferredScriptureCount: number;
  customLinkCount: number;
}

interface LoadedDatasets {
  allPeople: BiblicalPerson[];
  allPlaces: BiblicalPlace[];
  bible: BibleTextData;
  strongsData: Awaited<ReturnType<typeof loadStrongsLexicon>>;
  occMap: Record<string, [string, number][]>;
  allSync: SynchronologyEntry[];
  studyData: StudySectionsDataset;
  bookOverviews: BookOverviewEntry[];
  sermons: SermonItem[];
  fullDict: FullDictionaryEntry[];
  xrefs: Record<string, string[]>;
  revXrefs: Map<string, string[]>;
}

async function loadGraphDatasets(primaryTranslation: string): Promise<LoadedDatasets> {
  const [
    allPeople,
    allPlaces,
    bible,
    strongsData,
    occMap,
    allSync,
    studyData,
    bookOverviews,
    sermons,
    fullDict,
    xrefs,
    revXrefs,
  ] = await Promise.all([
    loadPeople(),
    loadPlaces(),
    loadBibleTranslation(primaryTranslation),
    loadStrongsLexicon(),
    loadStrongsOccurrences(),
    loadSynchronologyEntries().catch(() => [] as SynchronologyEntry[]),
    loadStudySections().catch(() => EMPTY_STUDY_SECTIONS),
    loadBookOverviews().catch(() => [] as BookOverviewEntry[]),
    loadSermons().catch(() => [] as SermonItem[]),
    loadFullBibleDictionary().catch(() => [] as FullDictionaryEntry[]),
    loadCrossRefs().catch(() => ({} as Record<string, string[]>)),
    loadReverseCrossRefs().catch(() => new Map<string, string[]>()),
  ]);
  return {
    allPeople,
    allPlaces,
    bible,
    strongsData,
    occMap,
    allSync,
    studyData,
    bookOverviews,
    sermons,
    fullDict,
    xrefs,
    revXrefs,
  };
}

function formatRelBadge(relType: string): string {
  switch (relType) {
    case 'mutual_cross_reference':
      return 'Mutual TSK ↔';
    case 'reverse_cross_reference':
      return 'Reverse TSK ←';
    case 'cross_reference':
      return 'TSK Cross-Ref →';
    case 'commentary_ref':
      return 'Commentary Ref';
    case 'embedded_ref':
      return 'Translation Ref';
    case 'shared_root':
      return 'Shared Strong’s Root';
    case 'shared_topic':
      return 'Shared Topic Chain';
    case 'note_cocitation':
      return 'Co-cited in Note';
    default:
      return relType.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  }
}

export async function buildGraphForNode(
  focused: GraphNodeRef,
  ctx: GraphBuildContext
): Promise<BuiltGraphBundle> {
  const ds = await loadGraphDatasets(ctx.primaryTranslation);
  const items: GraphItem[] = [];
  const itemById = new Map<string, GraphItem>();

  const focusedEncoded = encodeGraphRef(focused.kind, focused.targetId, focused.studyTab);
  const focusedId = makeNodeId(focused.kind, focused.targetId, focused.studyTab);

  const push = (
    item: Omit<GraphItem, 'reasons'> & { reason: string }
  ): GraphItem | null => {
    if (item.id === focusedId) return null;
    const existing = itemById.get(item.id);
    if (existing) {
      if (item.reason && !existing.reasons.includes(item.reason)) {
        existing.reasons.push(item.reason);
      }
      // Upgrade inferred -> direct or custom if discovered via stronger layer
      if (item.tier === 'custom') {
        existing.tier = 'custom';
        existing.customConnectionId = item.customConnectionId;
        existing.relationshipType = item.relationshipType;
      } else if (item.tier === 'direct' && existing.tier === 'inferred') {
        existing.tier = 'direct';
        existing.sub = item.sub;
      }
      return existing;
    }
    const created: GraphItem = {
      id: item.id,
      kind: item.kind,
      targetId: item.targetId,
      label: item.label,
      sub: item.sub,
      color: item.color,
      yearHint: item.yearHint,
      studyTab: item.studyTab,
      tier: item.tier,
      parentId: item.parentId,
      customConnectionId: item.customConnectionId,
      relationshipType: item.relationshipType,
      reasons: item.reason ? [item.reason] : [],
    };
    itemById.set(created.id, created);
    items.push(created);
    return created;
  };

  const topicById = new Map(ctx.topics.map((t) => [t.id, t]));
  const noteById = new Map(ctx.notes.map((n) => [n.id, n]));
  const docById = new Map(ctx.libraryDocs.map((d) => [d.id, d]));
  const personById = new Map(ds.allPeople.map((p) => [p.id, p]));
  const personByName = new Map(ds.allPeople.map((p) => [p.name.toLowerCase(), p]));
  const placeById = new Map(ds.allPlaces.map((pl) => [pl.id, pl]));
  const placeByName = new Map(
    ds.allPlaces.map((pl) => [pl.name.split('(')[0].trim().toLowerCase(), pl])
  );
  const syncById = new Map(ds.allSync.map((s) => [s.id, s]));
  const sermonById = new Map(ds.sermons.map((s) => [s.id, s]));

  const addVerse = (
    cid: string,
    sub: string,
    reason: string,
    tier: GraphItem['tier'] = 'direct',
    relType?: string,
    customConnId?: string
  ) =>
    push({
      id: makeNodeId('verse', cid),
      kind: 'verse',
      targetId: cid,
      label: formatCanonicalRef(cid),
      sub,
      color: GRAPH_KIND_META.verse.color,
      tier,
      reason,
      relationshipType: relType,
      customConnectionId: customConnId,
    });

  const addTopic = (t: BiblicalTopic, sub?: string, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('topic', t.id),
      kind: 'topic',
      targetId: t.id,
      label: `#${t.chainNumber} ${t.name}`,
      sub: sub || `${t.keyVerses.length} verses`,
      color: GRAPH_KIND_META.topic.color,
      tier,
      reason: reason || `Thompson Chain #${t.chainNumber} (${t.category})`,
    });

  const addNote = (n: PersonalNote, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('note', n.id),
      kind: 'note',
      targetId: n.id,
      label: n.title,
      sub: `Note · ${n.folder}`,
      color: GRAPH_KIND_META.note.color,
      tier,
      reason: reason || `Personal Note in "${n.folder}" (${n.linkedRefs.length} linked verses)`,
    });

  const addDoc = (d: LibraryDocument, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('library', d.id),
      kind: 'library',
      targetId: d.id,
      label: d.title,
      sub: `Library · ${d.fileType}`,
      color: GRAPH_KIND_META.library.color,
      tier,
      reason: reason || `Research Library document (${d.fileType})`,
    });

  const addPerson = (p: BiblicalPerson, sub?: string, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('person', p.id),
      kind: 'person',
      targetId: p.id,
      label: p.name,
      sub: sub || `Person · ${(p.rels || []).length} rels`,
      color: GRAPH_KIND_META.person.color,
      tier,
      reason: reason || `${p.name} (${p.era || 'Biblical figure'})`,
    });

  const addPlace = (pl: BiblicalPlace, sub?: string, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('place', pl.id),
      kind: 'place',
      targetId: pl.id,
      label: pl.name,
      sub: sub || pl.type || 'Biblical Place',
      color: GRAPH_KIND_META.place.color,
      tier,
      reason: reason || `${pl.name} (${pl.type || 'Biblical location'})`,
    });

  const addEra = (entry: SynchronologyEntry, sub?: string, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('era', entry.id),
      kind: 'era',
      targetId: entry.id,
      label: entry.title.split('(')[0].trim(),
      sub:
        sub ||
        `${STREAM_BY_ID[entry.stream].shortLabel} · ${formatYearRange(
          entry.historicalStart,
          entry.historicalEnd
        )}`,
      color: GRAPH_KIND_META.era.color,
      yearHint: Math.round((entry.historicalStart + entry.historicalEnd) / 2),
      tier,
      reason:
        reason ||
        `Stream of Time (${STREAM_BY_ID[entry.stream].shortLabel}, ${formatYearRange(
          entry.historicalStart,
          entry.historicalEnd
        )})`,
    });

  const addLex = (sn: string, orig?: string, gloss?: string, reason?: string, tier: GraphItem['tier'] = 'direct') => {
    const w = ds.strongsData.map.get(sn);
    return push({
      id: makeNodeId('lexicon', sn),
      kind: 'lexicon',
      targetId: sn,
      label: `${orig || w?.originalScript || sn} (${sn})`,
      sub: gloss || w?.shortDefinition || w?.transliteration || sn,
      color: GRAPH_KIND_META.lexicon.color,
      tier,
      reason: reason || `Strong's ${sn} (${w?.transliteration || sn}): ${w?.shortDefinition || gloss || ''}`,
    });
  };

  const addSermon = (s: SermonItem, reason?: string, tier: GraphItem['tier'] = 'direct') =>
    push({
      id: makeNodeId('sermon', s.id),
      kind: 'sermon',
      targetId: s.id,
      label: s.title,
      sub: `${s.speaker}${s.hasTranscript ? ' · Transcript' : ''}`,
      color: GRAPH_KIND_META.sermon.color,
      tier,
      reason: reason || `Sermon by ${s.speaker}${s.duration ? ` (${s.duration})` : ''}`,
    });

  const addStudy = (
    tab: StudySectionTab,
    targetId: string,
    label: string,
    sub: string,
    reason?: string,
    tier: GraphItem['tier'] = 'direct'
  ) =>
    push({
      id: makeNodeId('study', targetId, tab),
      kind: 'study',
      targetId,
      label,
      sub,
      color: GRAPH_KIND_META.study.color,
      studyTab: tab,
      tier,
      reason: reason || `${sub}`,
    });

  // ── 0. ALWAYS LOAD USER-CREATED CUSTOM CONNECTIONS FIRST (synced to Google Drive!) ──
  const customRows = await userDb.customConnections
    .where('sourceRef')
    .equals(focusedEncoded)
    .or('targetRef')
    .equals(focusedEncoded)
    .toArray()
    .catch(() => [] as ScriptureConnection[]);

  for (const c of customRows) {
    const otherEncoded = c.sourceRef === focusedEncoded ? c.targetRef : c.sourceRef;
    const dec = decodeGraphRef(otherEncoded);
    if (!dec) continue;
    const relBadge = `★ ${formatRelBadge(c.relationshipType)}`;
    const reason = `${c.explanation || 'Custom link'} (${c.sourceDataset || 'User Custom Link'})`;

    if (dec.kind === 'verse') {
      addVerse(dec.targetId, relBadge, reason, 'custom', c.relationshipType, c.id);
    } else if (dec.kind === 'topic') {
      const tp = topicById.get(dec.targetId);
      if (tp) {
        const it = addTopic(tp, relBadge, reason, 'custom');
        if (it) {
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'note') {
      const n = noteById.get(dec.targetId);
      if (n) {
        const it = addNote(n, reason, 'custom');
        if (it) {
          it.sub = relBadge;
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'library') {
      const d = docById.get(dec.targetId);
      if (d) {
        const it = addDoc(d, reason, 'custom');
        if (it) {
          it.sub = relBadge;
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'person') {
      const p = personById.get(dec.targetId);
      if (p) {
        const it = addPerson(p, relBadge, reason, 'custom');
        if (it) {
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'place') {
      const pl = placeById.get(dec.targetId);
      if (pl) {
        const it = addPlace(pl, relBadge, reason, 'custom');
        if (it) {
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'lexicon') {
      const it = addLex(dec.targetId, undefined, relBadge, reason, 'custom');
      if (it) {
        it.customConnectionId = c.id;
        it.relationshipType = c.relationshipType;
      }
    } else if (dec.kind === 'sermon') {
      const s = sermonById.get(dec.targetId);
      if (s) {
        const it = addSermon(s, reason, 'custom');
        if (it) {
          it.sub = relBadge;
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'era') {
      const er = syncById.get(dec.targetId);
      if (er) {
        const it = addEra(er, relBadge, reason, 'custom');
        if (it) {
          it.customConnectionId = c.id;
          it.relationshipType = c.relationshipType;
        }
      }
    } else if (dec.kind === 'study') {
      const tab = dec.studyTab || 'dictionary';
      let label = dec.targetId;
      if (tab === 'books') {
        const ov = getBookOverviewById(dec.targetId, ds.bookOverviews);
        if (ov) label = `Book of ${ov.name}`;
      } else {
        const found = findStudyItemById(tab, dec.targetId, ds.studyData);
        if (found) {
          label = 'term' in found.item ? found.item.term : 'title' in found.item ? found.item.title : found.item.name;
        }
      }
      const it = addStudy(tab, dec.targetId, label, relBadge, reason, 'custom');
      if (it) {
        it.customConnectionId = c.id;
        it.relationshipType = c.relationshipType;
      }
    }
  }

  // ── 1. ENTITY-SPECIFIC DYNAMIC CONNECTION BUILDERS ──────────────────────────
  let directScriptureCount = 0;
  let inferredScriptureCount = 0;

  if (focused.kind === 'verse') {
    const cid = focused.targetId;
    const [bk, chStr] = cid.split('.');
    const chNum = Number(chStr) || 1;
    const chPref = `${bk}.${chNum}.`;

    const [connList, interlinear, commentaries] = await Promise.all([
      getConnectionsForVerse(cid),
      loadStepBibleInterlinear(cid),
      loadCommentariesForVerse(cid).catch(() => [] as CommentaryEntry[]),
    ]);

    // 1A. Bidirectional TSK + Curated + Custom Verse Connections (up to 18 direct verses!)
    for (const c of connList.slice(0, 18)) {
      const isCustom = c.sourceDataset === 'User Custom Link' || c.category === 'custom';
      const added = addVerse(
        c.otherRef,
        isCustom ? `★ ${formatRelBadge(c.relationshipType)}` : formatRelBadge(c.relationshipType),
        c.explanation,
        isCustom ? 'custom' : 'direct',
        c.relationshipType,
        isCustom ? c.id : undefined
      );
      if (added && !isCustom) directScriptureCount += 1;
    }

    // 1B. Embedded Translation Cross-References (e.g., AMP bracketed refs)
    const verseText = getVerseTextSync(ctx.primaryTranslation, cid);
    if (verseText) {
      const embedded = parseVerseEmbeddedReferences(verseText, bk, chNum);
      for (const r of embedded.refs.slice(0, 10)) {
        const added = addVerse(
          r.canonicalId,
          `${ctx.primaryTranslation} Embedded Ref`,
          `Inline cross-reference inside ${ctx.primaryTranslation} text of ${formatCanonicalRef(cid)}.`,
          'direct',
          'embedded_ref'
        );
        if (added) directScriptureCount += 1;
      }
    }

    // 1C. Commentary-Cited Scriptures (Luther, Matthew Henry, JFB, etc.)
    let commRefCount = 0;
    for (const cm of commentaries) {
      const cited = extractScriptureReferences(cm.text);
      for (const refCid of cited) {
        if (refCid === cid) continue;
        const added = addVerse(
          refCid,
          `Cited by ${cm.source.split(' ')[0]}`,
          `Referenced in ${cm.source} commentary on ${formatCanonicalRef(cid)}.`,
          'direct',
          'commentary_ref'
        );
        if (added) {
          directScriptureCount += 1;
          commRefCount += 1;
          if (commRefCount >= 6) break;
        }
      }
      if (commRefCount >= 6) break;
    }

    // 1D. Thompson Chain Topics (exact verse + chapter)
    const exactT = ctx.topics.filter((t) => t.keyVerses.includes(cid));
    const chapT = ctx.topics.filter(
      (t) => !exactT.some((e) => e.id === t.id) && t.keyVerses.some((v) => v.startsWith(chPref))
    );
    for (const t of exactT.slice(0, 8)) {
      addTopic(t, `Exact Chain · ${t.keyVerses.length}v`, `${formatCanonicalRef(cid)} is directly indexed in Thompson Chain #${t.chainNumber} (${t.name}).`);
    }
    for (const t of chapT.slice(0, Math.max(2, 8 - exactT.length))) {
      addTopic(t, `Chapter Chain · ${t.keyVerses.length}v`, `Linked via ${BOOKS.find((b) => b.id === bk)?.name || bk} ${chNum} in Chain #${t.chainNumber}.`);
    }

    // 1E. Personal Notes & Research Library Docs
    const matchingNotes = ctx.notes.filter(
      (n) => n.linkedRefs.includes(cid) || n.linkedRefs.some((r) => r.startsWith(chPref))
    );
    for (const n of matchingNotes.slice(0, 6)) {
      const exact = n.linkedRefs.includes(cid);
      addNote(n, exact ? `Directly cites ${formatCanonicalRef(cid)}` : `Cites ${BOOKS.find((b) => b.id === bk)?.name || bk} ${chNum}`);
    }
    const matchingDocs = ctx.libraryDocs.filter(
      (d) => d.linkedRefs.includes(cid) || d.linkedRefs.some((r) => r.startsWith(chPref))
    );
    for (const d of matchingDocs.slice(0, 5)) {
      addDoc(d, d.linkedRefs.includes(cid) ? `Directly cites ${formatCanonicalRef(cid)}` : `Cites chapter ${chNum}`);
    }

    // 1F. Sermons Archive (70,418 sermons!)
    const exactSermons: SermonItem[] = [];
    const chapSermons: SermonItem[] = [];
    for (const s of ds.sermons) {
      if (s.refs.includes(cid)) {
        exactSermons.push(s);
        if (exactSermons.length >= 6) break;
      } else if (chapSermons.length < 4 && s.refs.some((r) => r.startsWith(chPref))) {
        chapSermons.push(s);
      }
    }
    for (const s of [...exactSermons, ...chapSermons].slice(0, 5)) {
      addSermon(
        s,
        s.refs.includes(cid)
          ? `Preaches directly on ${formatCanonicalRef(cid)} (${s.speaker})`
          : `Preaches on ${BOOKS.find((b) => b.id === bk)?.name || bk} ${chNum} (${s.speaker})`
      );
    }

    // 1G. People & Places in verse / chapter
    const chapText = (ds.bible[bk]?.[chNum - 1] || []).join(' ');
    let pCnt = 0;
    for (const p of ds.allPeople) {
      const base = p.name.split('(')[0].trim();
      if (base.length < 3 || STOP_NAMES.has(base)) continue;
      const rx = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      const inVerse = rx.test(verseText);
      if (inVerse || rx.test(chapText)) {
        addPerson(
          p,
          inVerse ? 'Named in Verse' : 'In Chapter',
          inVerse
            ? `${p.name} is directly mentioned in ${formatCanonicalRef(cid)}.`
            : `${p.name} appears in the chapter context of ${formatCanonicalRef(cid)}.`
        );
        if (++pCnt >= 6) break;
      }
    }

    let plCnt = 0;
    for (const pl of ds.allPlaces) {
      const base = pl.name.split('(')[0].trim();
      if (base.length < 4 || STOP_NAMES.has(base)) continue;
      const rx = new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      const inVerse = rx.test(verseText);
      if (inVerse || rx.test(chapText)) {
        addPlace(
          pl,
          inVerse ? 'Named in Verse' : pl.type || 'In Chapter',
          inVerse
            ? `${pl.name} is directly mentioned in ${formatCanonicalRef(cid)}.`
            : `${pl.name} appears in the chapter context of ${formatCanonicalRef(cid)}.`
        );
        if (++plCnt >= 5) break;
      }
    }

    // 1H. STEPBible Interlinear Lexicon
    const verseStrongs: string[] = [];
    for (const tok of interlinear) {
      if (tok.strongsNumber && !verseStrongs.includes(tok.strongsNumber)) {
        verseStrongs.push(tok.strongsNumber);
        if (verseStrongs.length <= 7) {
          addLex(
            tok.strongsNumber,
            tok.originalWord,
            tok.englishGloss || tok.transliteration,
            `Original word "${tok.originalWord}" (${tok.transliteration || tok.strongsNumber}) translated "${tok.englishGloss || '—'}" in ${formatCanonicalRef(cid)}.`
          );
        }
      }
    }

    // 1I. Stream of Time (Adams Synchronology)
    if (ds.allSync.length > 0) {
      const vsync = getSynchronologyForVerse(cid, ds.allSync, 'historical');
      for (const emp of vsync.rulingEmpires.slice(0, 3)) {
        addEra(
          emp,
          emp.danielKingdom || `World Empire · ${formatYearRange(emp.historicalStart, emp.historicalEnd)}`,
          `Ruling empire during ${formatCanonicalRef(cid)} (${vsync.historicalYearLabel}).`
        );
      }
      for (const dir of vsync.directEntries.slice(0, 2)) {
        addEra(dir, undefined, `Chronological anchor on Stream of Time for ${formatCanonicalRef(cid)}.`);
      }
    }

    // 1J. Study Sections (Book Overview + Curated Study Links + Full Easton/Smith Dictionary)
    const bkOv = getBookOverviewById(bk, ds.bookOverviews);
    if (bkOv) {
      addStudy(
        'books',
        bkOv.bookId,
        `Book of ${bkOv.name}`,
        `Book Overview · ${bkOv.author.split('(')[0].trim()}`,
        `Editorial Book Dossier for ${bkOv.name} (${bkOv.manuscripts.length} verified ancient manuscripts).`
      );
    }
    const vStudy = getStudyLinksForVerse(cid, verseText, ds.studyData);
    for (const pr of vStudy.prophecies.slice(0, 3)) {
      addStudy('prophecies', pr.id, pr.title, `Prophecy · ${formatFulfillmentLabel(pr.fulfillmentType)}`);
    }
    for (const h of vStudy.harmony.slice(0, 2)) {
      addStudy('harmony', h.id, h.title, `Gospel Harmony #${h.order}`);
    }
    for (const py of vStudy.prayers.slice(0, 2)) {
      addStudy('prayers', py.id, py.title, `Prayer · ${py.speaker}`);
    }
    for (const m of vStudy.measures.slice(0, 2)) {
      addStudy('measures', m.id, m.name, `${m.imperialDisplay} (${m.metricDisplay})`);
    }
    for (const d of vStudy.dictionary.slice(0, 3)) {
      addStudy('dictionary', d.id, d.term, `Dictionary · ${d.category}`);
    }
    // Also match 6,031-entry Easton's + Smith's Bible Dictionary entries citing this exact verse!
    if (ds.fullDict.length > 0) {
      let dictExtra = 0;
      for (const fd of ds.fullDict) {
        if (fd.keyVerses?.includes(cid)) {
          const added = addStudy(
            'dictionary',
            fd.id,
            fd.term,
            `Dictionary (${fd.sources.join('/')})`,
            `${fd.sources.join(' + ')} Bible Dictionary article citing ${formatCanonicalRef(cid)}.`
          );
          if (added && ++dictExtra >= 3) break;
        }
      }
    }

    // ── LAYER 2: DYNAMIC INFERRED SCRIPTURE BRIDGES (Toggleable!) ──
    if (ctx.includeDynamicBridges) {
      // 2A. Personal Note & Library Co-Citation Bridges
      const coCitedCounts = new Map<string, string[]>();
      for (const n of matchingNotes) {
        if (!n.linkedRefs.includes(cid)) continue;
        for (const r of n.linkedRefs) {
          if (r === cid || !CANONICAL_VERSE_RX.test(r)) continue;
          const arr = coCitedCounts.get(r) || [];
          arr.push(n.title);
          coCitedCounts.set(r, arr);
        }
      }
      for (const [r, noteTitles] of Array.from(coCitedCounts.entries()).slice(0, 4)) {
        const added = addVerse(
          r,
          'Co-cited in Note',
          `You studied ${formatCanonicalRef(cid)} alongside ${formatCanonicalRef(r)} in "${noteTitles[0]}".`,
          'inferred',
          'note_cocitation'
        );
        if (added && added.tier === 'inferred') inferredScriptureCount += 1;
      }

      // 2B. Shared Rare Strong's Hebrew/Greek Root Bridges (skips ultra-common particles!)
      const rareStrongs = verseStrongs
        .map((sn) => ({ sn, rows: ds.occMap[sn] || [] }))
        .filter((x) => x.rows.length >= 2 && x.rows.length <= 130)
        .sort((a, b) => a.rows.length - b.rows.length)
        .slice(0, 3);

      let rootBridgeAdded = 0;
      for (const { sn, rows } of rareStrongs) {
        const w = ds.strongsData.map.get(sn);
        const wordLabel = w ? `${w.originalScript} (${sn} · ${w.transliteration})` : sn;
        let perWord = 0;
        for (const [occCid] of rows) {
          if (occCid === cid) continue;
          // Prefer verses outside the exact same chapter for broader cross-canon insight
          if (occCid.startsWith(chPref) && rows.length > 5) continue;
          const added = addVerse(
            occCid,
            `Shared Root ${sn}`,
            `Shares original lemma ${wordLabel} ("${w?.shortDefinition || ''}") with ${formatCanonicalRef(cid)}.`,
            'inferred',
            'shared_root'
          );
          if (added && added.tier === 'inferred') {
            inferredScriptureCount += 1;
            perWord += 1;
            rootBridgeAdded += 1;
            if (perWord >= 2 || rootBridgeAdded >= 5) break;
          }
        }
        if (rootBridgeAdded >= 5) break;
      }

      // 2C. Shared Exact Thompson Chain Topic Bridges (verses sharing 2+ chains, or top chain partners)
      if (exactT.length > 0) {
        const topicOverlap = new Map<string, string[]>();
        for (const tp of exactT.slice(0, 6)) {
          for (const kv of tp.keyVerses.slice(0, 35)) {
            if (kv === cid || !CANONICAL_VERSE_RX.test(kv)) continue;
            const list = topicOverlap.get(kv) || [];
            list.push(`#${tp.chainNumber} ${tp.name}`);
            topicOverlap.set(kv, list);
          }
        }
        const rankedTopicVerses = Array.from(topicOverlap.entries())
          .sort((a, b) => b[1].length - a[1].length)
          .filter(([, chains]) => chains.length >= (exactT.length >= 2 ? 2 : 1))
          .slice(0, 4);

        for (const [vCid, chains] of rankedTopicVerses) {
          const added = addVerse(
            vCid,
            chains.length >= 2 ? `${chains.length} Shared Topics` : `Topic: ${chains[0].split(' ').slice(1).join(' ')}`,
            `Connected via shared Thompson Chain${chains.length > 1 ? 's' : ''}: ${chains.join(', ')}.`,
            'inferred',
            'shared_topic'
          );
          if (added && added.tier === 'inferred') inferredScriptureCount += 1;
        }
      }
    }
  } else if (focused.kind === 'topic') {
    const tp = topicById.get(focused.targetId);
    if (tp) {
      for (const cid of tp.keyVerses.slice(0, 16)) {
        const added = addVerse(cid, `Chain #${tp.chainNumber}`, `Key verse in Thompson Chain #${tp.chainNumber} (${tp.name}).`);
        if (added) directScriptureCount += 1;
      }
      for (const relId of tp.relatedTopics.slice(0, 10)) {
        const rel = topicById.get(relId);
        if (rel) addTopic(rel, 'Related Chain', `Related Thompson Chain linked to #${tp.chainNumber} ${tp.name}.`);
      }
      const vSet = new Set(tp.keyVerses);
      for (const n of ctx.notes.filter((n) => n.linkedTopicIds.includes(tp.id) || n.linkedRefs.some((r) => vSet.has(r))).slice(0, 6)) {
        addNote(n, `Linked to topic "${tp.name}"`);
      }
      for (const d of ctx.libraryDocs.filter((d) => d.linkedTopicIds.includes(tp.id) || d.linkedRefs.some((r) => vSet.has(r))).slice(0, 5)) {
        addDoc(d, `Linked to topic "${tp.name}"`);
      }
      const tpLower = tp.name.toLowerCase();
      let sCnt = 0;
      for (const s of ds.sermons) {
        if (s.topics.some((t) => t.toLowerCase() === tpLower) || s.refs.some((r) => vSet.has(r))) {
          addSermon(s, `Matches topic "${tp.name}" (${s.speaker})`);
          if (++sCnt >= 5) break;
        }
      }
      const combinedText = tp.keyVerses.slice(0, 14).map((c) => getVerseTextSync(ctx.primaryTranslation, c)).join(' ');
      let pCnt = 0;
      for (const p of ds.allPeople) {
        const base = p.name.split('(')[0].trim();
        if (base.length < 4 || STOP_NAMES.has(base)) continue;
        if (new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(combinedText)) {
          addPerson(p, undefined, `Appears in key verses of "${tp.name}".`);
          if (++pCnt >= 5) break;
        }
      }
      for (const sh of getStudyLinksForTopic(tp.name, tp.keyVerses, ds.studyData, 6)) {
        addStudy(sh.tab, sh.id, sh.title, sh.kindLabel);
      }
    }
  } else if (focused.kind === 'person') {
    const person = personById.get(focused.targetId);
    if (person) {
      for (const rel of (person.rels || []).slice(0, 12)) {
        const target = (rel.id ? personById.get(rel.id) : undefined) || personByName.get(rel.name.toLowerCase());
        if (target) addPerson(target, rel.rel, `${rel.rel} of ${person.name}`);
      }
      const matchedV = await findVersesMentioningName(ctx.primaryTranslation, person.name, 14);
      for (const v of matchedV) {
        const added = addVerse(v.cid, `Mentions ${person.name}`, `${person.name} is named in ${formatCanonicalRef(v.cid)}.`);
        if (added) directScriptureCount += 1;
      }
      const vSet = new Set(matchedV.map((v) => v.cid));
      for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopic(t);
      const nameLow = person.name.toLowerCase();
      for (const n of ctx.notes.filter((n) => (n.linkedEntityIds || []).includes(person.id) || n.title.toLowerCase().includes(nameLow) || n.content.toLowerCase().includes(nameLow)).slice(0, 6)) {
        addNote(n);
      }
      let sCnt = 0;
      for (const s of ds.sermons) {
        if (s.title.toLowerCase().includes(nameLow) || s.refs.some((r) => vSet.has(r))) {
          addSermon(s, `Sermon referencing ${person.name}`);
          if (++sCnt >= 4) break;
        }
      }
      const bioAndVerses = `${person.bio || ''} ${matchedV.map((v) => v.text).join(' ')}`;
      let plCnt = 0;
      for (const pl of ds.allPlaces) {
        const base = pl.name.split('(')[0].trim();
        if (base.length < 4 || STOP_NAMES.has(base)) continue;
        if (new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(bioAndVerses)) {
          addPlace(pl);
          if (++plCnt >= 5) break;
        }
      }
      if (ds.allSync.length > 0) {
        const pSync = getContemporariesForPerson(person.name, ds.allSync, 'historical', person.id, person.alt || []);
        for (const c of pSync.contemporaries.slice(0, 5)) {
          const cp = (c.personId ? personById.get(c.personId) : undefined) || personByName.get(c.name.toLowerCase());
          if (cp) addPerson(cp, `Contemporary · ${c.yearRange}`);
        }
        for (const emp of pSync.rulingEmpires.slice(0, 4)) {
          addEra(emp, emp.danielKingdom || `Ruling Empire · ${formatYearRange(emp.historicalStart, emp.historicalEnd)}`);
        }
      }
      const pStudy = getStudyLinksForPerson(person.id, person.name, ds.studyData);
      for (const py of pStudy.prayers.slice(0, 4)) addStudy('prayers', py.id, py.title, `Prayer · ${formatCanonicalRef(py.startRef)}`);
      for (const pr of pStudy.prophecies.slice(0, 4)) addStudy('prophecies', pr.id, pr.title, `Prophecy · ${formatFulfillmentLabel(pr.fulfillmentType)}`);
      for (const bkOv of ds.bookOverviews.filter((b) => b.authorPersonId === person.id).slice(0, 8)) {
        addStudy('books', bkOv.bookId, `Book of ${bkOv.name}`, `Authored · ${bkOv.dateWritten}`);
      }
    }
  } else if (focused.kind === 'place') {
    const place = placeById.get(focused.targetId);
    if (place) {
      const matchedV = await findVersesMentioningName(ctx.primaryTranslation, place.name, 14);
      for (const v of matchedV) {
        const added = addVerse(v.cid, `Mentions ${place.name}`, `${place.name} appears in ${formatCanonicalRef(v.cid)}.`);
        if (added) directScriptureCount += 1;
      }
      const vSet = new Set(matchedV.map((v) => v.cid));
      for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopic(t);
      const nameLow = place.name.toLowerCase();
      for (const n of ctx.notes.filter((n) => (n.linkedEntityIds || []).includes(place.id) || n.title.toLowerCase().includes(nameLow) || n.content.toLowerCase().includes(nameLow)).slice(0, 6)) {
        addNote(n);
      }
      if (place.lat != null && place.lon != null) {
        const nearby = ds.allPlaces
          .filter((o) => o.id !== place.id && o.lat != null && o.lon != null)
          .map((o) => ({ o, d: Math.hypot(o.lat! - place.lat!, o.lon! - place.lon!) }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 6);
        for (const { o, d } of nearby) addPlace(o, `~${Math.round(d * 111)} km away`, `Located ~${Math.round(d * 111)} km from ${place.name}.`);
      }
      const descAndVerses = `${place.desc || ''} ${matchedV.map((v) => v.text).join(' ')}`;
      let pCnt = 0;
      for (const p of ds.allPeople) {
        const base = p.name.split('(')[0].trim();
        if (base.length < 4 || STOP_NAMES.has(base)) continue;
        if (new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(descAndVerses)) {
          addPerson(p);
          if (++pCnt >= 6) break;
        }
      }
      if (ds.allSync.length > 0) {
        const plSync = getHistoricalEmpiresForPlace(place.name, ds.allSync, 'historical');
        for (const er of plSync.entries.slice(0, 5)) addEra(er);
      }
      const plStudy = getStudyLinksForPlace(place.id, place.name, ds.studyData);
      for (const h of plStudy.harmony.slice(0, 5)) addStudy('harmony', h.id, h.title, `Gospel Harmony #${h.order}`);
    }
  } else if (focused.kind === 'note') {
    const note = noteById.get(focused.targetId);
    if (note) {
      for (const cid of note.linkedRefs.slice(0, 16)) {
        const added = addVerse(cid, 'Cited in Note', `Referenced inside "${note.title}".`);
        if (added) directScriptureCount += 1;
      }
      for (const tid of note.linkedTopicIds.slice(0, 8)) {
        const tp = topicById.get(tid);
        if (tp) addTopic(tp);
      }
      const refSet = new Set(note.linkedRefs);
      const tpSet = new Set(note.linkedTopicIds);
      for (const other of ctx.notes) {
        if (other.id === note.id) continue;
        if (other.linkedRefs.some((r) => refSet.has(r)) || other.linkedTopicIds.some((t) => tpSet.has(t))) {
          addNote(other, 'Shares linked verses or topics');
          if (items.filter((x) => x.kind === 'note').length >= 6) break;
        }
      }
      for (const d of ctx.libraryDocs.filter((d) => d.linkedRefs.some((r) => refSet.has(r))).slice(0, 5)) addDoc(d);
      for (const sp of findStrongsRefSpans(note.content).slice(0, 8)) addLex(sp.strongsNumber);
      for (const eid of note.linkedEntityIds || []) {
        const p = personById.get(eid);
        if (p) addPerson(p);
        const pl = placeById.get(eid);
        if (pl) addPlace(pl);
        if (/^[HG]\d+$/i.test(eid)) addLex(eid.toUpperCase());
      }
    }
  } else if (focused.kind === 'library') {
    const doc = docById.get(focused.targetId);
    if (doc) {
      for (const cid of doc.linkedRefs.slice(0, 16)) {
        const added = addVerse(cid, 'Cited in Document', `Detected in "${doc.title}".`);
        if (added) directScriptureCount += 1;
      }
      for (const tid of doc.linkedTopicIds.slice(0, 8)) {
        const tp = topicById.get(tid);
        if (tp) addTopic(tp);
      }
      const refSet = new Set(doc.linkedRefs);
      for (const n of ctx.notes.filter((n) => n.linkedRefs.some((r) => refSet.has(r))).slice(0, 6)) addNote(n);
      for (const sp of findStrongsRefSpans(doc.extractedText.slice(0, 15000)).slice(0, 6)) addLex(sp.strongsNumber);
    }
  } else if (focused.kind === 'lexicon') {
    const sn = focused.targetId;
    const w = ds.strongsData.map.get(sn);
    const occRows = ds.occMap[sn] || [];
    for (const [cid, cnt] of occRows.slice(0, 16)) {
      const added = addVerse(
        cid,
        cnt > 1 ? `${cnt}× in verse` : `Uses ${sn}`,
        `${formatCanonicalRef(cid)} contains ${w?.originalScript || sn} (${sn}).`
      );
      if (added) directScriptureCount += 1;
    }
    const vSet = new Set(occRows.slice(0, 80).map(([c]) => c));
    for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopic(t);
    for (const n of ctx.notes.filter((n) => (n.linkedEntityIds || []).includes(sn) || n.content.includes(sn) || n.title.includes(sn)).slice(0, 6)) {
      addNote(n);
    }
    if (w?.rootWord) {
      for (const sp of findStrongsRefSpans(w.rootWord).slice(0, 6)) {
        addLex(sp.strongsNumber, undefined, 'Root / Cognate', `Etymological root referenced by ${sn}.`);
      }
    }
    const lStudy = getStudyLinksForStrongs(sn, ds.studyData);
    for (const d of lStudy.dictionary.slice(0, 4)) addStudy('dictionary', d.id, d.term, `Dictionary · ${d.category}`);
    for (const m of lStudy.measures.slice(0, 3)) addStudy('measures', m.id, m.name, `${m.imperialDisplay} (${m.metricDisplay})`);
  } else if (focused.kind === 'sermon') {
    const sermon = sermonById.get(focused.targetId);
    if (sermon) {
      for (const cid of sermon.refs.slice(0, 16)) {
        const added = addVerse(cid, 'Sermon Text', `Preached in "${sermon.title}" by ${sermon.speaker}.`);
        if (added) directScriptureCount += 1;
      }
      const lowerTags = new Set(sermon.topics.map((t) => t.toLowerCase()));
      const refSet = new Set(sermon.refs);
      for (const tp of ctx.topics.filter((t) => lowerTags.has(t.name.toLowerCase()) || t.keyVerses.some((kv) => refSet.has(kv))).slice(0, 8)) {
        addTopic(tp);
      }
      for (const n of ctx.notes.filter((n) => n.linkedRefs.some((r) => refSet.has(r))).slice(0, 5)) addNote(n);
      // Other sermons by same speaker on overlapping passages
      let moreS = 0;
      for (const other of ds.sermons) {
        if (other.id === sermon.id) continue;
        if (other.speaker === sermon.speaker && other.refs.some((r) => refSet.has(r))) {
          addSermon(other, `Related sermon by ${other.speaker}`);
          if (++moreS >= 4) break;
        }
      }
    }
  } else if (focused.kind === 'era') {
    const entry = syncById.get(focused.targetId);
    if (entry) {
      for (const cid of entry.keyVerses.slice(0, 14)) {
        const added = addVerse(cid, 'Key Scripture', `Chronological anchor for ${entry.title}.`);
        if (added) directScriptureCount += 1;
      }
      for (const pname of entry.people.slice(0, 8)) {
        const pid = entry.personLinks?.[pname];
        const p = (pid ? personById.get(pid) : undefined) || personByName.get(pname.toLowerCase());
        if (p) addPerson(p, `In ${entry.title.split('(')[0].trim()}`);
      }
      for (const plname of entry.places.slice(0, 8)) {
        const pl = placeByName.get(plname.toLowerCase());
        if (pl) addPlace(pl, 'Historical Location');
      }
      const vSet = new Set(entry.keyVerses);
      for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 6)) addTopic(t);
      for (const n of ctx.notes.filter((n) => n.linkedRefs.some((r) => vSet.has(r))).slice(0, 5)) addNote(n);
      const overlapping = ds.allSync
        .filter(
          (o) =>
            o.id !== entry.id &&
            o.stream !== entry.stream &&
            o.historicalStart <= entry.historicalEnd &&
            o.historicalEnd >= entry.historicalStart
        )
        .slice(0, 5);
      for (const o of overlapping) addEra(o, `Synchronized · ${STREAM_BY_ID[o.stream].shortLabel}`);
    }
  } else if (focused.kind === 'study') {
    if (focused.studyTab === 'books') {
      const bkOv = getBookOverviewById(focused.targetId, ds.bookOverviews);
      if (bkOv) {
        const authorP = bkOv.authorPersonId ? personById.get(bkOv.authorPersonId) : undefined;
        if (authorP) addPerson(authorP, `Author of ${bkOv.name}`);
        for (const kp of bkOv.keyPassages.slice(0, 10)) {
          const added = addVerse(kp.ref, kp.title, kp.note);
          if (added) directScriptureCount += 1;
        }
        const sY = Math.min(bkOv.spanStartYear, bkOv.spanEndYear);
        const eY = Math.max(bkOv.spanStartYear, bkOv.spanEndYear);
        for (const er of ds.allSync.filter((s) => s.historicalStart <= eY && s.historicalEnd >= sY).slice(0, 5)) {
          addEra(er);
        }
        const kpSet = new Set(bkOv.keyPassages.map((k) => k.ref));
        for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => kpSet.has(kv))).slice(0, 5)) addTopic(t);
        for (const n of ctx.notes.filter((n) => (n.linkedEntityIds || []).includes(bkOv.bookId)).slice(0, 5)) addNote(n);
      }
    } else if (focused.studyTab === 'dictionary') {
      const fullEntry = ds.fullDict.find((d) => d.id === focused.targetId);
      const curatedFound = findStudyItemById('dictionary', focused.targetId, ds.studyData);
      const verses = fullEntry?.keyVerses || (curatedFound?.tab === 'dictionary' ? curatedFound.item.keyVerses : []);
      const strongs = fullEntry?.strongsNumbers || (curatedFound?.tab === 'dictionary' ? curatedFound.item.strongsNumbers : []);
      const related = fullEntry?.relatedTerms || (curatedFound?.tab === 'dictionary' ? curatedFound.item.relatedTerms : []);

      for (const cid of verses.slice(0, 12)) {
        const added = addVerse(cid, 'Dictionary Ref', `Cited in Bible Dictionary entry "${focused.label}".`);
        if (added) directScriptureCount += 1;
      }
      for (const sn of strongs.slice(0, 6)) addLex(sn);
      if (fullEntry?.personId) {
        const p = personById.get(fullEntry.personId);
        if (p) addPerson(p, 'Dictionary Subject');
      }
      if (fullEntry?.placeId) {
        const pl = placeById.get(fullEntry.placeId);
        if (pl) addPlace(pl, 'Dictionary Location');
      }
      for (const rt of related.slice(0, 5)) {
        const other = ds.fullDict.find((x) => x.term.toLowerCase() === rt.toLowerCase()) ||
          ds.studyData.dictionary.find((x) => x.term.toLowerCase().startsWith(rt.toLowerCase()));
        if (other) addStudy('dictionary', other.id, other.term, 'Related Term');
      }
      const vSet = new Set(verses);
      for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 5)) addTopic(t);
    } else {
      const found = findStudyItemById(focused.studyTab || 'dictionary', focused.targetId, ds.studyData);
      if (found) {
        if (found.tab === 'prayers') {
          const py = found.item;
          const sp = py.personId ? personById.get(py.personId) : personByName.get(py.speaker.toLowerCase());
          if (sp) addPerson(sp, 'Prayer Offered By');
          for (const cid of py.keyVerses.slice(0, 12)) {
            const added = addVerse(cid, py.category, `Passage of "${py.title}".`);
            if (added) directScriptureCount += 1;
          }
          const vSet = new Set(py.keyVerses);
          for (const t of ctx.topics.filter((t) => t.keyVerses.some((kv) => vSet.has(kv))).slice(0, 5)) addTopic(t);
        } else if (found.tab === 'harmony') {
          const h = found.item;
          const pl = placeById.get(h.placeId);
          if (pl) addPlace(pl, 'Gospel Location');
          const jesus = personById.get('jesus_905');
          if (jesus) addPerson(jesus, 'Ministry of Christ');
          for (const cid of h.keyVerses.slice(0, 12)) {
            const added = addVerse(cid, `Gospel Harmony #${h.order}`, h.summary);
            if (added) directScriptureCount += 1;
          }
          for (const er of ds.allSync.filter((s) => s.historicalStart <= h.approxYear && s.historicalEnd >= h.approxYear).slice(0, 4)) {
            addEra(er);
          }
        } else if (found.tab === 'measures') {
          const m = found.item;
          for (const cid of m.keyVerses.slice(0, 12)) {
            const added = addVerse(cid, `${m.imperialDisplay} / ${m.metricDisplay}`, m.notes);
            if (added) directScriptureCount += 1;
          }
          for (const sn of m.strongsNumbers.slice(0, 6)) addLex(sn);
        } else if (found.tab === 'prophecies') {
          const pr = found.item;
          const prophet = pr.personId ? personById.get(pr.personId) : undefined;
          if (prophet) addPerson(prophet, 'Prophet');
          for (const cid of pr.prophecyRefs.slice(0, 6)) {
            const added = addVerse(cid, 'Prophecy', pr.prophecySummary);
            if (added) directScriptureCount += 1;
          }
          for (const cid of pr.fulfillmentRefs.slice(0, 6)) {
            const added = addVerse(cid, 'Fulfillment', pr.fulfillmentSummary);
            if (added) directScriptureCount += 1;
          }
          for (const er of ds.allSync.filter((s) => s.historicalStart <= pr.approxProphecyYear && s.historicalEnd >= pr.approxProphecyYear).slice(0, 3)) {
            addEra(er, 'Prophecy Era');
          }
        }
        for (const n of ctx.notes.filter((n) => (n.linkedEntityIds || []).includes(focused.targetId)).slice(0, 5)) addNote(n);
      }
    }
  }

  // ── 2. SECONDARY INTER-NODE CROSS-LINKS (Reveals real biblical web between outer nodes!) ──
  const secondaryEdges = computeSecondaryCrossLinks(items, ctx, ds);

  return {
    items,
    secondaryEdges,
    directScriptureCount,
    inferredScriptureCount,
    customLinkCount: items.filter((i) => i.tier === 'custom').length,
  };
}

function computeSecondaryCrossLinks(
  items: GraphItem[],
  ctx: GraphBuildContext,
  ds: LoadedDatasets
): SecondaryEdge[] {
  const edges: SecondaryEdge[] = [];
  const edgeSeen = new Set<string>();
  const addEdge = (a: string, b: string, color: string, label?: string) => {
    if (a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    edges.push({ id: `sec:${key}`, fromId: a, toId: b, color, label, dashed: true });
  };

  const verseItems = items.filter((i) => i.kind === 'verse');
  const verseByTarget = new Map(verseItems.map((v) => [v.targetId, v]));
  const topicById = new Map(ctx.topics.map((t) => [t.id, t]));
  const noteById = new Map(ctx.notes.map((n) => [n.id, n]));
  const sermonById = new Map(ds.sermons.map((s) => [s.id, s]));

  // Topic ↔ Visible Verses
  for (const it of items) {
    if (it.kind === 'topic') {
      const tp = topicById.get(it.targetId);
      if (!tp) continue;
      for (const kv of tp.keyVerses) {
        const vNode = verseByTarget.get(kv);
        if (vNode) addEdge(it.id, vNode.id, GRAPH_KIND_META.topic.color, tp.name);
      }
    } else if (it.kind === 'lexicon') {
      const occs = ds.occMap[it.targetId] || [];
      for (const [occCid] of occs) {
        const vNode = verseByTarget.get(occCid);
        if (vNode) addEdge(it.id, vNode.id, GRAPH_KIND_META.lexicon.color, it.targetId);
      }
    } else if (it.kind === 'note') {
      const n = noteById.get(it.targetId);
      if (!n) continue;
      for (const r of n.linkedRefs) {
        const vNode = verseByTarget.get(r);
        if (vNode) addEdge(it.id, vNode.id, GRAPH_KIND_META.note.color, 'Note ref');
      }
      for (const tid of n.linkedTopicIds) {
        const tId = makeNodeId('topic', tid);
        if (items.some((x) => x.id === tId)) addEdge(it.id, tId, GRAPH_KIND_META.note.color, 'Note topic');
      }
    } else if (it.kind === 'sermon') {
      const s = sermonById.get(it.targetId);
      if (!s) continue;
      for (const r of s.refs) {
        const vNode = verseByTarget.get(r);
        if (vNode) addEdge(it.id, vNode.id, GRAPH_KIND_META.sermon.color, s.speaker);
      }
    } else if (it.kind === 'study' && it.studyTab === 'books') {
      const ov = getBookOverviewById(it.targetId, ds.bookOverviews);
      if (ov?.authorPersonId) {
        const pId = makeNodeId('person', ov.authorPersonId);
        if (items.some((x) => x.id === pId)) addEdge(it.id, pId, GRAPH_KIND_META.study.color, 'Author');
      }
    }
  }

  // Direct TSK cross-links BETWEEN visible Scriptures!
  for (const vNode of verseItems) {
    const out = ds.xrefs[vNode.targetId] || [];
    for (const tgt of out) {
      const other = verseByTarget.get(tgt);
      if (other) addEdge(vNode.id, other.id, GRAPH_KIND_META.verse.color, 'Cross-ref');
    }
  }

  return edges.slice(0, 65);
}

/**
 * Expands up to 6 top child connections for an outer node IN-PLACE without leaving the current constellation!
 */
export async function expandNodeInPlace(
  parentItem: GraphItem,
  existingIds: Set<string>,
  ctx: GraphBuildContext
): Promise<GraphItem[]> {
  const bundle = await buildGraphForNode(parentItem, { ...ctx, includeDynamicBridges: false });
  const fresh: GraphItem[] = [];
  for (const child of bundle.items) {
    if (existingIds.has(child.id)) continue;
    fresh.push({
      ...child,
      tier: 'expanded',
      parentId: parentItem.id,
      reasons: [`Expanded from ${parentItem.label}`, ...child.reasons],
    });
    if (fresh.length >= 6) break;
  }
  return fresh;
}

/**
 * Builds rich live preview content for Option C's collapsible Inspector Drawer without leaving the Knowledge Graph.
 */
export async function loadNodePreview(
  node: GraphNodeRef,
  reasons: string[],
  ctx: {
    primaryTranslation: string;
    topics: BiblicalTopic[];
    notes: PersonalNote[];
    libraryDocs: LibraryDocument[];
  },
  customConnectionId?: string
): Promise<NodePreviewPayload> {
  const meta = GRAPH_KIND_META[node.kind];
  const base: NodePreviewPayload = {
    kind: node.kind,
    targetId: node.targetId,
    title: node.label,
    subtitle: node.sub,
    badge: meta.badge,
    color: meta.color,
    body: '',
    extraMeta: [],
    reasons,
    customConnectionId,
    studyTab: node.studyTab,
    yearHint: node.yearHint,
  };

  if (node.kind === 'verse') {
    await loadBibleTranslation(ctx.primaryTranslation);
    const txt = getVerseTextSync(ctx.primaryTranslation, node.targetId);
    const comms = await loadCommentariesForVerse(node.targetId).catch(() => [] as CommentaryEntry[]);
    const parsed = parseCanonicalId(node.targetId);
    const bookName = parsed ? BOOKS.find((b) => b.id === parsed.bookId)?.name : undefined;
    base.title = formatCanonicalRef(node.targetId);
    base.subtitle = `${ctx.primaryTranslation} · ${bookName || 'Scripture'}`;
    base.body = txt || 'Open in Bible Reader to view passage text.';
    if (comms[0]) {
      base.commentaryExcerpt = {
        source: comms[0].source,
        text: comms[0].text.length > 320 ? `${comms[0].text.slice(0, 317).trim()}…` : comms[0].text,
      };
    }
    return base;
  }

  if (node.kind === 'topic') {
    const tp = ctx.topics.find((t) => t.id === node.targetId);
    if (tp) {
      base.title = `#${tp.chainNumber} ${tp.name}`;
      base.subtitle = `Thompson Chain · ${tp.category}`;
      base.body = tp.description || `Topical Scripture chain covering ${tp.keyVerses.length} verses.`;
      base.keyVerses = tp.keyVerses.slice(0, 6);
      base.extraMeta = [
        { label: 'Chain Verses', value: String(tp.keyVerses.length) },
        { label: 'Related Chains', value: String(tp.relatedTopics.length) },
      ];
    }
    return base;
  }

  if (node.kind === 'lexicon') {
    const [lex, occ] = await Promise.all([loadStrongsLexicon(), loadStrongsOccurrences()]);
    const w = lex.map.get(node.targetId);
    const rows = occ[node.targetId] || [];
    if (w) {
      base.title = `${w.originalScript} (${w.strongsNumber})`;
      base.subtitle = `${w.transliteration} · ${w.language}`;
      base.body = w.fullDefinition || w.shortDefinition;
      base.extraMeta = [
        { label: 'Short Gloss', value: w.shortDefinition },
        { label: 'Bible Occurrences', value: `${rows.reduce((s, r) => s + r[1], 0).toLocaleString()}× in ${rows.length} verses` },
      ];
      base.keyVerses = rows.slice(0, 5).map(([c]) => c);
    }
    return base;
  }

  if (node.kind === 'sermon') {
    const sermons = await loadSermons().catch(() => [] as SermonItem[]);
    const s = sermons.find((x) => x.id === node.targetId);
    if (s) {
      base.title = s.title;
      base.subtitle = `${s.speaker}${s.duration ? ` · ${s.duration}` : ''}`;
      base.body = s.summary || 'Classic offline-indexed sermon from the local Sermons Archive.';
      base.keyVerses = s.refs.slice(0, 6);
      base.extraMeta = [
        { label: 'Speaker', value: s.speaker },
        { label: 'Transcript', value: s.hasTranscript ? 'Available' : 'Catalog / Audio' },
      ];
    }
    return base;
  }

  if (node.kind === 'note') {
    const n = ctx.notes.find((x) => x.id === node.targetId);
    if (n) {
      base.title = n.title;
      base.subtitle = `Folder: ${n.folder} · rev ${n.revision}`;
      base.body = n.content.replace(/[#*_`>]/g, '').slice(0, 380) + (n.content.length > 380 ? '…' : '');
      base.keyVerses = n.linkedRefs.slice(0, 6);
    }
    return base;
  }

  if (node.kind === 'library') {
    const d = ctx.libraryDocs.find((x) => x.id === node.targetId);
    if (d) {
      base.title = d.title;
      base.subtitle = `${d.fileType} · ${d.pageCount} page(s)`;
      base.body = d.extractedText.slice(0, 380) + (d.extractedText.length > 380 ? '…' : '');
      base.keyVerses = d.linkedRefs.slice(0, 6);
    }
    return base;
  }

  if (node.kind === 'person') {
    const people = await loadPeople();
    const p = people.find((x) => x.id === node.targetId);
    if (p) {
      base.title = p.name;
      base.subtitle = p.era || 'Biblical Person';
      base.body = p.bio || `Biblical figure mentioned across Scripture.`;
      base.extraMeta = [
        { label: 'Relationships', value: String((p.rels || []).length) },
        ...(p.vc ? [{ label: 'Mentions', value: String(p.vc) }] : []),
      ];
    }
    return base;
  }

  if (node.kind === 'place') {
    const places = await loadPlaces();
    const pl = places.find((x) => x.id === node.targetId);
    if (pl) {
      base.title = pl.name;
      base.subtitle = pl.type || 'Biblical Place';
      base.body = pl.desc || 'Biblical location mapped in IHS Nexus 360.';
      if (pl.lat != null && pl.lon != null) {
        base.extraMeta.push({ label: 'Coordinates', value: `${pl.lat.toFixed(3)}°, ${pl.lon.toFixed(3)}°` });
      }
    }
    return base;
  }

  if (node.kind === 'era') {
    const allSync = await loadSynchronologyEntries().catch(() => [] as SynchronologyEntry[]);
    const er = allSync.find((x) => x.id === node.targetId);
    if (er) {
      base.title = er.title;
      base.subtitle = STREAM_BY_ID[er.stream].label;
      base.body = er.description;
      base.extraMeta = [
        { label: 'Historical', value: formatYearRange(er.historicalStart, er.historicalEnd) },
        { label: 'Adams / Ussher', value: formatYearRange(er.ussherStart, er.ussherEnd) },
      ];
      base.keyVerses = er.keyVerses.slice(0, 6);
    }
    return base;
  }

  if (node.kind === 'study') {
    const tab = node.studyTab || 'dictionary';
    if (tab === 'books') {
      const overviews = await loadBookOverviews().catch(() => [] as BookOverviewEntry[]);
      const ov = getBookOverviewById(node.targetId, overviews);
      if (ov) {
        base.title = `Book of ${ov.name}`;
        base.subtitle = `${ov.testament} · ${ov.genre} · ${ov.chapters} Chapters`;
        base.body = `${ov.bigIdea}\n\n${ov.summary}`;
        base.extraMeta = [
          { label: 'Author', value: ov.author },
          { label: 'Timeline', value: ov.timelineSpan },
          { label: 'Oldest Copy', value: ov.manuscripts[0] ? `${ov.manuscripts[0].catalogId} (${ov.manuscripts[0].date})` : '—' },
        ];
        base.keyVerses = ov.keyPassages.map((k) => k.ref);
      }
    } else if (tab === 'dictionary') {
      const fullDict = await loadFullBibleDictionary().catch(() => [] as FullDictionaryEntry[]);
      const fd = fullDict.find((d) => d.id === node.targetId);
      if (fd) {
        base.title = fd.term;
        base.subtitle = `${fd.category} · ${fd.sources.join(' + ')}`;
        base.body = (fd.curated || fd.easton || fd.smith || fd.summary).slice(0, 420);
        base.keyVerses = (fd.keyVerses || []).slice(0, 6);
      }
    } else {
      const studyData = await loadStudySections().catch(() => EMPTY_STUDY_SECTIONS);
      const found = findStudyItemById(tab, node.targetId, studyData);
      if (found) {
        if (found.tab === 'prayers') {
          base.title = found.item.title;
          base.subtitle = `${found.item.speaker} · ${found.item.category}`;
          base.body = found.item.summary;
          base.keyVerses = found.item.keyVerses.slice(0, 6);
        } else if (found.tab === 'harmony') {
          base.title = `#${found.item.order} ${found.item.title}`;
          base.subtitle = `${found.item.period} · ${found.item.location}`;
          base.body = found.item.summary;
          base.keyVerses = found.item.keyVerses.slice(0, 6);
        } else if (found.tab === 'measures') {
          base.title = found.item.name;
          base.subtitle = `${found.item.imperialDisplay} · ${found.item.metricDisplay}`;
          base.body = found.item.notes;
          base.keyVerses = found.item.keyVerses.slice(0, 6);
        } else if (found.tab === 'prophecies') {
          base.title = found.item.title;
          base.subtitle = `${found.item.prophet} · ${formatFulfillmentLabel(found.item.fulfillmentType)}`;
          base.body = `${found.item.prophecySummary}\n\nFulfillment: ${found.item.fulfillmentSummary}`;
          base.keyVerses = [...found.item.prophecyRefs.slice(0, 3), ...found.item.fulfillmentRefs.slice(0, 3)];
        }
      }
    }
    return base;
  }

  return base;
}

/**
 * Local deterministic Discovery engine: proposes high-value verified biblical connections
 * the user can accept with 1 click into `userDb.customConnections` (ZERO Cloud AI!).
 */
export async function discoverLocalGraphSuggestions(
  focused: GraphNodeRef,
  existingItems: GraphItem[],
  ctx: { primaryTranslation: string; topics: BiblicalTopic[]; notes: PersonalNote[] }
): Promise<GraphDiscoverySuggestion[]> {
  const existingIds = new Set(existingItems.map((i) => i.id));
  existingIds.add(makeNodeId(focused.kind, focused.targetId, focused.studyTab));

  const suggestions: GraphDiscoverySuggestion[] = [];
  const seenSug = new Set<string>();
  const pushSug = (s: GraphDiscoverySuggestion) => {
    const nid = makeNodeId(s.target.kind, s.target.targetId, s.target.studyTab);
    if (existingIds.has(nid) || seenSug.has(nid)) return;
    seenSug.add(nid);
    suggestions.push(s);
  };

  const [xrefs, revXrefs, strongsData, occMap] = await Promise.all([
    loadCrossRefs().catch(() => ({} as Record<string, string[]>)),
    loadReverseCrossRefs().catch(() => new Map<string, string[]>()),
    loadStrongsLexicon(),
    loadStrongsOccurrences(),
  ]);

  if (focused.kind === 'verse') {
    const cid = focused.targetId;
    // 1. 2nd-hop "Friend-of-a-Friend" TSK Cross-References (verses strongly linked to 2+ of our direct cross-refs!)
    const directRefs = getBidirectionalTskRefs(cid, xrefs, revXrefs).map((x) => x.ref);
    const secondHopCounts = new Map<string, string[]>();
    for (const dRef of directRefs.slice(0, 12)) {
      for (const hop of getBidirectionalTskRefs(dRef, xrefs, revXrefs).slice(0, 12)) {
        if (hop.ref === cid || directRefs.includes(hop.ref)) continue;
        const via = secondHopCounts.get(hop.ref) || [];
        if (!via.includes(dRef)) via.push(dRef);
        secondHopCounts.set(hop.ref, via);
      }
    }
    const ranked2Hop = Array.from(secondHopCounts.entries())
      .filter(([, via]) => via.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 5);

    for (const [candCid, viaList] of ranked2Hop) {
      pushSug({
        id: `sug-2hop-${candCid}`,
        target: {
          kind: 'verse',
          targetId: candCid,
          label: formatCanonicalRef(candCid),
          sub: '2nd-Hop TSK Bridge',
          color: GRAPH_KIND_META.verse.color,
        },
        relationshipType: 'thematic_echo',
        rationale: `Bridged through ${viaList.length} direct cross-references (${viaList
          .slice(0, 3)
          .map(formatCanonicalRef)
          .join(', ')}).`,
        sourceBadge: `${viaList.length}× TSK Cluster`,
      });
    }

    // 2. Deeper Strong's rare lemma matches
    const interlinear = await loadStepBibleInterlinear(cid);
    for (const tok of interlinear) {
      if (!tok.strongsNumber) continue;
      const rows = occMap[tok.strongsNumber] || [];
      if (rows.length < 2 || rows.length > 90) continue;
      const w = strongsData.map.get(tok.strongsNumber);
      for (const [occCid] of rows.slice(0, 8)) {
        if (occCid === cid) continue;
        pushSug({
          id: `sug-lex-${tok.strongsNumber}-${occCid}`,
          target: {
            kind: 'verse',
            targetId: occCid,
            label: formatCanonicalRef(occCid),
            sub: `Shared ${tok.strongsNumber}`,
            color: GRAPH_KIND_META.verse.color,
          },
          relationshipType: 'lexical_root',
          rationale: `Shares rare original term ${w?.originalScript || tok.strongsNumber} (${tok.strongsNumber}: "${w?.shortDefinition || tok.englishGloss || ''}").`,
          sourceBadge: `Strong's ${tok.strongsNumber}`,
        });
        if (suggestions.length >= 8) break;
      }
      if (suggestions.length >= 8) break;
    }
  } else {
    // For non-verse entities, suggest top linked verses' mutual TSK cross-references
    const verseNeighbors = existingItems.filter((i) => i.kind === 'verse').slice(0, 5);
    for (const vn of verseNeighbors) {
      const hops = getBidirectionalTskRefs(vn.targetId, xrefs, revXrefs).slice(0, 4);
      for (const h of hops) {
        pushSug({
          id: `sug-ent-${h.ref}`,
          target: {
            kind: 'verse',
            targetId: h.ref,
            label: formatCanonicalRef(h.ref),
            sub: `Via ${vn.label}`,
            color: GRAPH_KIND_META.verse.color,
          },
          relationshipType: 'cross_reference',
          rationale: `Directly cross-referenced with ${vn.label} (${formatRelBadge(h.direction === 'mutual' ? 'mutual_cross_reference' : 'cross_reference')}).`,
          sourceBadge: 'TSK Expansion',
        });
        if (suggestions.length >= 8) break;
      }
      if (suggestions.length >= 8) break;
    }
  }

  return suggestions.slice(0, 8);
}

/**
 * Fast universal local entity search (for Jump-to-Entity AND "+ Link Custom Connection" target picker).
 */
export async function searchGraphEntities(
  query: string,
  ctx: { topics: BiblicalTopic[]; notes: PersonalNote[]; libraryDocs: LibraryDocument[] },
  limit = 16
): Promise<GraphEntitySearchHit[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const compiled = compileSearchQuery(trimmed);
  const hits: GraphEntitySearchHit[] = [];

  // 1. Direct Scripture reference parsing (e.g. "Prov 25:2", "John 3:16", "Deut 29:29")
  const parsedRefs = extractScriptureReferences(trimmed);
  for (const cid of parsedRefs.slice(0, 4)) {
    hits.push({
      score: 1400,
      ref: {
        kind: 'verse',
        targetId: cid,
        label: formatCanonicalRef(cid),
        sub: 'Scripture Passage',
        color: GRAPH_KIND_META.verse.color,
      },
    });
  }

  // 2. Direct Strong's Number lookup (e.g. "H5641", "G5485")
  const strongsSpans = findStrongsRefSpans(trimmed);
  const [people, places, strongsData, overviews, fullDict] = await Promise.all([
    loadPeople(),
    loadPlaces(),
    loadStrongsLexicon(),
    loadBookOverviews().catch(() => [] as BookOverviewEntry[]),
    loadFullBibleDictionary().catch(() => [] as FullDictionaryEntry[]),
  ]);

  for (const sp of strongsSpans.slice(0, 3)) {
    const w = strongsData.map.get(sp.strongsNumber);
    if (w) {
      hits.push({
        score: 1350,
        ref: {
          kind: 'lexicon',
          targetId: w.strongsNumber,
          label: `${w.originalScript} (${w.strongsNumber})`,
          sub: `${w.transliteration} · ${w.shortDefinition}`,
          color: GRAPH_KIND_META.lexicon.color,
        },
      });
    }
  }

  // 3. Book Overviews (66 Books)
  for (const b of overviews) {
    const sc = scoreTextField(b.name, compiled);
    if (sc >= 600) {
      hits.push({
        score: sc + 60,
        ref: {
          kind: 'study',
          studyTab: 'books',
          targetId: b.bookId,
          label: `Book of ${b.name}`,
          sub: `Book Overview · ${b.chapters} ch`,
          color: GRAPH_KIND_META.study.color,
        },
      });
    }
  }

  // 4. Topics & Chains
  for (const t of ctx.topics) {
    const sc = scoreTextField(t.name, compiled);
    if (sc >= 420) {
      hits.push({
        score: sc,
        ref: {
          kind: 'topic',
          targetId: t.id,
          label: `#${t.chainNumber} ${t.name}`,
          sub: `Topic · ${t.keyVerses.length} verses`,
          color: GRAPH_KIND_META.topic.color,
        },
      });
    }
  }

  // 5. Personal Notes & Library Docs
  for (const n of ctx.notes) {
    const sc = scoreTextField(n.title, compiled);
    if (sc >= 300) {
      hits.push({
        score: sc + 40,
        ref: {
          kind: 'note',
          targetId: n.id,
          label: n.title,
          sub: `Note · ${n.folder}`,
          color: GRAPH_KIND_META.note.color,
        },
      });
    }
  }
  for (const d of ctx.libraryDocs) {
    const sc = scoreTextField(d.title, compiled);
    if (sc >= 300) {
      hits.push({
        score: sc + 20,
        ref: {
          kind: 'library',
          targetId: d.id,
          label: d.title,
          sub: `Library · ${d.fileType}`,
          color: GRAPH_KIND_META.library.color,
        },
      });
    }
  }

  // 6. People & Places
  for (const p of people) {
    const sc = scoreTextField(p.name, compiled);
    if (sc >= 500) {
      hits.push({
        score: sc,
        ref: {
          kind: 'person',
          targetId: p.id,
          label: p.name,
          sub: p.era || 'Biblical Person',
          color: GRAPH_KIND_META.person.color,
        },
      });
    }
  }
  for (const pl of places) {
    const sc = scoreTextField(pl.name, compiled);
    if (sc >= 500) {
      hits.push({
        score: sc,
        ref: {
          kind: 'place',
          targetId: pl.id,
          label: pl.name,
          sub: pl.type || 'Biblical Place',
          color: GRAPH_KIND_META.place.color,
        },
      });
    }
  }

  // 7. Complete Bible Dictionary (top 3 matches)
  if (fullDict.length > 0) {
    const dictRes = searchFullDictionary(trimmed, fullDict, { limit: 3 });
    for (const d of dictRes.items) {
      hits.push({
        score: 680,
        ref: {
          kind: 'study',
          studyTab: 'dictionary',
          targetId: d.id,
          label: d.term,
          sub: `Dictionary · ${d.sources.join('/')}`,
          color: GRAPH_KIND_META.study.color,
        },
      });
    }
  }

  // Dedupe & rank
  const seen = new Set<string>();
  return hits
    .sort((a, b) => b.score - a.score)
    .filter((h) => {
      const id = makeNodeId(h.ref.kind, h.ref.targetId, h.ref.studyTab);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, limit);
}

// ============================================================================
// ZERO-OVERLAP LAYOUT ENGINE (Constellation / Mind Map / Hierarchy)
// Mathematically enforces bounding-box separation so cards NEVER overlap!
// ============================================================================
const NODE_W = 204;
const NODE_H = 48;
const EXPANDED_W = 182;
const EXPANDED_H = 42;
const CENTER_R = 72;

const SECTOR_ORDER: GraphKind[] = [
  'topic',
  'sermon',
  'note',
  'library',
  'study',
  'place',
  'person',
  'era',
  'lexicon',
  'verse',
];

function resolveBoundingBoxCollisions(
  nodes: PlacedGraphNode[],
  cx: number,
  cy: number,
  padX = 14,
  padY = 12,
  iterations = 70
): void {
  const minCenterClearX = CENTER_R + NODE_W / 2 + 24;
  const minCenterClearY = CENTER_R + NODE_H / 2 + 24;

  for (let iter = 0; iter < iterations; iter++) {
    let anyMoved = false;

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];

      // Keep clear of center medallion
      const dxC = a.x - cx;
      const dyC = a.y - cy;
      if (Math.abs(dxC) < minCenterClearX && Math.abs(dyC) < minCenterClearY) {
        const ang = Math.atan2(dyC || 0.01, dxC || 0.01);
        a.x = cx + Math.cos(ang) * (minCenterClearX + 8);
        a.y = cy + Math.sin(ang) * (minCenterClearY + 8);
        anyMoved = true;
      }

      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const reqX = (a.w + b.w) / 2 + padX;
        const reqY = (a.h + b.h) / 2 + padY;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = reqX - Math.abs(dx);
        const overlapY = reqY - Math.abs(dy);

        if (overlapX > 0 && overlapY > 0) {
          anyMoved = true;
          // Push along axis of minimum penetration (with tiny deterministic tie-break)
          if (overlapY <= overlapX) {
            const sign = dy >= 0 ? 1 : -1;
            const push = overlapY / 2 + 1;
            a.y -= sign * push;
            b.y += sign * push;
          } else {
            const sign = dx >= 0 ? 1 : -1;
            const push = overlapX / 2 + 1;
            a.x -= sign * push;
            b.x += sign * push;
          }
        }
      }
    }

    if (!anyMoved) break;
  }
}

export function computeGraphLayout(
  items: GraphItem[],
  mode: GraphLayoutMode
): GraphLayoutResult {
  const topLevel = items.filter((i) => !i.parentId);
  const expandedByParent = new Map<string, GraphItem[]>();
  for (const it of items) {
    if (it.parentId) {
      const list = expandedByParent.get(it.parentId) || [];
      list.push(it);
      expandedByParent.set(it.parentId, list);
    }
  }

  const placed: PlacedGraphNode[] = [];
  let cx = 0;
  let cy = 0;
  let innerRadiusX = 300;
  let innerRadiusY = 210;
  let outerRadiusX = 560;
  let outerRadiusY = 390;

  if (mode === 'Constellation') {
    const verseNodes = topLevel.filter((i) => i.kind === 'verse');
    const otherNodes = topLevel
      .filter((i) => i.kind !== 'verse')
      .sort((a, b) => SECTOR_ORDER.indexOf(a.kind) - SECTOR_ORDER.indexOf(b.kind));

    // If user filtered to a single non-verse category, place them cleanly on Ring 1!
    const ring1Items = verseNodes.length > 0 ? verseNodes : otherNodes;
    const ring2Items = verseNodes.length > 0 ? otherNodes : [];

    // Dynamic circumference-aware radii so nodes start nicely spaced BEFORE collision solver!
    const r1Base = Math.max(225, (ring1Items.length * 116) / (2 * Math.PI));
    innerRadiusY = Math.min(540, r1Base);
    innerRadiusX = Math.max(295, innerRadiusY * 1.38);

    ring1Items.forEach((item, idx) => {
      const ang = (idx / Math.max(1, ring1Items.length)) * Math.PI * 2 - Math.PI / 2;
      placed.push({
        ...item,
        x: Math.cos(ang) * innerRadiusX,
        y: Math.sin(ang) * innerRadiusY,
        w: NODE_W,
        h: NODE_H,
        ring: 1,
      });
    });

    if (ring2Items.length > 0) {
      const splitRings = ring2Items.length > 22;
      const r2Base = Math.max(
        innerRadiusY + 150,
        ((splitRings ? Math.ceil(ring2Items.length / 2) : ring2Items.length) * 124) / (2 * Math.PI)
      );
      outerRadiusY = r2Base;
      outerRadiusX = Math.max(innerRadiusX + 225, outerRadiusY * 1.42);

      ring2Items.forEach((item, idx) => {
        const isOuterSub = splitRings && idx % 2 === 1;
        const ringSlotCount = splitRings
          ? isOuterSub
            ? Math.floor(ring2Items.length / 2)
            : Math.ceil(ring2Items.length / 2)
          : ring2Items.length;
        const slotIdx = splitRings ? Math.floor(idx / 2) : idx;
        const angOffset = isOuterSub ? Math.PI / Math.max(1, ringSlotCount) : 0;
        const ang = (slotIdx / Math.max(1, ringSlotCount)) * Math.PI * 2 - Math.PI / 2 + angOffset;
        const rx = isOuterSub ? outerRadiusX + 185 : outerRadiusX;
        const ry = isOuterSub ? outerRadiusY + 125 : outerRadiusY;
        placed.push({
          ...item,
          x: Math.cos(ang) * rx,
          y: Math.sin(ang) * ry,
          w: NODE_W,
          h: NODE_H,
          ring: isOuterSub ? 3 : 2,
        });
      });
    }

    // Place expanded sub-nodes in an outward fan beyond their parent!
    const placedById = new Map(placed.map((p) => [p.id, p]));
    for (const [pid, children] of expandedByParent.entries()) {
      const parent = placedById.get(pid);
      if (!parent) continue;
      const baseAng = Math.atan2(parent.y, parent.x);
      const fanSpan = Math.min(Math.PI * 0.55, Math.max(0.28, (children.length - 1) * 0.22));
      children.forEach((ch, idx) => {
        const frac = children.length === 1 ? 0 : idx / (children.length - 1) - 0.5;
        const ang = baseAng + frac * fanSpan;
        const dist = 235;
        placed.push({
          ...ch,
          x: parent.x + Math.cos(ang) * dist,
          y: parent.y + Math.sin(ang) * dist,
          w: EXPANDED_W,
          h: EXPANDED_H,
          ring: 3,
        });
      });
    }

    resolveBoundingBoxCollisions(placed, 0, 0, 16, 14, 80);
  } else if (mode === 'Mind Map') {
    const leftKinds = new Set<GraphKind>(['verse', 'lexicon', 'person', 'place']);
    const left = topLevel.filter((i) => leftKinds.has(i.kind));
    const right = topLevel.filter((i) => !leftKinds.has(i.kind));
    const rowStep = 64;

    const placeColumnSide = (list: GraphItem[], dir: -1 | 1) => {
      const twoCols = list.length > 14;
      const colA = twoCols ? list.filter((_, i) => i % 2 === 0) : list;
      const colB = twoCols ? list.filter((_, i) => i % 2 === 1) : [];

      colA.forEach((item, i) => {
        const y = (i - (colA.length - 1) / 2) * rowStep;
        placed.push({ ...item, x: dir * 320, y, w: NODE_W, h: NODE_H, ring: 1 });
      });
      colB.forEach((item, i) => {
        const y = (i - (colB.length - 1) / 2) * rowStep;
        placed.push({ ...item, x: dir * 565, y, w: NODE_W, h: NODE_H, ring: 2 });
      });
    };

    placeColumnSide(left, -1);
    placeColumnSide(right, 1);

    const placedById = new Map(placed.map((p) => [p.id, p]));
    for (const [pid, children] of expandedByParent.entries()) {
      const parent = placedById.get(pid);
      if (!parent) continue;
      const dir = parent.x < 0 ? -1 : 1;
      children.forEach((ch, idx) => {
        const y = parent.y + (idx - (children.length - 1) / 2) * 56;
        placed.push({ ...ch, x: parent.x + dir * 240, y, w: EXPANDED_W, h: EXPANDED_H, ring: 3 });
      });
    }

    resolveBoundingBoxCollisions(placed, 0, 0, 14, 12, 60);
  } else {
    // Hierarchy: clean tiered rows grouped by Scriptures -> Study/Topics/Lexicon -> Context/Personal
    const tiers: GraphItem[][] = [
      topLevel.filter((i) => i.kind === 'verse'),
      topLevel.filter((i) => i.kind === 'topic' || i.kind === 'lexicon' || i.kind === 'sermon'),
      topLevel.filter((i) => i.kind === 'note' || i.kind === 'library' || i.kind === 'study'),
      topLevel.filter((i) => i.kind === 'person' || i.kind === 'place' || i.kind === 'era'),
    ].filter((t) => t.length > 0);

    const maxPerRow = 6;
    const colStep = 232;
    const rowStep = 76;
    let curY = 175;

    for (const tierList of tiers) {
      for (let start = 0; start < tierList.length; start += maxPerRow) {
        const slice = tierList.slice(start, start + maxPerRow);
        slice.forEach((item, colIdx) => {
          const x = (colIdx - (slice.length - 1) / 2) * colStep;
          placed.push({ ...item, x, y: curY, w: NODE_W, h: NODE_H, ring: curY < 260 ? 1 : 2 });
        });
        curY += rowStep;
      }
      curY += 18;
    }

    // Expanded nodes sit on an extra tier below
    const expandedAll = Array.from(expandedByParent.values()).flat();
    for (let start = 0; start < expandedAll.length; start += maxPerRow) {
      const slice = expandedAll.slice(start, start + maxPerRow);
      slice.forEach((item, colIdx) => {
        const x = (colIdx - (slice.length - 1) / 2) * (EXPANDED_W + 28);
        placed.push({ ...item, x, y: curY, w: EXPANDED_W, h: EXPANDED_H, ring: 3 });
      });
      curY += 66;
    }
  }

  // Normalize coordinates into positive SVG viewport with comfortable outer margins
  let minX = -CENTER_R - 40;
  let maxX = CENTER_R + 40;
  let minY = -CENTER_R - 40;
  let maxY = CENTER_R + 40;

  for (const n of placed) {
    minX = Math.min(minX, n.x - n.w / 2);
    maxX = Math.max(maxX, n.x + n.w / 2);
    minY = Math.min(minY, n.y - n.h / 2);
    maxY = Math.max(maxY, n.y + n.h / 2);
  }

  const MARGIN = 110;
  const shiftX = -minX + MARGIN;
  const shiftY = -minY + MARGIN;
  cx = shiftX;
  cy = shiftY;

  for (const n of placed) {
    n.x += shiftX;
    n.y += shiftY;
  }

  const width = Math.max(1080, Math.ceil(maxX - minX + MARGIN * 2));
  const height = Math.max(680, Math.ceil(maxY - minY + MARGIN * 2));

  return {
    width,
    height,
    cx,
    cy,
    innerRadiusX,
    innerRadiusY,
    outerRadiusX,
    outerRadiusY,
    nodes: placed,
  };
}
