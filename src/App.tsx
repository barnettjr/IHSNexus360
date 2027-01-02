import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  FolderKanban,
  Hash,
  Highlighter,
  Languages,
  Layers,
  Loader2,
  MapPin,
  Menu,
  Mic,
  Network,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  StickyNote,
  Sun,
  Users,
  X,
  XCircle,
  BookMarked,
} from 'lucide-react';
import type {
  AppJob,
  AppJobKind,
  BiblicalEvent,
  BiblicalTopic,
  ColorSchemePreference,
  CommentaryEntry,
  DailyDevotional,
  DriveSyncRuntimeStatus,
  GoogleDriveSyncState,
  LibraryDocument,
  LocalAIConfig,
  LocalAIResponse,
  PersonalNote,
  SidebarSection,
  StudySectionDeepLink,
  StudySectionTab,
} from './types/models';
import { BOOK_CHRONOLOGY, BOOKS, extractScriptureReferences, formatCanonicalRef, parseCanonicalId } from './data/books';
import { loadHighlightLegend, saveHighlightLegend, type HighlightColorKey } from './data/highlights';
import { loadBibleTranslation, loadTopics } from './engines/dataLoader';
import { askLocalStudyAssistant, generateFullVerseStudySynthesis } from './engines/localAIEngine';
import { ingestLocalBrowserDocument } from './engines/searchAndOcrEngine';
import { matchRelevantTopicsForDocument } from './engines/searchRanking';
import { buildLocalTopicConnections, findMatchingTopic } from './engines/topicChainEngine';
import {
  DriveAuthRequiredError,
  disconnectPersonalGoogleDrive,
  hasActiveDriveToken,
  requestPersonalGoogleDriveToken,
  syncWithPersonalGoogleDrive,
} from './engines/cryptoAndDriveSync';
import {
  clearLocalSyncPassphrase,
  getLocalTombstones,
  loadLocalSyncPassphrase,
  notifyPreferenceMutation,
  runWithoutMutationTracking,
  saveLocalSyncPassphrase,
  subscribeToUserDataMutations,
  userDb,
} from './db/storage';
import { BibleWorkspace } from './components/BibleWorkspace';
import { BookmarksHighlightsView } from './components/BookmarksHighlightsView';
import { KnowledgeGraphWorkspace } from './components/KnowledgeGraphWorkspace';
import { StudySectionsWorkspace } from './components/StudySectionsWorkspace';
import {
  DevotionalsView,
  DiscoverSearchView,
  JobsView,
  PersonalNotesView,
  ResearchLibraryView,
  SermonsView,
  StudyAssistantView,
  WordStudiesView,
} from './components/SecondaryWorkspaces';
import {
  PeopleView,
  PlacesView,
  SettingsView,
  TimelineView,
  TopicsView,
} from './components/KnowledgeAndEncyclopedia';

type JobWorkFn = (jobId: string, onProgress: (pct: number, msg: string) => void) => Promise<{
  ok: boolean;
  summary: string;
  targetId?: string;
}>;

const DEFAULT_AI_CONFIG: LocalAIConfig = {
  enabled: true,
  provider: 'deterministic',
  endpoint: 'http://127.0.0.1:11434',
  model: 'gemma3:4b',
  webgpuModel: 'gemma-2-2b-it-q4f16_1-MLC',
};

function loadSaved<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeRandomId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // fallback
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function App() {
  const [section, setSection] = useState<SidebarSection>('bible');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [mobileDeepLink, setMobileDeepLink] = useState<boolean>(false);
  const [activeBookId, setActiveBookId] = useState<string>(() => loadSaved('scriptura.book', 'ROM'));
  const [activeChapter, setActiveChapter] = useState<number>(() => loadSaved('scriptura.chapter', 10));
  const [selectedVerseId, setSelectedVerseId] = useState<string>(() => loadSaved('scriptura.verse', 'ROM.10.13'));
  const [primaryTranslation, setPrimaryTranslation] = useState<string>(() => loadSaved('scriptura.trans', 'KJV'));
  const [parallelTranslation, setParallelTranslation] = useState<string | null>(() => loadSaved('scriptura.parTrans', null));
  const [availableTranslations, setAvailableTranslations] = useState<string[]>(['KJV', 'BSB', 'WEB', 'ASV', 'LSV']);
  const [fontSize, setFontSize] = useState<number>(() => loadSaved('scriptura.fontSize', 16.5));
  const [useSerif, setUseSerif] = useState<boolean>(() => loadSaved('scriptura.serif', true));
  const [inspectorTab, setInspectorTab] = useState<'context' | 'commentary' | 'notes' | 'lexicon' | 'study'>('context');

  const [colorScheme, setColorScheme] = useState<ColorSchemePreference>(() => {
    const s = localStorage.getItem('color-scheme');
    return s === 'light' || s === 'dark' ? s : 'system';
  });

  const [aiConfig, setAiConfig] = useState<LocalAIConfig>(() => loadSaved('scriptura.aiConfig', DEFAULT_AI_CONFIG));
  const [driveState, setDriveState] = useState<GoogleDriveSyncState>(() => {
    const saved = loadSaved<Partial<GoogleDriveSyncState>>('scriptura.driveState', {});
    const isMigratingLegacy = saved.rememberPassphrase === undefined;
    return {
      clientId: saved.clientId || '',
      connectedEmail: saved.connectedEmail || null,
      lastSyncedAt: saved.lastSyncedAt || null,
      // Default active auto-sync ON for newly connected & upgraded users (user can toggle anytime)
      autoSync: isMigratingLegacy ? true : Boolean(saved.autoSync),
      hasPassphrase: Boolean(saved.hasPassphrase),
      rememberPassphrase: saved.rememberPassphrase ?? true,
      lastRemoteModifiedTime: saved.lastRemoteModifiedTime || null,
    };
  });
  const [passphrase, setPassphrase] = useState<string>('');
  const [passphraseHydrated, setPassphraseHydrated] = useState<boolean>(false);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => loadSaved('scriptura.pendingSyncCount', 0));
  const [driveSyncStatus, setDriveSyncStatus] = useState<DriveSyncRuntimeStatus>(() =>
    loadSaved<Partial<GoogleDriveSyncState>>('scriptura.driveState', {}).connectedEmail ? 'idle' : 'disconnected'
  );
  const [driveSyncMessage, setDriveSyncMessage] = useState<string>('');

  // Live refs for zero-stale-closure background auto-sync timers & event listeners
  const driveStateRef = useRef(driveState);
  driveStateRef.current = driveState;
  const passphraseRef = useRef(passphrase);
  passphraseRef.current = passphrase;
  const pendingSyncCountRef = useRef(pendingSyncCount);
  pendingSyncCountRef.current = pendingSyncCount;
  const syncInFlightRef = useRef<boolean>(false);
  const resyncRequestedRef = useRef<boolean>(false);
  const syncDebounceTimerRef = useRef<number | null>(null);
  const lastPullCheckMsRef = useRef<number>(0);

  // Shared loaded data
  const [topics, setTopics] = useState<BiblicalTopic[]>([]);
  const [notes, setNotes] = useState<PersonalNote[]>([]);
  const [libraryDocs, setLibraryDocs] = useState<LibraryDocument[]>([]);
  const [assistantResponses, setAssistantResponses] = useState<LocalAIResponse[]>([]);

  // Active item selections across tabs
  const [selectedTopicId, setSelectedTopicId] = useState<string>('t-faith');
  const [selectedPersonId, setSelectedPersonId] = useState<string>('');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string>('');
  const [selectedStrongs, setSelectedStrongs] = useState<string>('G2962');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [selectedLibraryDocId, setSelectedLibraryDocId] = useState<string | null>(null);
  const [highlightLegend, setHighlightLegend] = useState<Record<HighlightColorKey, string>>(() => loadHighlightLegend());

  const handleUpdateHighlightLegend = useCallback((next: Record<HighlightColorKey, string>) => {
    setHighlightLegend(next);
    saveHighlightLegend(next);
    notifyPreferenceMutation('scriptura.highlightLegend');
  }, []);
  const [selectedSermonId, setSelectedSermonId] = useState<string>('');
  const [selectedTimelineEventId, setSelectedTimelineEventId] = useState<string>('ev-creation');
  const [timelineJumpTarget, setTimelineJumpTarget] = useState<{
    year: number;
    syncId?: string;
    eventId?: string;
    nonce: number;
  } | null>(null);
  const [studySectionDeepLink, setStudySectionDeepLink] = useState<StudySectionDeepLink | null>(null);

  const openTimelineAtYear = useCallback((year: number, syncId?: string) => {
    setTimelineJumpTarget({ year, syncId, nonce: Date.now() + Math.random() });
    setSection('timeline');
  }, []);

  const openStudySection = useCallback((tab: StudySectionTab, itemId?: string, query?: string) => {
    setStudySectionDeepLink({ tab, itemId, query, nonce: Date.now() + Math.random() });
    setMobileDeepLink(Boolean(itemId));
    setSection('studySections');
  }, []);

  // Sequential FIFO Background Job Queue (pure imperative queue ref — zero side effects inside setState!)
  const [jobs, setJobs] = useState<AppJob[]>([]);
  const [jobToast, setJobToast] = useState<AppJob | null>(null);
  const jobQueueRef = useRef<Array<{ id: string; work: JobWorkFn; job: AppJob }>>([]);
  const cancelledJobIdsRef = useRef<Set<string>>(new Set());
  const workerBusyRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);

  // Sync global text scale across ALL sections, insight panels, and study cards!
  useEffect(() => {
    const scale = Math.round((fontSize / 16) * 1000) / 1000;
    document.documentElement.style.setProperty('--app-font-size', `${fontSize}px`);
    document.documentElement.style.setProperty('--app-font-scale', String(scale));
  }, [fontSize]);

  // Persist reading position & preferences
  useEffect(() => {
    localStorage.setItem('scriptura.book', JSON.stringify(activeBookId));
    localStorage.setItem('scriptura.chapter', JSON.stringify(activeChapter));
    localStorage.setItem('scriptura.verse', JSON.stringify(selectedVerseId));
    localStorage.setItem('scriptura.trans', JSON.stringify(primaryTranslation));
    localStorage.setItem('scriptura.parTrans', JSON.stringify(parallelTranslation));
    localStorage.setItem('scriptura.fontSize', JSON.stringify(fontSize));
    localStorage.setItem('scriptura.serif', JSON.stringify(useSerif));
  }, [activeBookId, activeChapter, selectedVerseId, primaryTranslation, parallelTranslation, fontSize, useSerif]);

  useEffect(() => {
    localStorage.setItem('scriptura.aiConfig', JSON.stringify(aiConfig));
  }, [aiConfig]);

  useEffect(() => {
    localStorage.setItem('scriptura.driveState', JSON.stringify(driveState));
  }, [driveState]);

  useEffect(() => {
    localStorage.setItem('scriptura.pendingSyncCount', JSON.stringify(pendingSyncCount));
  }, [pendingSyncCount]);

  // Restore saved device-local E2EE passphrase on app startup so user never has to re-enter it every session!
  useEffect(() => {
    let alive = true;
    (async () => {
      if (driveStateRef.current.rememberPassphrase !== false) {
        const saved = await loadLocalSyncPassphrase();
        if (alive && saved) {
          setPassphrase(saved);
          passphraseRef.current = saved;
          setDriveState((prev) => (prev.hasPassphrase ? prev : { ...prev, hasPassphrase: saved.length >= 6 }));
        }
      }
      if (alive) setPassphraseHydrated(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const handleUpdatePassphrase = useCallback((next: string) => {
    setPassphrase(next);
    passphraseRef.current = next;
    setDriveState((prev) => ({ ...prev, hasPassphrase: next.length >= 6 }));
    if (driveStateRef.current.rememberPassphrase !== false) {
      saveLocalSyncPassphrase(next).catch(() => {});
    }
  }, []);

  const handleToggleRememberPassphrase = useCallback((remember: boolean) => {
    setDriveState((prev) => ({ ...prev, rememberPassphrase: remember }));
    if (remember) {
      if (passphraseRef.current) saveLocalSyncPassphrase(passphraseRef.current).catch(() => {});
    } else {
      clearLocalSyncPassphrase().catch(() => {});
    }
  }, []);

  // Apply color-scheme <meta> (Modern Web Guidance)
  const applyColorScheme = (pref: ColorSchemePreference) => {
    setColorScheme(pref);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (pref === 'system') {
      localStorage.removeItem('color-scheme');
      if (meta) meta.setAttribute('content', 'light dark');
    } else {
      localStorage.setItem('color-scheme', pref);
      if (meta) meta.setAttribute('content', pref);
    }
  };

  // Load initial local data (KJV + Topics + IndexedDB notes/docs/custom translations)
  const reloadUserData = useCallback(async () => {
    const [loadedTopics, loadedNotes, loadedDocs, customTrans] = await Promise.all([
      loadTopics(),
      userDb.notes.orderBy('updatedAt').reverse().toArray(),
      userDb.libraryDocuments.orderBy('createdAt').reverse().toArray(),
      userDb.customTranslations.toArray(),
    ]);
    setTopics(loadedTopics);
    setNotes(loadedNotes);
    setLibraryDocs(loadedDocs);
    const codes = ['KJV', 'BSB', 'WEB', 'ASV', 'LSV', ...customTrans.map((c) => c.code)];
    setAvailableTranslations(Array.from(new Set(codes)));

    // Seed a helpful starter note ONLY on first visit (never resurrect if user previously deleted it!)
    if (loadedNotes.length === 0) {
      const tombstones = await getLocalTombstones();
      if (!tombstones.notes?.['note-welcome']) {
        const starter: PersonalNote = {
          id: 'note-welcome',
          title: 'The Prologue of John & Genesis Creation',
          folder: 'Gospel of John',
          content:
            '# In the Beginning\n\nCompare Genesis 1:1 with John 1:1 and Colossians 1:16.\n\n> "In the beginning was the Word, and the Word was with God, and the Word was God."\n\n- Notice how **Genesis 1:1** opens creation and **John 1:1** echoes the exact phrase for the eternal *Logos* (`G3056`).\n- Also see Romans 10:13 for calling on the name of the Lord (`G2962` *kyrios*).',
          tags: ['Creation', 'Logos'],
          linkedRefs: ['GEN.1.1', 'JHN.1.1', 'COL.1.16', 'ROM.10.13'],
          linkedTopicIds: ['t-creation', 't-faith'],
          linkedEntityIds: [],
          revision: 1,
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        };
        await runWithoutMutationTracking(() => userDb.notes.put(starter));
        setNotes([starter]);
        setSelectedNoteId(starter.id);
      }
    }
  }, []);

  useEffect(() => {
    loadBibleTranslation(primaryTranslation);
    reloadUserData();
  }, [primaryTranslation, reloadUserData]);

  // Sequential FIFO Job Queue Processor (100% mobile-safe — never calls new Notification synchronously inside setState!)
  const triggerJobCompletionToast = useCallback((finished: AppJob) => {
    setJobToast(finished);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setJobToast((cur) => (cur?.id === finished.id ? null : cur));
    }, 7000);

    try {
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        const title = finished.status === 'completed' ? 'IHS Nexus 360 Job Complete' : 'IHS Nexus 360 Job Failed';
        const body = `${finished.title} — ${finished.statusMessage}`;
        try {
          new Notification(title, { body });
        } catch {
          // Android Chrome & iOS Safari PWA require ServiceWorkerRegistration.showNotification
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.ready
              .then((reg) => reg.showNotification(title, { body }))
              .catch(() => {});
          }
        }
      }
    } catch {
      // Ignore notification errors on restricted mobile browsers
    }
  }, []);

  const drainJobQueue = useCallback(() => {
    if (workerBusyRef.current) return;
    while (jobQueueRef.current.length > 0) {
      const nextItem = jobQueueRef.current.shift()!;
      if (cancelledJobIdsRef.current.has(nextItem.id)) {
        cancelledJobIdsRef.current.delete(nextItem.id);
        continue;
      }

      workerBusyRef.current = true;
      const startedAt = Date.now();
      setJobs((curr) =>
        curr.map((j) =>
          j.id === nextItem.id
            ? { ...j, status: 'running', startedAt, progress: 0.15, statusMessage: 'Starting...' }
            : j
        )
      );

      (async () => {
        let finishedJob: AppJob;
        try {
          // Stall-aware failsafe: resets every time progress ticks (prevents killing active WebGPU downloads/streaming or large PDF OCR)
          const outcome = await new Promise<{ ok: boolean; summary: string; targetId?: string }>((resolve, reject) => {
            let done = false;
            let stallTimer: number | undefined;
            const armStallTimer = () => {
              if (done) return;
              if (stallTimer !== undefined) window.clearTimeout(stallTimer);
              stallTimer = window.setTimeout(() => {
                if (done) return;
                done = true;
                reject(new Error('Job stalled with no progress for 3 minutes. Check your Local AI setting or use Deterministic Mode on mobile.'));
              }, 180000);
            };
            armStallTimer();
            nextItem
              .work(nextItem.id, (pct, msg) => {
                armStallTimer();
                setJobs((curr) =>
                  curr.map((j) =>
                    j.id === nextItem.id
                      ? { ...j, progress: Math.min(0.99, Math.max(0.05, pct)), statusMessage: msg }
                      : j
                  )
                );
              })
              .then(
                (res) => {
                  if (done) return;
                  done = true;
                  if (stallTimer !== undefined) window.clearTimeout(stallTimer);
                  resolve(res);
                },
                (err) => {
                  if (done) return;
                  done = true;
                  if (stallTimer !== undefined) window.clearTimeout(stallTimer);
                  reject(err);
                }
              );
          });

          finishedJob = {
            ...nextItem.job,
            status: outcome.ok ? 'completed' : 'failed',
            startedAt,
            finishedAt: Date.now(),
            progress: 1,
            statusMessage: outcome.summary,
            resultTargetId: outcome.targetId,
          };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          finishedJob = {
            ...nextItem.job,
            status: 'failed',
            startedAt,
            finishedAt: Date.now(),
            progress: 1,
            statusMessage: errMsg,
          };
        }

        setJobs((curr) => curr.map((j) => (j.id === nextItem.id ? finishedJob : j)));
        triggerJobCompletionToast(finishedJob);
        workerBusyRef.current = false;
        window.setTimeout(() => drainJobQueue(), 0);
      })();
      return;
    }
  }, [triggerJobCompletionToast]);

  const enqueueJob = useCallback(
    (kind: AppJobKind, title: string, initialMessage: string, resultSection: SidebarSection, work: JobWorkFn) => {
      try {
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
          const maybePromise = Notification.requestPermission();
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        }
      } catch {
        // Ignore on mobile browsers that disallow non-gesture Notification requests
      }

      const id = safeRandomId('job');
      const newJob: AppJob = {
        id,
        kind,
        title,
        status: 'queued',
        progress: 0,
        statusMessage: initialMessage,
        createdAt: Date.now(),
        resultSection,
      };
      jobQueueRef.current.push({ id, work, job: newJob });
      setJobs((prev) => [newJob, ...prev]);
      window.setTimeout(() => drainJobQueue(), 0);
    },
    [drainJobQueue]
  );

  // Navigation helpers
  const navigateToVerse = useCallback((canonicalId: string) => {
    const parsed = parseCanonicalId(canonicalId);
    if (!parsed) return;
    setActiveBookId(parsed.bookId);
    setActiveChapter(parsed.chapter);
    setSelectedVerseId(canonicalId);
    setSection('bible');
  }, []);

  const handleGenerateFullStudySynthesis = (verseId: string) => {
    const refLabel = formatCanonicalRef(verseId);
    enqueueJob(
      'studySynthesis',
      `Full Study Synthesis: ${refLabel}`,
      'Queued for synthesis across linked Scriptures, Topics, Commentaries, Notes & Lexicon...',
      'assistant',
      async (_jobId, onProgress) => {
        const res = await generateFullVerseStudySynthesis(verseId, primaryTranslation, aiConfig, onProgress);
        setAssistantResponses((prev) => [res, ...prev]);
        return {
          ok: true,
          summary: `Completed structured study for ${refLabel} (${res.sections.length} sections, ${res.citedRefs.length} cited verses).`,
          targetId: verseId,
        };
      }
    );
  };

  const handleAskAssistant = (question: string, entireAppScope: boolean) => {
    const shortQ = question.length > 48 ? `${question.slice(0, 48)}…` : question;
    enqueueJob(
      'studyAssistant',
      `Study: ${shortQ}`,
      'Queued for Local Study Assistant...',
      'assistant',
      async (_jobId, onProgress) => {
        const res = await askLocalStudyAssistant(
          question,
          selectedVerseId,
          primaryTranslation,
          aiConfig,
          entireAppScope,
          onProgress
        );
        setAssistantResponses((prev) => [res, ...prev]);
        return {
          ok: true,
          summary: `Completed study response (${res.sections.length} sections, ${res.citedRefs.length} citations).`,
        };
      }
    );
  };

  const handleQueueLibraryFiles = (files: FileList) => {
    Array.from(files).forEach((file) => {
      enqueueJob(
        'documentOCR',
        `OCR & Index: ${file.name}`,
        'Queued for local text extraction & in-browser OCR...',
        'library',
        async (_jobId, onProgress) => {
          const doc = await ingestLocalBrowserDocument(file, onProgress);
          await reloadUserData();
          setSelectedLibraryDocId(doc.id);
          return {
            ok: true,
            summary: `Indexed ${doc.pageCount}p${doc.ocrUsed ? ' (Local OCR)' : ''} · ${doc.linkedRefs.length} Bible refs linked.`,
            targetId: doc.id,
          };
        }
      );
    });
  };

  // Core single-flight Google Drive E2EE sync runner (supports silent active background sync & manual/interactive sync)
  const runDriveSync = useCallback(
    async (opts: { interactive: boolean; forceUpload?: boolean }): Promise<{ ok: boolean; message: string }> => {
      const st = driveStateRef.current;
      const pass = passphraseRef.current;

      if (!st.clientId.trim() || !st.connectedEmail) {
        setDriveSyncStatus('disconnected');
        return { ok: false, message: 'Google Drive is not connected.' };
      }
      if (!pass || pass.length < 6) {
        const msg = 'Enter your 6+ char encryption passphrase in Settings to sync.';
        setDriveSyncStatus('error');
        setDriveSyncMessage(msg);
        return { ok: false, message: msg };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const msg =
          pendingSyncCountRef.current > 0
            ? `Offline · ${pendingSyncCountRef.current} change(s) queued locally`
            : 'Offline · Waiting for network';
        setDriveSyncStatus('offline');
        setDriveSyncMessage(msg);
        return { ok: false, message: msg };
      }
      if (syncInFlightRef.current) {
        resyncRequestedRef.current = true;
        return { ok: true, message: 'Sync already in progress; queued follow-up sync.' };
      }

      if (syncDebounceTimerRef.current) {
        window.clearTimeout(syncDebounceTimerRef.current);
        syncDebounceTimerRef.current = null;
      }

      syncInFlightRef.current = true;
      setDriveSyncStatus('syncing');
      setDriveSyncMessage('Encrypting & syncing with Google Drive...');
      const pendingAtStart = pendingSyncCountRef.current;
      let succeeded = false;

      try {
        const res = await syncWithPersonalGoogleDrive(st.clientId, pass, {
          interactive: opts.interactive,
          loginHint: st.connectedEmail,
          hasLocalChanges: Boolean(opts.forceUpload || pendingAtStart > 0),
          lastRemoteModifiedTime: st.lastRemoteModifiedTime,
        });
        succeeded = true;
        lastPullCheckMsRef.current = Date.now();

        const remainingPending = Math.max(0, pendingSyncCountRef.current - pendingAtStart);
        pendingSyncCountRef.current = remainingPending;
        setPendingSyncCount(remainingPending);

        setDriveState((prev) => ({
          ...prev,
          lastSyncedAt: res.syncedAt,
          lastRemoteModifiedTime: res.remoteModifiedTime ?? prev.lastRemoteModifiedTime,
          hasPassphrase: true,
        }));

        if (res.totalApplied > 0) {
          await reloadUserData();
          setHighlightLegend(loadHighlightLegend());
          window.dispatchEvent(new CustomEvent('ihs-userdb-synced'));
        }

        let summaryMsg = 'Up to date with Google Drive';
        if (remainingPending > 0) {
          setDriveSyncStatus('pending');
          summaryMsg = `${remainingPending} new change(s) queued...`;
          setDriveSyncMessage(summaryMsg);
        } else {
          setDriveSyncStatus('synced');
          if (!res.skipped) {
            const parts: string[] = [];
            if (res.uploadedNotes > 0 || pendingAtStart > 0) parts.push('saved');
            if (res.mergedNotes > 0) parts.push(`${res.mergedNotes} merged`);
            if (res.deletedCount > 0) parts.push(`${res.deletedCount} deleted`);
            summaryMsg = `Synced (${parts.length ? parts.join(' · ') : 'up to date'})`;
          }
          setDriveSyncMessage(summaryMsg);
        }
        return { ok: true, message: summaryMsg };
      } catch (err) {
        let msg: string;
        if (err instanceof DriveAuthRequiredError) {
          msg =
            pendingSyncCountRef.current > 0
              ? `Google session expired · ${pendingSyncCountRef.current} change(s) safely queued locally`
              : 'Google session expired · Tap Reconnect Drive to resume auto-sync';
          setDriveSyncStatus('auth_needed');
          setDriveSyncMessage(msg);
        } else {
          msg = err instanceof Error ? err.message : String(err);
          setDriveSyncStatus('error');
          setDriveSyncMessage(msg);
        }
        return { ok: false, message: msg };
      } finally {
        syncInFlightRef.current = false;
        if (succeeded && (resyncRequestedRef.current || pendingSyncCountRef.current > 0)) {
          resyncRequestedRef.current = false;
          syncDebounceTimerRef.current = window.setTimeout(() => {
            syncDebounceTimerRef.current = null;
            runDriveSync({ interactive: false, forceUpload: pendingSyncCountRef.current > 0 });
          }, 1500);
        } else {
          resyncRequestedRef.current = false;
        }
      }
    },
    [reloadUserData]
  );

  // Schedule a debounced active background sync whenever the user creates, edits, or deletes ANY local item
  const scheduleActiveDriveSync = useCallback(
    (delayMs = 2500) => {
      const st = driveStateRef.current;
      if (!st.connectedEmail || !st.autoSync) return;
      if (!passphraseRef.current || passphraseRef.current.length < 6) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setDriveSyncStatus('offline');
        return;
      }
      setDriveSyncStatus((cur) => (cur === 'syncing' ? cur : 'pending'));
      if (syncDebounceTimerRef.current) window.clearTimeout(syncDebounceTimerRef.current);
      syncDebounceTimerRef.current = window.setTimeout(() => {
        syncDebounceTimerRef.current = null;
        runDriveSync({ interactive: false, forceUpload: true });
      }, delayMs);
    },
    [runDriveSync]
  );

  // Subscribe to EVERY create / modify / delete across IndexedDB (Notes, Highlights, Bookmarks, Topics, Timeline, Library, Devotionals, Custom Bibles)
  useEffect(() => {
    const unsub = subscribeToUserDataMutations(() => {
      const next = pendingSyncCountRef.current + 1;
      pendingSyncCountRef.current = next;
      setPendingSyncCount(next);
      scheduleActiveDriveSync(2500);
    });
    return unsub;
  }, [scheduleActiveDriveSync]);

  // Active Auto-Sync lifecycle: on startup (after passphrase loads), tab focus/return, network reconnect, tab hide flush, and 5-min pull check
  useEffect(() => {
    if (!passphraseHydrated) return;
    if (!driveState.connectedEmail) {
      setDriveSyncStatus('disconnected');
      return;
    }
    if (!driveState.autoSync || passphrase.length < 6) return;

    // 1. Startup automatic pull + flush any offline pending changes
    const bootTimer = window.setTimeout(() => {
      runDriveSync({ interactive: false, forceUpload: pendingSyncCountRef.current > 0 });
    }, 1200);

    // 2. Sync automatically when returning to the app or regaining internet connectivity
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const staleMs = Date.now() - lastPullCheckMsRef.current;
        if (pendingSyncCountRef.current > 0 || staleMs > 180_000) {
          runDriveSync({ interactive: false, forceUpload: pendingSyncCountRef.current > 0 });
        }
      } else if (document.visibilityState === 'hidden') {
        // Flush pending debounced edits immediately before backgrounding if token is active
        if (pendingSyncCountRef.current > 0 && hasActiveDriveToken() && !syncInFlightRef.current) {
          runDriveSync({ interactive: false, forceUpload: true });
        }
      }
    };

    const handleOnline = () => {
      runDriveSync({ interactive: false, forceUpload: pendingSyncCountRef.current > 0 });
    };

    const handleOffline = () => {
      setDriveSyncStatus('offline');
      setDriveSyncMessage(
        pendingSyncCountRef.current > 0
          ? `Offline · ${pendingSyncCountRef.current} change(s) queued locally`
          : 'Offline · Waiting for network'
      );
    };

    // 3. Periodic quiet pull check every 5 minutes while visible & online
    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine && !syncInFlightRef.current) {
        runDriveSync({ interactive: false, forceUpload: pendingSyncCountRef.current > 0 });
      }
    }, 300_000);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [passphraseHydrated, driveState.connectedEmail, driveState.autoSync, passphrase.length >= 6, runDriveSync]);

  const handleConnectGoogleDrive = async () => {
    try {
      const { email } = await requestPersonalGoogleDriveToken(driveState.clientId, {
        interactive: true,
        loginHint: driveState.connectedEmail || undefined,
      });
      setDriveState((prev) => ({
        ...prev,
        connectedEmail: email,
        autoSync: true,
      }));
      driveStateRef.current = { ...driveStateRef.current, connectedEmail: email, autoSync: true };
      if (passphraseRef.current.length >= 6) {
        await runDriveSync({ interactive: true, forceUpload: true });
      } else {
        setDriveSyncStatus('idle');
        setDriveSyncMessage('Connected — enter a 6+ char passphrase to start auto-sync.');
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncGoogleDriveNow = () => {
    enqueueJob(
      'driveSync',
      'Encrypted Personal Google Drive Sync',
      'Encrypting notes locally (AES-256-GCM) and syncing with your private Drive appDataFolder...',
      'settings',
      async (_jobId, onProgress) => {
        onProgress(0.35, 'Downloading & merging remote encrypted snapshot...');
        const outcome = await runDriveSync({ interactive: true, forceUpload: true });
        onProgress(0.9, 'Finalizing local IndexedDB...');
        if (!outcome.ok) {
          throw new Error(outcome.message || 'Google Drive sync could not complete.');
        }
        return {
          ok: true,
          summary: `${outcome.message} (${driveStateRef.current.connectedEmail || 'Connected'}).`,
        };
      }
    );
  };

  const createNote = async (
    title: string,
    folder: string,
    initialContent: string,
    links?: { linkedTopicIds?: string[]; linkedEntityIds?: string[] }
  ) => {
    const refs = extractScriptureReferences(`${title}\n${initialContent}`);
    const autoTopics = matchRelevantTopicsForDocument(title, initialContent, refs, topics, 10);
    const mergedTopics = Array.from(new Set([...(links?.linkedTopicIds || []), ...autoTopics])).slice(0, 12);
    const note: PersonalNote = {
      id: safeRandomId('note'),
      title,
      folder,
      content: initialContent,
      tags: [],
      linkedRefs: refs,
      linkedTopicIds: mergedTopics,
      linkedEntityIds: links?.linkedEntityIds || [],
      revision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await userDb.notes.put(note);
    await reloadUserData();
    setSelectedNoteId(note.id);
    setMobileDeepLink(true);
    setSection('notes');
  };

  const handleImportCustomBibleJson = async (file: File): Promise<string | null> => {
    try {
      const rawText = (await file.text()).replace(/^\uFEFF/, '');
      const parsed = JSON.parse(rawText) as unknown;
      const normalized: Record<string, string[][]> = {};
      const aliasMap: Record<string, string> = {};
      for (const b of BOOKS) {
        aliasMap[b.id.toLowerCase()] = b.id;
        aliasMap[b.name.toLowerCase()] = b.id;
        for (const a of b.aliases) aliasMap[a.toLowerCase()] = b.id;
      }

      if (Array.isArray(parsed)) {
        // 1. thiagobodruk/bible array format: [{ abbrev, name, chapters: [[...]] }, ...]
        if (parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null && 'chapters' in parsed[0]) {
          parsed.forEach((item, idx) => {
            if (item && typeof item === 'object' && Array.isArray((item as { chapters?: unknown }).chapters)) {
              const objItem = item as { name?: string; abbrev?: string; chapters: string[][] };
              const byName = objItem.name ? aliasMap[objItem.name.toLowerCase().trim()] : undefined;
              const byAbbr = objItem.abbrev ? aliasMap[objItem.abbrev.toLowerCase().trim()] : undefined;
              const bkId = byName || byAbbr || BOOKS[idx]?.id;
              if (bkId) normalized[bkId] = objItem.chapters;
            }
          });
        } else {
          // 2. Flat verse array: [{ book/book_name, chapter, verse, text }]
          for (const row of parsed as Array<Record<string, unknown>>) {
            const rawBk = String(row.book_name || row.book || row.bookId || '').toLowerCase().trim();
            const bkId = aliasMap[rawBk] || (typeof row.book === 'number' ? BOOKS[row.book - 1]?.id : undefined);
            const ch = Number(row.chapter);
            const vs = Number(row.verse);
            const txt = String(row.text || '');
            if (bkId && ch >= 1 && vs >= 1 && txt) {
              normalized[bkId] ||= [];
              normalized[bkId][ch - 1] ||= [];
              normalized[bkId][ch - 1][vs - 1] = txt;
            }
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        // 3. Wrapped { verses: [...] } or { books: [...] }
        if (Array.isArray(obj.verses)) {
          for (const row of obj.verses as Array<Record<string, unknown>>) {
            const rawBk = String(row.book_name || row.book || row.bookId || '').toLowerCase().trim();
            const bkId = aliasMap[rawBk] || (typeof row.book === 'number' ? BOOKS[row.book - 1]?.id : undefined);
            const ch = Number(row.chapter);
            const vs = Number(row.verse);
            const txt = String(row.text || '');
            if (bkId && ch >= 1 && vs >= 1 && txt) {
              normalized[bkId] ||= [];
              normalized[bkId][ch - 1] ||= [];
              normalized[bkId][ch - 1][vs - 1] = txt;
            }
          }
        } else {
          // 4. Keyed by book ID or book name: { "GEN": [[...]] } OR { "Genesis": { "1": { "1": "..." } } }
          for (const [k, val] of Object.entries(obj)) {
            const bkId = aliasMap[k.toLowerCase().trim()];
            if (!bkId || !val) continue;
            if (Array.isArray(val) && val.every((c) => Array.isArray(c))) {
              normalized[bkId] = val as string[][];
            } else if (typeof val === 'object' && !Array.isArray(val)) {
              const chArr: string[][] = [];
              for (const [chKey, vsObj] of Object.entries(val as Record<string, unknown>)) {
                const chNum = Number(chKey);
                if (!Number.isInteger(chNum) || chNum < 1 || !vsObj || typeof vsObj !== 'object') continue;
                const vArr: string[] = [];
                if (Array.isArray(vsObj)) {
                  vsObj.forEach((t, i) => { vArr[i] = String(t); });
                } else {
                  for (const [vKey, vText] of Object.entries(vsObj as Record<string, unknown>)) {
                    const vNum = Number(vKey);
                    if (Number.isInteger(vNum) && vNum >= 1) vArr[vNum - 1] = String(vText);
                  }
                }
                chArr[chNum - 1] = vArr;
              }
              if (chArr.length > 0) normalized[bkId] = chArr;
            }
          }
        }
      }

      if (Object.keys(normalized).length === 0) {
        throw new Error('Unrecognized Bible JSON format. Expected IHS Nexus 360, thiagobodruk, keyed-chapter, or flat-verse JSON.');
      }
      const KNOWN_NAMES: Record<string, string> = {
        AMP: 'Amplified Bible',
        CSB: 'Christian Standard Bible',
        ESV: 'English Standard Version',
        NIV: 'New International Version',
        NKJV: 'New King James Version',
        NLT: 'New Living Translation',
        NASB: 'New American Standard Bible',
        LSV: 'Literal Standard Version',
        NRSV: 'New Revised Standard Version',
        RSV: 'Revised Standard Version',
        HCSB: 'Holman Christian Standard Bible',
        MSG: 'The Message',
      };
      const baseName = file.name.replace(/\.json$/i, '').replace(/^(en|eng)[_-]/i, '');
      const code = baseName.replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase().slice(0, 12) || 'CUSTOM';
      const displayName = KNOWN_NAMES[code] || baseName;
      await userDb.customTranslations.put({ code, name: displayName, data: normalized, importedAt: new Date().toISOString() });
      await reloadUserData();
      setPrimaryTranslation(code);
      return code;
    } catch (err) {
      alert(`Could not import ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };

  const handleImportCustomBibleFiles = async (files: FileList | File[]): Promise<string[]> => {
    const imported: string[] = [];
    for (const f of Array.from(files)) {
      const code = await handleImportCustomBibleJson(f);
      if (code) imported.push(code);
    }
    return imported;
  };

  const handleDeleteCustomBible = async (code: string) => {
    await userDb.customTranslations.delete(code);
    if (primaryTranslation === code) setPrimaryTranslation('KJV');
    if (parallelTranslation === code) setParallelTranslation(null);
    await reloadUserData();
  };

  // Create a new Thompson Chain topic AND automatically populate Scriptures, Related Topics, Notes & Sermons locally!
  const handleCreateAndBuildTopic = async (
    name: string,
    category: string,
    description: string,
    seedVerses: string[] = []
  ): Promise<BiblicalTopic> => {
    const existing = findMatchingTopic(name, topics);
    if (existing) {
      setSelectedTopicId(existing.id);
      return existing;
    }
    const maxNum = topics.reduce((m, t) => Math.max(m, t.chainNumber), 5333);
    const id = safeRandomId('t-user');
    const built = await buildLocalTopicConnections(id, name, description, topics, primaryTranslation, seedVerses);
    const newTopic: BiblicalTopic = {
      id,
      chainNumber: maxNum + 1,
      name,
      category: category || 'Theology',
      description: built.generatedDescription,
      keyVerses: built.keyVerses,
      relatedTopics: built.relatedTopics,
      isUserCreated: true,
    };
    await userDb.customTopics.put(newTopic);
    await reloadUserData();
    setSelectedTopicId(newTopic.id);
    return newTopic;
  };

  // Rebuild / expand an existing topic's Scripture chain, related topics, notes & sermons (great for existing custom topics!)
  const handleRebuildTopicConnections = async (topic: BiblicalTopic): Promise<void> => {
    const built = await buildLocalTopicConnections(
      topic.id,
      topic.name,
      topic.description === 'Personal Thompson Chain study topic.' ? '' : topic.description,
      topics,
      primaryTranslation,
      topic.keyVerses
    );
    const mergedVerses = Array.from(new Set([...topic.keyVerses, ...built.keyVerses]));
    const mergedRelated = Array.from(new Set([...topic.relatedTopics, ...built.relatedTopics])).slice(0, 14);
    const updated: BiblicalTopic = {
      ...topic,
      description:
        !topic.description || topic.description === 'Personal Thompson Chain study topic.'
          ? built.generatedDescription
          : topic.description,
      keyVerses: mergedVerses,
      relatedTopics: mergedRelated,
    };
    await userDb.customTopics.put(updated);
    await reloadUserData();
    setSelectedTopicId(updated.id);
  };

  const runningJob = jobs.find((j) => j.status === 'running');
  const queuedCount = jobs.filter((j) => j.status === 'queued').length;
  const activeJobsCount = (runningJob ? 1 : 0) + queuedCount;

  const navGroups: Array<{ title: string; items: Array<{ id: SidebarSection; label: string; icon: React.ComponentType<{ className?: string }> }> }> = [
    {
      title: 'STUDY',
      items: [
        { id: 'bible', label: 'Bible', icon: BookOpen },
        { id: 'bookmarks', label: 'Bookmarks & Highlights', icon: Highlighter },
        { id: 'devotionals', label: 'Devotionals', icon: Sun },
        { id: 'discover', label: 'Discover & Search', icon: Search },
        { id: 'assistant', label: 'Study Assistant', icon: Sparkles },
        { id: 'notes', label: 'Personal Notes', icon: StickyNote },
        { id: 'graph', label: 'Knowledge Graph', icon: Network },
      ],
    },
    {
      title: 'RESEARCH LIBRARY',
      items: [
        { id: 'studySections', label: 'Study Sections', icon: Layers },
        { id: 'sermons', label: 'Sermons', icon: Mic },
        { id: 'library', label: 'Research Library', icon: BookMarked },
        { id: 'wordStudies', label: 'Word Studies', icon: Languages },
        { id: 'topics', label: 'Topics', icon: Hash },
        { id: 'people', label: 'People', icon: Users },
        { id: 'places', label: 'Places', icon: MapPin },
        { id: 'timeline', label: 'Timeline', icon: Clock },
      ],
    },
    {
      title: 'SYSTEM',
      items: [
        { id: 'jobs', label: 'Jobs', icon: FolderKanban },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const activeNavLabel =
    navGroups.flatMap((g) => g.items).find((i) => i.id === section)?.label || 'IHS Nexus 360';

  const renderSidebarContent = (isMobileDrawer: boolean) => (
    <>
      <div className="px-4 py-4 border-b border-white/10 flex items-center justify-between lg:justify-center">
        <div className="text-left lg:text-center">
          <div className="font-serif-editorial text-xl font-bold tracking-tight text-[#F6EAD4]">IHS Nexus 360</div>
          <div className="text-[10px] tracking-widest uppercase text-[var(--sidebar-muted)] mt-0.5">
            Study · Connect · Grow
          </div>
        </div>
        {isMobileDrawer && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="p-1.5 rounded-lg text-[var(--sidebar-text)] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {navGroups.map((g) => (
          <div key={g.title} className="space-y-1">
            <div className="px-2.5 text-[10px] font-bold tracking-wider text-[var(--sidebar-muted)]/85">{g.title}</div>
            {g.items.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMobileDeepLink(false);
                    setSection(item.id);
                    if (isMobileDrawer) setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] cursor-pointer transition-colors ${
                    active ? 'bg-[var(--sidebar-active)] text-white font-semibold' : 'text-[var(--sidebar-text)] hover:bg-white/5'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-[#E0B262]'}`} />
                  <span className="truncate">{item.label}</span>
                  {item.id === 'jobs' && activeJobsCount > 0 && (
                    <span className="ml-auto px-1.5 py-0.5 rounded-full bg-[#E0B262] text-[#22170F] text-[10px] font-mono font-bold">
                      {activeJobsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="px-3.5 py-3 safe-bottom-bar border-t border-white/10 text-[11px] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-[var(--sidebar-muted)]">Text Size</span>
          <div className="flex items-center gap-1 rounded bg-white/10 px-1 py-0.5 text-[10px] font-bold text-[#F6EAD4]">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(12, s - 1))}
              className="px-1.5 cursor-pointer hover:text-[#E7C67A]"
              title="Smaller text everywhere"
            >
              A-
            </button>
            <span className="font-mono text-[9px] text-[#E7C67A]">{Math.round((fontSize / 16) * 100)}%</span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(24, s + 1))}
              className="px-1.5 cursor-pointer hover:text-[#E7C67A]"
              title="Larger text everywhere"
            >
              A+
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-400" /> Zero Cloud AI
          </div>
          <span
            className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/10 text-[#E7C67A]"
            title={`Build timestamp: ${typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'dev'}`}
          >
            v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev'}
          </span>
        </div>
        {driveState.connectedEmail ? (
          <button
            type="button"
            onClick={() => {
              if (driveSyncStatus === 'auth_needed') {
                handleConnectGoogleDrive();
              } else if (driveSyncStatus === 'error' && passphrase.length < 6) {
                setSection('settings');
                if (isMobileDrawer) setMobileMenuOpen(false);
              } else {
                runDriveSync({ interactive: true, forceUpload: pendingSyncCount > 0 });
              }
            }}
            title={driveSyncMessage || `Google Drive: ${driveState.connectedEmail}`}
            className={`w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-md text-[10px] font-semibold cursor-pointer transition-colors ${
              driveSyncStatus === 'auth_needed'
                ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : driveSyncStatus === 'error'
                  ? 'bg-red-500/20 text-red-200 hover:bg-red-500/30'
                  : 'bg-white/5 text-[var(--sidebar-muted)] hover:bg-white/10'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              {driveSyncStatus === 'syncing' ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#E7C67A] shrink-0" />
              ) : driveSyncStatus === 'offline' ? (
                <CloudOff className="w-3 h-3 text-amber-300 shrink-0" />
              ) : (
                <Cloud
                  className={`w-3 h-3 shrink-0 ${
                    driveSyncStatus === 'synced'
                      ? 'text-emerald-400'
                      : driveSyncStatus === 'auth_needed' || driveSyncStatus === 'pending'
                        ? 'text-amber-300'
                        : 'text-[#E7C67A]'
                  }`}
                />
              )}
              <span className="truncate">
                {driveSyncStatus === 'syncing'
                  ? 'Syncing Drive…'
                  : driveSyncStatus === 'auth_needed'
                    ? `Reconnect Drive${pendingSyncCount > 0 ? ` (${pendingSyncCount})` : ''}`
                    : driveSyncStatus === 'offline'
                      ? `Offline${pendingSyncCount > 0 ? ` · ${pendingSyncCount} queued` : ''}`
                      : driveSyncStatus === 'pending'
                        ? `Saving ${pendingSyncCount} change${pendingSyncCount === 1 ? '' : 's'}…`
                        : driveSyncStatus === 'error'
                          ? 'Sync needs attention'
                          : driveState.autoSync
                            ? 'Drive Auto-Sync ✓'
                            : `Drive: ${driveState.connectedEmail}`}
              </span>
            </span>
            <RefreshCw className="w-2.5 h-2.5 shrink-0 opacity-75" />
          </button>
        ) : (
          <div className="text-[10px] text-[var(--sidebar-muted)] truncate">Offline PWA · Local IndexedDB</div>
        )}
      </div>
    </>
  );

  return (
    <div className="flex h-[100dvh] w-full max-w-[100vw] overflow-hidden bg-[var(--bg-paper)] text-[var(--ink-primary)]">
      {/* Desktop Fixed Sidebar (lg and up) */}
      <nav
        aria-label="Primary Navigation"
        className="hidden lg:flex w-[220px] shrink-0 flex-col text-[var(--sidebar-text)] select-none"
        style={{
          background: 'linear-gradient(180deg, var(--sidebar-top), var(--sidebar-mid) 55%, var(--sidebar-bottom))',
        }}
      >
        {renderSidebarContent(false)}
      </nav>

      {/* Mobile Slide-Out Navigation Drawer (< lg) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <nav
            aria-label="Mobile Navigation"
            className="relative z-10 w-[260px] max-w-[82vw] h-full flex flex-col text-[var(--sidebar-text)] shadow-2xl"
            style={{
              background: 'linear-gradient(180deg, var(--sidebar-top), var(--sidebar-mid) 55%, var(--sidebar-bottom))',
            }}
          >
            {renderSidebarContent(true)}
          </nav>
        </div>
      )}

      {/* Main Workspace + Mobile Top Bar + Persistent Bottom Status Bar + Completion Toast */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Compact Mobile Header Bar (< lg) */}
        <header
          className="flex lg:hidden items-center justify-between gap-2 px-3 pb-2 safe-top text-[#F6EAD4] shrink-0 border-b border-white/10 min-w-0"
          style={{ background: 'linear-gradient(90deg, var(--sidebar-top), var(--sidebar-mid))' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 leading-tight">
              <div className="font-serif-editorial font-bold text-sm tracking-tight truncate">IHS Nexus 360</div>
              <div className="text-[11px] text-[#E7C67A] truncate">{activeNavLabel}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center rounded bg-white/10 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.max(12, s - 1))}
                className="px-1.5 py-1 cursor-pointer"
                aria-label="Decrease text size"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.min(24, s + 1))}
                className="px-1.5 py-1 border-l border-white/15 cursor-pointer"
                aria-label="Increase text size"
              >
                A+
              </button>
            </div>
            {driveState.connectedEmail && (
              <button
                type="button"
                onClick={() => {
                  if (driveSyncStatus === 'auth_needed') {
                    handleConnectGoogleDrive();
                  } else if (driveSyncStatus === 'error' && passphrase.length < 6) {
                    setSection('settings');
                  } else {
                    runDriveSync({ interactive: true, forceUpload: pendingSyncCount > 0 });
                  }
                }}
                aria-label="Google Drive Sync Status"
                title={driveSyncMessage || 'Google Drive Sync'}
                className={`p-1.5 rounded-lg cursor-pointer flex items-center gap-1 text-[10px] font-bold ${
                  driveSyncStatus === 'auth_needed'
                    ? 'bg-amber-500 text-[#22170F]'
                    : driveSyncStatus === 'error'
                      ? 'bg-red-500/80 text-white'
                      : 'bg-white/10 text-[#F6EAD4]'
                }`}
              >
                {driveSyncStatus === 'syncing' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E7C67A]" />
                ) : driveSyncStatus === 'offline' ? (
                  <CloudOff className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Cloud
                    className={`w-3.5 h-3.5 ${
                      driveSyncStatus === 'synced'
                        ? 'text-emerald-400'
                        : driveSyncStatus === 'auth_needed'
                          ? 'text-[#22170F]'
                          : 'text-amber-300'
                    }`}
                  />
                )}
                {driveSyncStatus === 'auth_needed' && <span>Reconnect</span>}
                {driveSyncStatus === 'pending' && pendingSyncCount > 0 && <span>{pendingSyncCount}</span>}
              </button>
            )}
            {activeJobsCount > 0 && (
              <button
                type="button"
                onClick={() => setSection('jobs')}
                className="px-2 py-0.5 rounded-full bg-[#E0B262] text-[#22170F] text-[10px] font-mono font-bold cursor-pointer"
              >
                {activeJobsCount} job{activeJobsCount === 1 ? '' : 's'}
              </button>
            )}
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/10 text-[#E7C67A]">
              v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev'}
            </span>
          </div>
        </header>

        <main className="study-scalable flex-1 min-h-0 min-w-0 overflow-hidden">
          {section === 'bible' && (
            <BibleWorkspace
              activeBookId={activeBookId}
              activeChapter={activeChapter}
              selectedVerseId={selectedVerseId}
              primaryTranslation={primaryTranslation}
              parallelTranslation={parallelTranslation}
              availableTranslations={availableTranslations}
              fontSize={fontSize}
              useSerif={useSerif}
              inspectorTab={inspectorTab}
              topics={topics}
              highlightLegend={highlightLegend}
              onSetInspectorTab={setInspectorTab}
              onNavigateChapter={(bk, ch) => {
                setActiveBookId(bk);
                setActiveChapter(ch);
                setSelectedVerseId(`${bk}.${ch}.1`);
              }}
              onSelectVerse={setSelectedVerseId}
              onNavigateVerse={navigateToVerse}
              onSetPrimaryTranslation={setPrimaryTranslation}
              onSetParallelTranslation={setParallelTranslation}
              onChangeFontSize={(d) => setFontSize((s) => Math.min(24, Math.max(12, s + d)))}
              onToggleSerif={() => setUseSerif((v) => !v)}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onOpenBookmarks={() => setSection('bookmarks')}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onCreateNoteForVerse={(cid, txt) =>
                createNote(`Study: ${formatCanonicalRef(cid)}`, 'Scripture Notes', `# ${formatCanonicalRef(cid)}\n\n> "${txt}"\n\n`)
              }
              onCreateNoteForPassages={(title, body) => createNote(title, 'Scripture Notes', body)}
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
              onSaveCommentaryToNote={(entry: CommentaryEntry, refLabel: string) =>
                createNote(`${entry.source}: ${refLabel}`, 'Commentaries', `# ${refLabel} — ${entry.source}\n\n${entry.text}`)
              }
              onOpenTimelineEvent={(id, yearNumeric) => {
                setSelectedTimelineEventId(id);
                if (yearNumeric !== undefined) {
                  setTimelineJumpTarget({ year: yearNumeric, eventId: id, nonce: Date.now() + Math.random() });
                }
                setSection('timeline');
              }}
              onOpenTimelineAtYear={openTimelineAtYear}
              onOpenStudySection={openStudySection}
              onPinVerseToTimeline={async (cid, txt) => {
                const bk = cid.split('.')[0];
                const era = BOOK_CHRONOLOGY[bk];
                const anchorY = era?.anchorYear ?? -586;
                const ev: BiblicalEvent = {
                  id: safeRandomId('ev-user'),
                  title: `Study Pin: ${formatCanonicalRef(cid)}`,
                  category: era?.category || 'Personal',
                  description: `${formatCanonicalRef(cid)} — "${txt}"`,
                  dateDisplay: era?.dateRange || 'Personal Study',
                  yearNumeric: anchorY,
                  stream: 'personal',
                  dateBasis: 'estimated_historical',
                  dateExplanation: 'Pinned from Bible Reader.',
                  keyVerses: [cid],
                  isUserCreated: true,
                };
                await userDb.customTimelineEvents.put(ev);
                setSelectedTimelineEventId(ev.id);
                setTimelineJumpTarget({ year: anchorY, syncId: ev.id, eventId: ev.id, nonce: Date.now() + Math.random() });
                setSection('timeline');
              }}
              onGenerateFullStudySynthesis={handleGenerateFullStudySynthesis}
              onImportCustomBibleFiles={handleImportCustomBibleFiles}
            />
          )}

          {section === 'bookmarks' && (
            <BookmarksHighlightsView
              primaryTranslation={primaryTranslation}
              highlightLegend={highlightLegend}
              onUpdateHighlightLegend={handleUpdateHighlightLegend}
              onNavigateVerse={navigateToVerse}
            />
          )}

          {section === 'devotionals' && (
            <DevotionalsView
              fontSize={fontSize}
              onNavigateVerse={navigateToVerse}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onJournalDevotional={(dev: DailyDevotional, tod) => {
                const r = tod === 'morning' ? dev.morning : dev.evening;
                createNote(
                  `Devotional: ${dev.dateLabel} (${tod === 'morning' ? 'Morning' : 'Evening'})`,
                  'Devotionals',
                  `# ${dev.dateLabel} — C. H. Spurgeon\n\n> "${r.quote}" — ${r.reference}\n\n## My Reflection\n\n`
                );
              }}
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'discover' && (
            <DiscoverSearchView
              primaryTranslation={primaryTranslation}
              onNavigateVerse={navigateToVerse}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onOpenPerson={(id) => {
                setSelectedPersonId(id);
                setMobileDeepLink(true);
                setSection('people');
              }}
              onOpenPlace={(id) => {
                setSelectedPlaceId(id);
                setMobileDeepLink(true);
                setSection('places');
              }}
              onOpenWordStudy={(s) => {
                setSelectedStrongs(s);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenLibraryDoc={(id) => {
                setSelectedLibraryDocId(id);
                setMobileDeepLink(true);
                setSection('library');
              }}
              onOpenStudySection={openStudySection}
            />
          )}

          {section === 'assistant' && (
            <StudyAssistantView
              responses={assistantResponses}
              aiConfig={aiConfig}
              selectedVerseId={selectedVerseId}
              topics={topics}
              fontSize={fontSize}
              isRunningStudy={Boolean(runningJob && (runningJob.kind === 'studyAssistant' || runningJob.kind === 'studySynthesis'))}
              onAsk={handleAskAssistant}
              onNavigateVerse={navigateToVerse}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onSaveResponseToNote={(res) => createNote(res.question, 'Study Assistant', res.answer)}
              onOpenSettings={() => setSection('settings')}
            />
          )}

          {section === 'notes' && (
            <PersonalNotesView
              notes={notes}
              selectedNoteId={selectedNoteId}
              topics={topics}
              fontSize={fontSize}
              mobileInitialDetail={mobileDeepLink}
              onChangeFontSize={(d) => setFontSize((s) => Math.min(24, Math.max(12, s + d)))}
              onSelectNote={setSelectedNoteId}
              onCreateNote={() => createNote('New Study Note', 'General', '# Study Note\n\n')}
              onSaveNote={async (n) => {
                await userDb.notes.put(n);
                setNotes((prev) => prev.map((x) => (x.id === n.id ? n : x)));
              }}
              onDeleteNote={async (id) => {
                await userDb.notes.delete(id);
                await reloadUserData();
                if (selectedNoteId === id) setSelectedNoteId(null);
              }}
              onNavigateVerse={navigateToVerse}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
            />
          )}

          {section === 'graph' && (
            <KnowledgeGraphWorkspace
              anchorVerseId={selectedVerseId}
              primaryTranslation={primaryTranslation}
              topics={topics}
              notes={notes}
              libraryDocs={libraryDocs}
              onNavigateVerse={navigateToVerse}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenLibraryDoc={(id) => {
                setSelectedLibraryDocId(id);
                setMobileDeepLink(true);
                setSection('library');
              }}
              onOpenPerson={(id) => {
                setSelectedPersonId(id);
                setMobileDeepLink(true);
                setSection('people');
              }}
              onOpenPlace={(id) => {
                setSelectedPlaceId(id);
                setMobileDeepLink(true);
                setSection('places');
              }}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenSermon={(sermonId) => {
                setSelectedSermonId(sermonId);
                setMobileDeepLink(true);
                setSection('sermons');
              }}
              onOpenTimelineAtYear={openTimelineAtYear}
              onOpenStudySection={openStudySection}
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'studySections' && (
            <StudySectionsWorkspace
              primaryTranslation={primaryTranslation}
              deepLink={studySectionDeepLink}
              mobileInitialDetail={mobileDeepLink}
              onNavigateVerse={navigateToVerse}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenPerson={(id) => {
                setSelectedPersonId(id);
                setMobileDeepLink(true);
                setSection('people');
              }}
              onOpenPlace={(id) => {
                setSelectedPlaceId(id);
                setMobileDeepLink(true);
                setSection('places');
              }}
              onOpenTimelineAtYear={openTimelineAtYear}
              onCreateNote={(title, folder, body, links) => createNote(title, folder, body, links)}
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'sermons' && (
            <SermonsView
              selectedVerseId={selectedVerseId}
              selectedSermonId={selectedSermonId}
              topics={topics}
              fontSize={fontSize}
              mobileInitialDetail={mobileDeepLink}
              onSelectSermon={setSelectedSermonId}
              onNavigateVerse={navigateToVerse}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenTopic={(topicId) => {
                setSelectedTopicId(topicId);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onCreateAndOpenTopic={async (tagName, seedVerses) => {
                const created = await handleCreateAndBuildTopic(tagName, 'Sermon Topic', '', seedVerses);
                setSelectedTopicId(created.id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onJournalSermon={(s) =>
                createNote(
                  `Sermon: ${s.title}`,
                  'Sermons',
                  `# ${s.title}\n**Speaker:** ${s.speaker}\n\n${s.summary}\n\n${s.refs.length ? `**Scriptures:** ${s.refs.map(formatCanonicalRef).join(', ')}\n\n` : ''}## Notes\n\n`
                )
              }
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'library' && (
            <ResearchLibraryView
              docs={libraryDocs}
              selectedDocId={selectedLibraryDocId}
              topics={topics}
              fontSize={fontSize}
              mobileInitialDetail={mobileDeepLink}
              onChangeFontSize={(d) => setFontSize((s) => Math.min(24, Math.max(12, s + d)))}
              onSelectDoc={setSelectedLibraryDocId}
              onQueueUploadFiles={handleQueueLibraryFiles}
              onDeleteDoc={async (id) => {
                await userDb.libraryDocuments.delete(id);
                await reloadUserData();
              }}
              onNavigateVerse={navigateToVerse}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setMobileDeepLink(true);
                setSection('wordStudies');
              }}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'wordStudies' && (
            <WordStudiesView
              selectedStrongs={selectedStrongs}
              primaryTranslation={primaryTranslation}
              notes={notes}
              mobileInitialDetail={mobileDeepLink}
              onSelectStrongs={setSelectedStrongs}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenStudySection={openStudySection}
              onAddNoteForWord={(w, sampleRefs) =>
                createNote(
                  `Word Study: ${w.originalScript} (${w.strongsNumber})`,
                  'Word Studies',
                  `# ${w.originalScript} — ${w.transliteration} (${w.strongsNumber})\n\n**Language:** ${w.language}\n**Definition:** ${w.shortDefinition}\n${w.fullDefinition ? `\n${w.fullDefinition}\n` : ''}${w.rootWord ? `\n**Root / Derivation:** ${w.rootWord}\n` : ''}${sampleRefs.length ? `\n**Key Passages:** ${sampleRefs.map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedEntityIds: [w.strongsNumber] }
                )
              }
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'topics' && (
            <TopicsView
              topics={topics}
              selectedTopicId={selectedTopicId}
              primaryTranslation={primaryTranslation}
              notes={notes}
              mobileInitialDetail={mobileDeepLink}
              onSelectTopic={setSelectedTopicId}
              onCreateTopic={async (name, category, description) => {
                await handleCreateAndBuildTopic(name, category, description);
              }}
              onRebuildTopicConnections={handleRebuildTopicConnections}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenSermon={(sermonId) => {
                setSelectedSermonId(sermonId);
                setMobileDeepLink(true);
                setSection('sermons');
              }}
              onAddNoteForTopic={(t) =>
                createNote(
                  `Topic #${t.chainNumber}: ${t.name}`,
                  'Topics',
                  `# Chain #${t.chainNumber}: ${t.name}\n\n**Category:** ${t.category}\n${t.description ? `\n${t.description}\n` : ''}${t.keyVerses.length ? `\n**Key Scriptures:** ${t.keyVerses.slice(0, 8).map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedTopicIds: [t.id] }
                )
              }
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'people' && (
            <PeopleView
              selectedPersonId={selectedPersonId}
              primaryTranslation={primaryTranslation}
              notes={notes}
              mobileInitialDetail={mobileDeepLink}
              onSelectPerson={setSelectedPersonId}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenTimelineAtYear={openTimelineAtYear}
              onOpenStudySection={openStudySection}
              onAddNoteForPerson={(p, sampleRefs) =>
                createNote(
                  `Person Study: ${p.name}`,
                  'People',
                  `# ${p.name}\n${(p.alt || []).length ? `\n**Also known as:** ${(p.alt || []).join(', ')}\n` : ''}${p.bio ? `\n${p.bio}\n` : ''}${(p.rels || []).length ? `\n**Relationships:** ${(p.rels || []).slice(0, 10).map((r) => `${r.name} (${r.rel})`).join(', ')}\n` : ''}${sampleRefs.length ? `\n**Key Passages:** ${sampleRefs.map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedEntityIds: [p.id] }
                )
              }
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'places' && (
            <PlacesView
              selectedPlaceId={selectedPlaceId}
              primaryTranslation={primaryTranslation}
              notes={notes}
              mobileInitialDetail={mobileDeepLink}
              onSelectPlace={setSelectedPlaceId}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenTimelineAtYear={openTimelineAtYear}
              onOpenStudySection={openStudySection}
              onAddNoteForPlace={(pl, sampleRefs) =>
                createNote(
                  `Place Study: ${pl.name}`,
                  'Places',
                  `# ${pl.name}\n${pl.type ? `\n**Type:** ${pl.type}\n` : ''}${pl.lat != null && pl.lon != null ? `**Coordinates:** ${pl.lat.toFixed(4)}° N, ${pl.lon.toFixed(4)}° E\n` : ''}${pl.desc ? `\n${pl.desc}\n` : ''}${sampleRefs.length ? `\n**Key Passages:** ${sampleRefs.map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedEntityIds: [pl.id] }
                )
              }
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'timeline' && (
            <TimelineView
              selectedEventId={selectedTimelineEventId}
              jumpTarget={timelineJumpTarget}
              notes={notes}
              topics={topics}
              onSelectEvent={setSelectedTimelineEventId}
              onNavigateVerse={navigateToVerse}
              onOpenPerson={(id) => {
                setSelectedPersonId(id);
                setMobileDeepLink(true);
                setSection('people');
              }}
              onOpenPlace={(id) => {
                setSelectedPlaceId(id);
                setMobileDeepLink(true);
                setSection('places');
              }}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setMobileDeepLink(true);
                setSection('notes');
              }}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setMobileDeepLink(true);
                setSection('topics');
              }}
              onCreateEvent={async (ev) => {
                const created: BiblicalEvent = {
                  ...ev,
                  id: safeRandomId('ev-user'),
                  isUserCreated: true,
                };
                await userDb.customTimelineEvents.put(created);
                setSelectedTimelineEventId(created.id);
              }}
              onDeleteEvent={async (id) => {
                await userDb.customTimelineEvents.delete(id);
              }}
              onAskLocalAI={(p) => handleAskAssistant(p, true)}
            />
          )}

          {section === 'jobs' && (
            <JobsView
              jobs={jobs}
              onCancelJob={(id) => {
                cancelledJobIdsRef.current.add(id);
                setJobs((prev) =>
                  prev.map((j) =>
                    j.id === id && j.status === 'queued'
                      ? { ...j, status: 'cancelled', statusMessage: 'Cancelled by user.', finishedAt: Date.now() }
                      : j
                  )
                );
              }}
              onClearFinished={() =>
                setJobs((prev) => prev.filter((j) => j.status === 'running' || j.status === 'queued'))
              }
              onOpenJobResult={(job) => {
                if (job.resultSection === 'library' && job.resultTargetId) {
                  setSelectedLibraryDocId(job.resultTargetId);
                  setMobileDeepLink(true);
                }
                setSection(job.resultSection);
              }}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              colorScheme={colorScheme}
              fontSize={fontSize}
              useSerif={useSerif}
              aiConfig={aiConfig}
              driveState={driveState}
              driveSyncStatus={driveSyncStatus}
              driveSyncMessage={driveSyncMessage}
              pendingSyncCount={pendingSyncCount}
              passphrase={passphrase}
              primaryTranslation={primaryTranslation}
              onChangeFontSize={(d) => setFontSize((s) => Math.min(24, Math.max(12, s + d)))}
              onSetFontSize={(sz) => setFontSize(Math.min(24, Math.max(12, sz)))}
              onToggleSerif={() => setUseSerif((v) => !v)}
              onSetPrimaryTranslation={setPrimaryTranslation}
              onImportCustomBibleFiles={handleImportCustomBibleFiles}
              onDeleteCustomBible={handleDeleteCustomBible}
              onSetColorScheme={applyColorScheme}
              onUpdateAIConfig={setAiConfig}
              onUpdateDriveClientId={(cid) => setDriveState((prev) => ({ ...prev, clientId: cid }))}
              onToggleAutoSync={(enabled) => {
                setDriveState((prev) => ({ ...prev, autoSync: enabled }));
                if (enabled && driveState.connectedEmail && passphrase.length >= 6) {
                  window.setTimeout(() => runDriveSync({ interactive: false, forceUpload: pendingSyncCountRef.current > 0 }), 100);
                }
              }}
              onToggleRememberPassphrase={handleToggleRememberPassphrase}
              onUpdatePassphrase={handleUpdatePassphrase}
              onConnectGoogleDrive={handleConnectGoogleDrive}
              onSyncGoogleDriveNow={handleSyncGoogleDriveNow}
              onDisconnectGoogleDrive={() => {
                disconnectPersonalGoogleDrive();
                clearLocalSyncPassphrase().catch(() => {});
                setPassphrase('');
                passphraseRef.current = '';
                setDriveSyncStatus('disconnected');
                setDriveSyncMessage('');
                setDriveState((prev) => ({
                  ...prev,
                  connectedEmail: null,
                  hasPassphrase: false,
                  lastRemoteModifiedTime: null,
                }));
              }}
              onReloadUserData={reloadUserData}
            />
          )}
        </main>

        {/* Persistent Bottom Running-Job Status Bar */}
        {runningJob && (
          <div className="px-4 pt-2.5 safe-bottom-bar bg-[var(--bg-toolbar)] border-t border-[var(--border-warm)] flex items-center gap-2 sm:gap-3 text-xs shrink-0 min-w-0">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--bronze-btn)] shrink-0" />
            <span className="font-bold truncate">{runningJob.title}</span>
            <span className="text-[var(--ink-secondary)] truncate hidden md:inline">· {runningJob.statusMessage}</span>
            <div className="flex-1" />
            <div className="w-20 sm:w-28 h-1.5 rounded-full bg-[var(--border-warm)] overflow-hidden shrink-0">
              <div className="h-full bg-[var(--bronze-btn)]" style={{ width: `${Math.max(10, runningJob.progress * 100)}%` }} />
            </div>
            {queuedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[var(--bronze-btn)] text-white text-[10px] font-bold shrink-0">
                +{queuedCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => setSection('jobs')}
              className="font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline shrink-0"
            >
              Jobs →
            </button>
          </div>
        )}

        {/* Floating Job Completion Notification Toast */}
        {jobToast && (
          <div className="fixed top-3 left-3 right-3 sm:left-auto sm:top-4 sm:right-4 z-50 sm:max-w-md p-3.5 sm:p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-selected)] shadow-xl flex items-start gap-2.5 sm:gap-3">
            {jobToast.status === 'completed' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                {jobToast.status === 'completed' ? 'Job Completed' : 'Job Failed'}
              </div>
              <div className="text-xs font-bold truncate">{jobToast.title}</div>
              <div className="text-[11px] text-[var(--ink-secondary)] line-clamp-2">{jobToast.statusMessage}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (jobToast.resultSection === 'library' && jobToast.resultTargetId) {
                  setSelectedLibraryDocId(jobToast.resultTargetId);
                  setMobileDeepLink(true);
                }
                setSection(jobToast.resultSection);
                setJobToast(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
            >
              Open →
            </button>
            <button type="button" onClick={() => setJobToast(null)} className="p-0.5 cursor-pointer shrink-0" aria-label="Dismiss">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
