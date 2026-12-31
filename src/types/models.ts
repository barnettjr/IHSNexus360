export type SidebarSection =
  | 'bible'
  | 'bookmarks'
  | 'devotionals'
  | 'discover'
  | 'assistant'
  | 'notes'
  | 'graph'
  | 'sermons'
  | 'library'
  | 'wordStudies'
  | 'topics'
  | 'people'
  | 'places'
  | 'timeline'
  | 'jobs'
  | 'settings';

export type ColorSchemePreference = 'system' | 'light' | 'dark';

export interface BibleBook {
  id: string;
  name: string;
  testament: 'OT' | 'NT';
  category: string;
  chapters: number;
  aliases: string[];
}

export interface BookTimelineContext {
  bookId: string;
  era: string;
  category: string;
  dateRange: string;
  anchorYear: number;
  historicalSetting: string;
}

export interface BibleVerse {
  canonicalId: string;
  bookId: string;
  chapter: number;
  verse: number;
  text: string;
  translationCode: string;
}

export interface ScriptureConnection {
  id: string;
  sourceRef: string;
  targetRef: string;
  otherRef: string;
  otherLabel: string;
  relationshipType: string;
  category: string;
  explanation: string;
  supportingEvidence: string;
  sourceDataset: string;
  confidence: string;
}

export interface LexiconWord {
  strongsNumber: string;
  language: string;
  originalScript: string;
  transliteration: string;
  pronunciation: string;
  shortDefinition: string;
  fullDefinition: string;
  rootWord: string;
  partOfSpeech?: string;
  source?: string;
}

export interface InterlinearWord {
  id: string;
  wordIndex: number;
  originalWord: string;
  transliteration: string;
  englishGloss: string;
  strongsNumber: string;
  morphology: string;
  lexicon?: LexiconWord;
}

export interface BiblicalTopic {
  id: string;
  chainNumber: number;
  name: string;
  category: string;
  description: string;
  keyVerses: string[];
  relatedTopics: string[];
  isUserCreated?: boolean;
}

export interface PersonRelItem {
  id?: string;
  name: string;
  rel: string;
}

export interface BiblicalPerson {
  id: string;
  name: string;
  alt?: string[];
  gender?: string;
  era?: string;
  bio?: string;
  vc?: number;
  verses?: string[];
  rels?: PersonRelItem[];
  places?: { name: string; rel?: string }[];
}

export interface BiblicalPlace {
  id: string;
  name: string;
  alt?: string[];
  type?: string;
  lat: number | null;
  lon: number | null;
  desc?: string;
  vc?: number;
  verses?: string[];
}

export interface SermonItem {
  id: string;
  title: string;
  speaker: string;
  duration: string;
  summary: string;
  description?: string;
  mp3Url: string;
  sermonUrl?: string;
  refs: string[];
  topics: string[];
  outline: Array<{ heading: string; points: string[] }>;
  quotes: string[];
  applicationPoints: string[];
  hasAudio?: boolean;
  hasTranscript?: boolean;
  isOfflineBundled?: boolean;
  transcriptBucket?: number;
}

export type SynchronologyStreamId =
  | 'covenant'
  | 'patriarchs'
  | 'israel_judah'
  | 'northern_israel'
  | 'prophets'
  | 'egypt_canaan'
  | 'mesopotamia_assyria'
  | 'babylon_persia'
  | 'greece_rome'
  | 'personal';

export interface SynchronologyEntry {
  id: string;
  title: string;
  subtitle?: string;
  stream: SynchronologyStreamId;
  era: string;
  ussherStart: number;
  ussherEnd: number;
  historicalStart: number;
  historicalEnd: number;
  dateBasis: 'explicit_scripture' | 'ussher_chronology' | 'estimated_historical';
  dateNote: string;
  description: string;
  danielKingdom?: 'Gold · Babylon' | 'Silver · Medo-Persia' | 'Bronze · Greece' | 'Iron · Rome' | 'Stone · Kingdom of God';
  lifespanYears?: number;
  keyVerses: string[];
  people: string[];
  personLinks?: Record<string, string>;
  places: string[];
  topicKeywords?: string[];
  isUserCreated?: boolean;
}

export interface BiblicalEvent {
  id: string;
  title: string;
  category: string;
  description: string;
  dateDisplay: string;
  yearNumeric: number;
  endYearNumeric?: number;
  stream?: SynchronologyStreamId;
  dateBasis: 'explicit_scripture' | 'estimated_historical' | string;
  dateExplanation: string;
  keyVerses: string[];
  isUserCreated?: boolean;
}

export interface CommentaryEntry {
  source: string;
  ref: string;
  text: string;
}

export interface PersonalNote {
  id: string;
  title: string;
  content: string;
  folder: string;
  tags: string[];
  linkedRefs: string[];
  linkedTopicIds: string[];
  linkedEntityIds: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryDocument {
  id: string;
  title: string;
  fileName: string;
  fileType: string;
  pageCount: number;
  ocrUsed: boolean;
  extractedText: string;
  linkedRefs: string[];
  linkedTopicIds: string[];
  createdAt: string;
}

export interface DevotionalReading {
  quote: string;
  reference: string;
  body: string;
}

export interface DailyDevotional {
  key: string; // MM-DD
  month: number;
  day: number;
  dateLabel: string;
  morning: DevotionalReading;
  evening: DevotionalReading;
}

export type AppJobKind =
  | 'studySynthesis'
  | 'studyAssistant'
  | 'documentOCR'
  | 'webgpuDownload'
  | 'driveSync';

export type AppJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface AppJob {
  id: string;
  kind: AppJobKind;
  title: string;
  status: AppJobStatus;
  progress: number;
  statusMessage: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  resultSection: SidebarSection;
  resultTargetId?: string;
}

export interface StudyResponseSection {
  title: string;
  accent: 'gold' | 'blue' | 'purple' | 'green';
  body: string;
}

export interface LocalAIResponse {
  id: string;
  question: string;
  anchorRef: string;
  mode: 'local_webgpu' | 'local_loopback' | 'deterministic_local';
  modelUsed: string;
  summary: string;
  sections: StudyResponseSection[];
  answer: string;
  citedRefs: string[];
  lexicalWords: LexiconWord[];
  invalidRefsStripped: string[];
  warning?: string;
  timestamp: number;
}

export type LocalAIProvider = 'deterministic' | 'webgpu' | 'ollama' | 'lmstudio' | 'llamacpp';

export interface LocalAIConfig {
  enabled: boolean;
  provider: LocalAIProvider;
  endpoint: string;
  model: string;
  webgpuModel: string;
}

export interface GoogleDriveSyncState {
  clientId: string;
  connectedEmail: string | null;
  lastSyncedAt: string | null;
  autoSync: boolean;
  hasPassphrase: boolean;
}
