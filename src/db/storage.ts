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

export type SyncedTableName =
  | 'notes'
  | 'highlights'
  | 'bookmarks'
  | 'customTopics'
  | 'customConnections'
  | 'customTimelineEvents'
  | 'libraryDocuments'
  | 'devotionalProgress'
  | 'customTranslations';

export type SyncTombstones = Partial<Record<SyncedTableName, Record<string, string>>>;

export interface UserDataMutationEvent {
  table: SyncedTableName | 'preferences';
  op: 'create' | 'update' | 'delete';
  id: string;
  timestamp: string;
}

const SYNCED_TABLE_KEY_FIELD: Record<SyncedTableName, string> = {
  notes: 'id',
  highlights: 'canonicalId',
  bookmarks: 'canonicalId',
  customTopics: 'id',
  customConnections: 'id',
  customTimelineEvents: 'id',
  libraryDocuments: 'id',
  devotionalProgress: 'key',
  customTranslations: 'code',
};

const TOMBSTONES_LS_KEY = 'scriptura.syncTombstones.v1';
const TOMBSTONES_KV_KEY = '__sync_tombstones__';
const FALLBACK_PASS_LS_KEY = 'scriptura.localPassphrase.v1';
const LOCAL_ONLY_KV_KEYS = new Set<string>([
  TOMBSTONES_KV_KEY,
  '__local_sync_passphrase__',
  '__local_sync_key__',
]);
const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

let applyingRemoteSyncDepth = 0;
const mutationListeners = new Set<(ev: UserDataMutationEvent) => void>();
let inMemoryTombstones: SyncTombstones | null = null;

function loadTombstonesSync(): SyncTombstones {
  if (inMemoryTombstones) return inMemoryTombstones;
  try {
    const raw = localStorage.getItem(TOMBSTONES_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SyncTombstones;
      if (parsed && typeof parsed === 'object') {
        inMemoryTombstones = parsed;
        return inMemoryTombstones;
      }
    }
  } catch {
    // Ignore storage access errors in non-browser contexts
  }
  inMemoryTombstones = {};
  return inMemoryTombstones;
}

function pruneTombstones(raw: SyncTombstones, nowMs = Date.now()): SyncTombstones {
  const cutoff = nowMs - TOMBSTONE_RETENTION_MS;
  const clean: SyncTombstones = {};
  for (const [tbl, map] of Object.entries(raw) as Array<[SyncedTableName, Record<string, string> | undefined]>) {
    if (!map) continue;
    const kept: Record<string, string> = {};
    for (const [id, ts] of Object.entries(map)) {
      const ms = Date.parse(ts);
      if (!Number.isNaN(ms) && ms >= cutoff) kept[id] = ts;
    }
    if (Object.keys(kept).length > 0) clean[tbl] = kept;
  }
  return clean;
}

function persistTombstones(next: SyncTombstones, persistToKv = true): void {
  const pruned = pruneTombstones(next);
  inMemoryTombstones = pruned;
  try {
    localStorage.setItem(TOMBSTONES_LS_KEY, JSON.stringify(pruned));
  } catch {
    // Non-critical
  }
  if (persistToKv) {
    // Defer kv persistence out of the active Dexie hook transaction
    globalThis.setTimeout(() => {
      userDb.kv.put({ key: TOMBSTONES_KV_KEY, value: JSON.stringify(pruned) }).catch(() => {});
    }, 0);
  }
}

export async function getLocalTombstones(): Promise<SyncTombstones> {
  const mem = loadTombstonesSync();
  if (Object.keys(mem).length > 0) return mem;
  try {
    const kvRow = await userDb.kv.get(TOMBSTONES_KV_KEY);
    if (kvRow?.value) {
      const parsed = JSON.parse(kvRow.value) as SyncTombstones;
      if (parsed && typeof parsed === 'object') {
        inMemoryTombstones = pruneTombstones(parsed);
        return inMemoryTombstones;
      }
    }
  } catch {
    // Ignore
  }
  return mem;
}

function recordDeletionTombstone(table: SyncedTableName, id: string, deletedAt: string): void {
  if (!id) return;
  const current = loadTombstonesSync();
  const tableMap = { ...(current[table] || {}) };
  tableMap[id] = deletedAt;
  persistTombstones({ ...current, [table]: tableMap });
}

function clearDeletionTombstone(table: SyncedTableName, id: string): void {
  if (!id) return;
  const current = loadTombstonesSync();
  if (!current[table]?.[id]) return;
  const tableMap = { ...current[table] };
  delete tableMap[id];
  const next: SyncTombstones = { ...current };
  if (Object.keys(tableMap).length === 0) delete next[table];
  else next[table] = tableMap;
  persistTombstones(next);
}

function emitMutation(ev: UserDataMutationEvent): void {
  for (const fn of mutationListeners) {
    try {
      fn(ev);
    } catch {
      // Never let listener errors disrupt DB operations
    }
  }
}

export function subscribeToUserDataMutations(listener: (ev: UserDataMutationEvent) => void): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

export function notifyPreferenceMutation(prefKey: string): void {
  if (applyingRemoteSyncDepth > 0) return;
  emitMutation({
    table: 'preferences',
    op: 'update',
    id: prefKey,
    timestamp: new Date().toISOString(),
  });
}

export async function runWithoutMutationTracking<T>(fn: () => Promise<T>): Promise<T> {
  applyingRemoteSyncDepth += 1;
  try {
    return await fn();
  } finally {
    applyingRemoteSyncDepth = Math.max(0, applyingRemoteSyncDepth - 1);
  }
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

    // Attach live create / update / delete tracking & tombstone recording on all synced user tables
    (Object.keys(SYNCED_TABLE_KEY_FIELD) as SyncedTableName[]).forEach((tableName) => {
      const keyField = SYNCED_TABLE_KEY_FIELD[tableName];
      const tbl = this.table(tableName);

      tbl.hook('creating', function (primKey, obj) {
        if (applyingRemoteSyncDepth > 0) return;
        const id = String(primKey ?? (obj as Record<string, unknown>)?.[keyField] ?? '');
        const now = new Date().toISOString();
        if (id) clearDeletionTombstone(tableName, id);
        emitMutation({ table: tableName, op: 'create', id, timestamp: now });
      });

      tbl.hook('updating', function (_mods, primKey) {
        if (applyingRemoteSyncDepth > 0) return;
        const id = String(primKey ?? '');
        const now = new Date().toISOString();
        if (id) clearDeletionTombstone(tableName, id);
        emitMutation({ table: tableName, op: 'update', id, timestamp: now });
      });

      tbl.hook('deleting', function (primKey) {
        if (applyingRemoteSyncDepth > 0) return;
        const id = String(primKey ?? '');
        const now = new Date().toISOString();
        if (id) recordDeletionTombstone(tableName, id, now);
        emitMutation({ table: tableName, op: 'delete', id, timestamp: now });
      });
    });
  }
}

export const userDb = new ScripturaWebDB();

// ============================================================================
// DEVICE-LOCAL ENCRYPTED PASSPHRASE VAULT (Never leaves this device!)
// ============================================================================
const VAULT_DB_NAME = 'IHSDeviceVault_v1';
const VAULT_STORE = 'vault';
const VAULT_KEY_ID = 'device_aes_key';
const VAULT_PASS_ID = 'encrypted_passphrase';

function openDeviceVault(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(VAULT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_STORE)) {
        db.createObjectStore(VAULT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open device vault'));
  });
}

function vaultGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, 'readonly');
    const req = tx.objectStore(VAULT_STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function vaultPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, 'readwrite');
    const req = tx.objectStore(VAULT_STORE).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function vaultDelete(db: IDBDatabase, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, 'readwrite');
    const req = tx.objectStore(VAULT_STORE).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateDeviceVaultKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await vaultGet<CryptoKey>(db, VAULT_KEY_ID);
  if (existing) return existing;
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // Non-extractable device-bound key!
    ['encrypt', 'decrypt']
  );
  await vaultPut(db, VAULT_KEY_ID, key);
  return key;
}

/**
 * Persists the user's E2EE passphrase locally on this device inside an isolated IndexedDB vault
 * wrapped with a non-extractable WebCrypto AES-GCM key. Never exported to backups or Google Drive.
 */
export async function saveLocalSyncPassphrase(passphrase: string): Promise<void> {
  if (!passphrase) {
    await clearLocalSyncPassphrase();
    return;
  }
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof indexedDB !== 'undefined') {
      const db = await openDeviceVault();
      try {
        const key = await getOrCreateDeviceVaultKey(db);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const cipherBuf = await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv: iv as BufferSource },
          key,
          new TextEncoder().encode(passphrase)
        );
        await vaultPut(db, VAULT_PASS_ID, { iv: Array.from(iv), cipher: Array.from(new Uint8Array(cipherBuf)) });
        try {
          localStorage.removeItem(FALLBACK_PASS_LS_KEY);
        } catch {
          // ignore
        }
        return;
      } finally {
        db.close();
      }
    }
  } catch {
    // Fall back to device-local storage if WebCrypto / IndexedDB is restricted (e.g., insecure HTTP dev)
  }
  try {
    localStorage.setItem(FALLBACK_PASS_LS_KEY, btoa(unescape(encodeURIComponent(passphrase))));
  } catch {
    // Ignore
  }
}

export async function loadLocalSyncPassphrase(): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof indexedDB !== 'undefined') {
      const db = await openDeviceVault();
      try {
        const key = await vaultGet<CryptoKey>(db, VAULT_KEY_ID);
        const record = await vaultGet<{ iv: number[]; cipher: number[] }>(db, VAULT_PASS_ID);
        if (key && record && Array.isArray(record.iv) && Array.isArray(record.cipher)) {
          const plainBuf = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: new Uint8Array(record.iv) as BufferSource },
            key,
            new Uint8Array(record.cipher) as BufferSource
          );
          return new TextDecoder().decode(plainBuf);
        }
      } finally {
        db.close();
      }
    }
  } catch {
    // Try fallback below
  }
  try {
    const raw = localStorage.getItem(FALLBACK_PASS_LS_KEY);
    if (raw) return decodeURIComponent(escape(atob(raw)));
  } catch {
    // Ignore
  }
  return '';
}

export async function clearLocalSyncPassphrase(): Promise<void> {
  try {
    if (typeof indexedDB !== 'undefined') {
      const db = await openDeviceVault();
      try {
        await vaultDelete(db, VAULT_PASS_ID);
      } finally {
        db.close();
      }
    }
  } catch {
    // Ignore
  }
  try {
    localStorage.removeItem(FALLBACK_PASS_LS_KEY);
  } catch {
    // Ignore
  }
}

// ============================================================================
// FULL SNAPSHOT EXPORT & TOMBSTONE-AWARE BIDIRECTIONAL MERGE
// ============================================================================
export interface UserBackupPayload {
  schemaVersion: 2;
  exportedAt: string;
  notes: PersonalNote[];
  highlights: HighlightRecord[];
  bookmarks: BookmarkRecord[];
  customTopics: BiblicalTopic[];
  customConnections: ScriptureConnection[];
  customTimelineEvents: BiblicalEvent[];
  libraryDocuments: LibraryDocument[];
  devotionalProgress: DevotionalProgressRecord[];
  customTranslations?: CustomTranslationRecord[];
  kv?: KeyValueRecord[];
  preferences?: Record<string, string>;
  tombstones?: SyncTombstones;
}

const PREF_KEYS = [
  'scriptura.book',
  'scriptura.chapter',
  'scriptura.verse',
  'scriptura.trans',
  'scriptura.parTrans',
  'scriptura.fontSize',
  'scriptura.serif',
  'scriptura.aiConfig',
  'scriptura.driveState',
  'scriptura.highlightLegend',
  'color-scheme',
];

export function filterExportableKv(rows: KeyValueRecord[]): KeyValueRecord[] {
  return rows.filter((r) => !LOCAL_ONLY_KV_KEYS.has(r.key));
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
    customTranslations,
    rawKv,
    tombstones,
  ] = await Promise.all([
    userDb.notes.toArray(),
    userDb.highlights.toArray(),
    userDb.bookmarks.toArray(),
    userDb.customTopics.toArray(),
    userDb.customConnections.toArray(),
    userDb.customTimelineEvents.toArray(),
    userDb.libraryDocuments.toArray(),
    userDb.devotionalProgress.toArray(),
    userDb.customTranslations.toArray(),
    userDb.kv.toArray(),
    getLocalTombstones(),
  ]);

  const kv = filterExportableKv(rawKv);

  const preferences: Record<string, string> = {};
  try {
    for (const k of PREF_KEYS) {
      const val = localStorage.getItem(k);
      if (val !== null) preferences[k] = val;
    }
  } catch {
    // Ignore storage errors in non-browser test environments
  }

  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    notes,
    highlights,
    bookmarks,
    customTopics,
    customConnections,
    customTimelineEvents,
    libraryDocuments,
    devotionalProgress,
    customTranslations,
    kv,
    preferences,
    tombstones: pruneTombstones(tombstones),
  };
}

function parseMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export interface TableMergePlan<T> {
  toPut: T[];
  toDeleteIds: string[];
  mergedTombstones: Record<string, string>;
}

/**
 * Pure CRDT-style bidirectional merge planner with deletion tombstones.
 * - Deletions propagate cleanly (tombstone >= record timestamp deletes & blocks resurrection).
 * - Re-creating or editing a record AFTER a tombstone (record timestamp > tombstone) revives it cleanly.
 * - Concurrent edits pick the newer timestamp.
 */
export function computeTableSyncMerge<T>(
  localItems: T[],
  remoteItems: T[],
  getId: (item: T) => string,
  getTimestamp: (item: T) => string | undefined,
  localTombstones: Record<string, string> = {},
  remoteTombstones: Record<string, string> = {},
  remoteFallbackIso = '1970-01-01T00:00:00.000Z'
): TableMergePlan<T> {
  const localById = new Map<string, T>();
  for (const item of localItems) localById.set(getId(item), item);

  const remoteById = new Map<string, T>();
  for (const item of remoteItems) remoteById.set(getId(item), item);

  // 1. Combine tombstones keeping the newest deletion timestamp per record ID
  const mergedTombstones: Record<string, string> = { ...localTombstones };
  for (const [id, rDel] of Object.entries(remoteTombstones)) {
    if (!mergedTombstones[id] || parseMs(rDel) > parseMs(mergedTombstones[id])) {
      mergedTombstones[id] = rDel;
    }
  }

  const allIds = new Set<string>([
    ...localById.keys(),
    ...remoteById.keys(),
    ...Object.keys(mergedTombstones),
  ]);

  const toPut: T[] = [];
  const toDeleteIds: string[] = [];

  for (const id of allIds) {
    const localItem = localById.get(id);
    const remoteItem = remoteById.get(id);
    const delIso = mergedTombstones[id];
    const delMs = parseMs(delIso);

    const localMs = localItem ? parseMs(getTimestamp(localItem)) : -1;
    const remoteRawTs = remoteItem ? getTimestamp(remoteItem) : undefined;
    const remoteMs = remoteItem ? parseMs(remoteRawTs || remoteFallbackIso) : -1;

    // Determine whether the latest live version (local or remote) is strictly newer than any tombstone
    const newestLiveMs = Math.max(localMs, remoteMs);

    if (delIso && delMs >= newestLiveMs) {
      // Deletion wins! Delete locally if present, and NEVER re-insert remote item.
      if (localItem) toDeleteIds.push(id);
      continue;
    }

    if (delIso && newestLiveMs > delMs) {
      // Record was re-created or edited AFTER the tombstone -> supersede tombstone
      delete mergedTombstones[id];
    }

    if (remoteItem) {
      if (!localItem) {
        toPut.push(remoteItem);
      } else if (remoteMs > localMs) {
        toPut.push(remoteItem);
      }
    }
  }

  return { toPut, toDeleteIds, mergedTombstones };
}

export async function mergeUserSnapshot(payload: UserBackupPayload): Promise<{
  mergedNotes: number;
  mergedTopics: number;
  mergedTranslations: number;
  mergedDocs: number;
  deletedCount: number;
  totalApplied: number;
}> {
  let mergedNotes = 0;
  let mergedTopics = 0;
  let mergedTranslations = 0;
  let mergedDocs = 0;
  let deletedCount = 0;
  let totalApplied = 0;

  const localTombstones = await getLocalTombstones();
  const remoteTombstones = payload.tombstones || {};
  const fallbackIso = payload.exportedAt || '1970-01-01T00:00:00.000Z';
  const nextTombstones: SyncTombstones = {};

  await runWithoutMutationTracking(async () => {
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
        userDb.customTranslations,
        userDb.kv,
      ],
      async () => {
        // 1. Notes
        const notesPlan = computeTableSyncMerge(
          await userDb.notes.toArray(),
          payload.notes || [],
          (n) => n.id,
          (n) => n.updatedAt || n.createdAt,
          localTombstones.notes,
          remoteTombstones.notes,
          fallbackIso
        );
        if (notesPlan.toPut.length) {
          await userDb.notes.bulkPut(notesPlan.toPut);
          mergedNotes = notesPlan.toPut.length;
          totalApplied += notesPlan.toPut.length;
        }
        if (notesPlan.toDeleteIds.length) {
          await userDb.notes.bulkDelete(notesPlan.toDeleteIds);
          deletedCount += notesPlan.toDeleteIds.length;
          totalApplied += notesPlan.toDeleteIds.length;
        }
        if (Object.keys(notesPlan.mergedTombstones).length) nextTombstones.notes = notesPlan.mergedTombstones;

        // 2. Highlights
        const hlPlan = computeTableSyncMerge(
          await userDb.highlights.toArray(),
          payload.highlights || [],
          (h) => h.canonicalId,
          (h) => h.updatedAt,
          localTombstones.highlights,
          remoteTombstones.highlights,
          fallbackIso
        );
        if (hlPlan.toPut.length) {
          await userDb.highlights.bulkPut(hlPlan.toPut);
          totalApplied += hlPlan.toPut.length;
        }
        if (hlPlan.toDeleteIds.length) {
          await userDb.highlights.bulkDelete(hlPlan.toDeleteIds);
          deletedCount += hlPlan.toDeleteIds.length;
          totalApplied += hlPlan.toDeleteIds.length;
        }
        if (Object.keys(hlPlan.mergedTombstones).length) nextTombstones.highlights = hlPlan.mergedTombstones;

        // 3. Bookmarks
        const bmPlan = computeTableSyncMerge(
          await userDb.bookmarks.toArray(),
          payload.bookmarks || [],
          (b) => b.canonicalId,
          (b) => b.createdAt,
          localTombstones.bookmarks,
          remoteTombstones.bookmarks,
          fallbackIso
        );
        if (bmPlan.toPut.length) {
          await userDb.bookmarks.bulkPut(bmPlan.toPut);
          totalApplied += bmPlan.toPut.length;
        }
        if (bmPlan.toDeleteIds.length) {
          await userDb.bookmarks.bulkDelete(bmPlan.toDeleteIds);
          deletedCount += bmPlan.toDeleteIds.length;
          totalApplied += bmPlan.toDeleteIds.length;
        }
        if (Object.keys(bmPlan.mergedTombstones).length) nextTombstones.bookmarks = bmPlan.mergedTombstones;

        // 4. Custom Topics
        const topicsPlan = computeTableSyncMerge(
          await userDb.customTopics.toArray(),
          payload.customTopics || [],
          (t) => t.id,
          () => undefined,
          localTombstones.customTopics,
          remoteTombstones.customTopics,
          fallbackIso
        );
        if (topicsPlan.toPut.length) {
          await userDb.customTopics.bulkPut(topicsPlan.toPut);
          mergedTopics = topicsPlan.toPut.length;
          totalApplied += topicsPlan.toPut.length;
        }
        if (topicsPlan.toDeleteIds.length) {
          await userDb.customTopics.bulkDelete(topicsPlan.toDeleteIds);
          deletedCount += topicsPlan.toDeleteIds.length;
          totalApplied += topicsPlan.toDeleteIds.length;
        }
        if (Object.keys(topicsPlan.mergedTombstones).length) nextTombstones.customTopics = topicsPlan.mergedTombstones;

        // 5. Custom Connections
        const connPlan = computeTableSyncMerge(
          await userDb.customConnections.toArray(),
          payload.customConnections || [],
          (c) => c.id,
          () => undefined,
          localTombstones.customConnections,
          remoteTombstones.customConnections,
          fallbackIso
        );
        if (connPlan.toPut.length) {
          await userDb.customConnections.bulkPut(connPlan.toPut);
          totalApplied += connPlan.toPut.length;
        }
        if (connPlan.toDeleteIds.length) {
          await userDb.customConnections.bulkDelete(connPlan.toDeleteIds);
          deletedCount += connPlan.toDeleteIds.length;
          totalApplied += connPlan.toDeleteIds.length;
        }
        if (Object.keys(connPlan.mergedTombstones).length) nextTombstones.customConnections = connPlan.mergedTombstones;

        // 6. Custom Timeline Events
        const evPlan = computeTableSyncMerge(
          await userDb.customTimelineEvents.toArray(),
          payload.customTimelineEvents || [],
          (e) => e.id,
          () => undefined,
          localTombstones.customTimelineEvents,
          remoteTombstones.customTimelineEvents,
          fallbackIso
        );
        if (evPlan.toPut.length) {
          await userDb.customTimelineEvents.bulkPut(evPlan.toPut);
          totalApplied += evPlan.toPut.length;
        }
        if (evPlan.toDeleteIds.length) {
          await userDb.customTimelineEvents.bulkDelete(evPlan.toDeleteIds);
          deletedCount += evPlan.toDeleteIds.length;
          totalApplied += evPlan.toDeleteIds.length;
        }
        if (Object.keys(evPlan.mergedTombstones).length) nextTombstones.customTimelineEvents = evPlan.mergedTombstones;

        // 7. Library Documents
        const docsPlan = computeTableSyncMerge(
          await userDb.libraryDocuments.toArray(),
          payload.libraryDocuments || [],
          (d) => d.id,
          (d) => d.createdAt,
          localTombstones.libraryDocuments,
          remoteTombstones.libraryDocuments,
          fallbackIso
        );
        if (docsPlan.toPut.length) {
          await userDb.libraryDocuments.bulkPut(docsPlan.toPut);
          mergedDocs = docsPlan.toPut.length;
          totalApplied += docsPlan.toPut.length;
        }
        if (docsPlan.toDeleteIds.length) {
          await userDb.libraryDocuments.bulkDelete(docsPlan.toDeleteIds);
          deletedCount += docsPlan.toDeleteIds.length;
          totalApplied += docsPlan.toDeleteIds.length;
        }
        if (Object.keys(docsPlan.mergedTombstones).length) nextTombstones.libraryDocuments = docsPlan.mergedTombstones;

        // 8. Devotional Progress
        const devPlan = computeTableSyncMerge(
          await userDb.devotionalProgress.toArray(),
          payload.devotionalProgress || [],
          (d) => d.key,
          (d) => d.completedAt,
          localTombstones.devotionalProgress,
          remoteTombstones.devotionalProgress,
          fallbackIso
        );
        if (devPlan.toPut.length) {
          await userDb.devotionalProgress.bulkPut(devPlan.toPut);
          totalApplied += devPlan.toPut.length;
        }
        if (devPlan.toDeleteIds.length) {
          await userDb.devotionalProgress.bulkDelete(devPlan.toDeleteIds);
          deletedCount += devPlan.toDeleteIds.length;
          totalApplied += devPlan.toDeleteIds.length;
        }
        if (Object.keys(devPlan.mergedTombstones).length) nextTombstones.devotionalProgress = devPlan.mergedTombstones;

        // 9. Custom Bible Translations
        const transPlan = computeTableSyncMerge(
          await userDb.customTranslations.toArray(),
          payload.customTranslations || [],
          (ct) => ct.code,
          (ct) => ct.importedAt,
          localTombstones.customTranslations,
          remoteTombstones.customTranslations,
          fallbackIso
        );
        if (transPlan.toPut.length) {
          await userDb.customTranslations.bulkPut(transPlan.toPut);
          mergedTranslations = transPlan.toPut.length;
          totalApplied += transPlan.toPut.length;
        }
        if (transPlan.toDeleteIds.length) {
          await userDb.customTranslations.bulkDelete(transPlan.toDeleteIds);
          deletedCount += transPlan.toDeleteIds.length;
          totalApplied += transPlan.toDeleteIds.length;
        }
        if (Object.keys(transPlan.mergedTombstones).length) nextTombstones.customTranslations = transPlan.mergedTombstones;

        // 10. Exportable KV entries (never overwrite local-only secrets or tombstones)
        const safeKv = filterExportableKv(payload.kv || []);
        if (safeKv.length) await userDb.kv.bulkPut(safeKv);

        // Persist merged tombstones inside the same transaction
        const pruned = pruneTombstones(nextTombstones);
        await userDb.kv.put({ key: TOMBSTONES_KV_KEY, value: JSON.stringify(pruned) });
        persistTombstones(pruned, false);
      }
    );
  });

  // Merge non-device-specific preferences cleanly (avoid overwriting local driveState flags like autoSync/rememberPassphrase)
  if (payload.preferences) {
    try {
      for (const [k, v] of Object.entries(payload.preferences)) {
        if (k === 'scriptura.driveState') continue;
        if (PREF_KEYS.includes(k)) localStorage.setItem(k, v);
      }
    } catch {
      // Non-critical
    }
  }

  return { mergedNotes, mergedTopics, mergedTranslations, mergedDocs, deletedCount, totalApplied };
}
