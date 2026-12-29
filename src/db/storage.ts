import Dexie, { type Table } from 'dexie';
import type {
  BiblicalEvent,
  BiblicalTopic,
  LibraryDocument,
  PersonalNote,
  ScriptureConnection,
} from '../types/models';

export interface HighlightRecord {
  canonicalId: string;
  color: string;
  updatedAt: string;
}

export interface BookmarkRecord {
  canonicalId: string;
  label: string;
  createdAt: string;
}

export interface DevotionalProgressRecord {
  key: string; // MM-DD
  completedAt: string;
}

export interface CustomTranslationRecord {
  code: string;
  name: string;
  data: Record<string, string[][]>;
  importedAt: string;
}

export interface KeyValueRecord {
  key: string;
  value: string;
}

class ScripturaWebDB extends Dexie {
  notes!: Table<PersonalNote, string>;
  highlights!: Table<HighlightRecord, string>;
  bookmarks!: Table<BookmarkRecord, string>;
  customTopics!: Table<BiblicalTopic, string>;
  customConnections!: Table<ScriptureConnection, string>;
  customTimelineEvents!: Table<BiblicalEvent, string>;
  libraryDocuments!: Table<LibraryDocument, string>;
  devotionalProgress!: Table<DevotionalProgressRecord, string>;
  customTranslations!: Table<CustomTranslationRecord, string>;
  kv!: Table<KeyValueRecord, string>;

  constructor() {
    super('ScripturaWebDB_v1');
    this.version(1).stores({
      notes: 'id, folder, updatedAt, *linkedRefs, *linkedTopicIds',
      highlights: 'canonicalId, color',
      bookmarks: 'canonicalId, createdAt',
      customTopics: 'id, chainNumber, name',
      customConnections: 'id, sourceRef, targetRef, relationshipType',
      customTimelineEvents: 'id, yearNumeric, category',
      libraryDocuments: 'id, createdAt, *linkedRefs',
      devotionalProgress: 'key',
      customTranslations: 'code',
      kv: 'key',
    });
  }
}

export const userDb = new ScripturaWebDB();

export interface UserBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  notes: PersonalNote[];
  highlights: HighlightRecord[];
  bookmarks: BookmarkRecord[];
  customTopics: BiblicalTopic[];
  customConnections: ScriptureConnection[];
  customTimelineEvents: BiblicalEvent[];
  libraryDocuments: LibraryDocument[];
  devotionalProgress: DevotionalProgressRecord[];
}

export async function exportUserSnapshot(): Promise<UserBackupPayload> {
  const [
    notes,
    highlights,
    bookmarks,
    customTopics,
    customConnections,
    customTimelineEvents,
    libraryDocuments,
    devotionalProgress,
  ] = await Promise.all([
    userDb.notes.toArray(),
    userDb.highlights.toArray(),
    userDb.bookmarks.toArray(),
    userDb.customTopics.toArray(),
    userDb.customConnections.toArray(),
    userDb.customTimelineEvents.toArray(),
    userDb.libraryDocuments.toArray(),
    userDb.devotionalProgress.toArray(),
  ]);

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    notes,
    highlights,
    bookmarks,
    customTopics,
    customConnections,
    customTimelineEvents,
    libraryDocuments,
    devotionalProgress,
  };
}

export async function mergeUserSnapshot(payload: UserBackupPayload): Promise<{ mergedNotes: number; mergedTopics: number }> {
  let mergedNotes = 0;
  let mergedTopics = 0;

  await userDb.transaction(
    'rw',
    [
      userDb.notes,
      userDb.highlights,
      userDb.bookmarks,
      userDb.customTopics,
      userDb.customConnections,
      userDb.customTimelineEvents,
      userDb.libraryDocuments,
      userDb.devotionalProgress,
    ],
    async () => {
      for (const note of payload.notes || []) {
        const existing = await userDb.notes.get(note.id);
        if (!existing || new Date(note.updatedAt) >= new Date(existing.updatedAt)) {
          await userDb.notes.put(note);
          mergedNotes++;
        }
      }
      if (payload.highlights?.length) await userDb.highlights.bulkPut(payload.highlights);
      if (payload.bookmarks?.length) await userDb.bookmarks.bulkPut(payload.bookmarks);
      for (const t of payload.customTopics || []) {
        await userDb.customTopics.put(t);
        mergedTopics++;
      }
      if (payload.customConnections?.length) await userDb.customConnections.bulkPut(payload.customConnections);
      if (payload.customTimelineEvents?.length) await userDb.customTimelineEvents.bulkPut(payload.customTimelineEvents);
      if (payload.libraryDocuments?.length) await userDb.libraryDocuments.bulkPut(payload.libraryDocuments);
      if (payload.devotionalProgress?.length) await userDb.devotionalProgress.bulkPut(payload.devotionalProgress);
    }
  );

  return { mergedNotes, mergedTopics };
}
