import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  FolderKanban,
  Hash,
  Languages,
  Loader2,
  MapPin,
  Menu,
  Mic,
  Network,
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
  GoogleDriveSyncState,
  LibraryDocument,
  LocalAIConfig,
  LocalAIResponse,
  PersonalNote,
  SidebarSection,
} from './types/models';
import { BOOK_CHRONOLOGY, BOOKS, extractScriptureReferences, formatCanonicalRef, parseCanonicalId } from './data/books';
import { loadBibleTranslation, loadTopics } from './engines/dataLoader';
import { askLocalStudyAssistant, generateFullVerseStudySynthesis } from './engines/localAIEngine';
import { ingestLocalBrowserDocument } from './engines/searchAndOcrEngine';
import {
  disconnectPersonalGoogleDrive,
  requestPersonalGoogleDriveToken,
  syncWithPersonalGoogleDrive,
} from './engines/cryptoAndDriveSync';
import { userDb } from './db/storage';
import { BibleWorkspace } from './components/BibleWorkspace';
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
  KnowledgeGraphView,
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

export function App() {
  const [section, setSection] = useState<SidebarSection>('bible');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [activeBookId, setActiveBookId] = useState<string>(() => loadSaved('scriptura.book', 'ROM'));
  const [activeChapter, setActiveChapter] = useState<number>(() => loadSaved('scriptura.chapter', 10));
  const [selectedVerseId, setSelectedVerseId] = useState<string>(() => loadSaved('scriptura.verse', 'ROM.10.13'));
  const [primaryTranslation, setPrimaryTranslation] = useState<string>(() => loadSaved('scriptura.trans', 'KJV'));
  const [parallelTranslation, setParallelTranslation] = useState<string | null>(() => loadSaved('scriptura.parTrans', null));
  const [availableTranslations, setAvailableTranslations] = useState<string[]>(['KJV', 'BSB', 'WEB', 'ASV']);
  const [fontSize, setFontSize] = useState<number>(() => loadSaved('scriptura.fontSize', 16.5));
  const [useSerif, setUseSerif] = useState<boolean>(() => loadSaved('scriptura.serif', true));
  const [inspectorTab, setInspectorTab] = useState<'context' | 'commentary' | 'notes' | 'lexicon' | 'study'>('context');

  const [colorScheme, setColorScheme] = useState<ColorSchemePreference>(() => {
    const s = localStorage.getItem('color-scheme');
    return s === 'light' || s === 'dark' ? s : 'system';
  });

  const [aiConfig, setAiConfig] = useState<LocalAIConfig>(() => loadSaved('scriptura.aiConfig', DEFAULT_AI_CONFIG));
  const [driveState, setDriveState] = useState<GoogleDriveSyncState>(() =>
    loadSaved('scriptura.driveState', {
      clientId: '',
      connectedEmail: null,
      lastSyncedAt: null,
      autoSync: false,
      hasPassphrase: false,
    })
  );
  const [passphrase, setPassphrase] = useState<string>('');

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
  const [selectedTimelineEventId, setSelectedTimelineEventId] = useState<string>('ev-creation');

  // Sequential FIFO Background Job Queue
  const [jobs, setJobs] = useState<AppJob[]>([]);
  const [jobToast, setJobToast] = useState<AppJob | null>(null);
  const pendingWorkRef = useRef<Map<string, JobWorkFn>>(new Map());
  const workerBusyRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);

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
    const codes = ['KJV', 'BSB', 'WEB', 'ASV', ...customTrans.map((c) => c.code)];
    setAvailableTranslations(Array.from(new Set(codes)));

    // Seed a helpful starter note on first visit
    if (loadedNotes.length === 0) {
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
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await userDb.notes.put(starter);
      setNotes([starter]);
      setSelectedNoteId(starter.id);
    }
  }, []);

  useEffect(() => {
    loadBibleTranslation(primaryTranslation);
    reloadUserData();
  }, [primaryTranslation, reloadUserData]);

  // Sequential FIFO Job Queue Processor
  const triggerJobCompletionToast = useCallback((finished: AppJob) => {
    setJobToast(finished);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setJobToast((cur) => (cur?.id === finished.id ? null : cur));
    }, 7000);

    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(finished.status === 'completed' ? 'Scriptura Job Complete' : 'Scriptura Job Failed', {
        body: `${finished.title} — ${finished.statusMessage}`,
      });
    }
  }, []);

  const processNextJob = useCallback(() => {
    if (workerBusyRef.current) return;
    setJobs((prev) => {
      // Oldest queued job (FIFO: jobs are inserted at index 0, so search from end)
      const revIdx = [...prev].reverse().findIndex((j) => j.status === 'queued');
      if (revIdx === -1) return prev;
      const actualIdx = prev.length - 1 - revIdx;
      const targetJob = prev[actualIdx];
      const work = pendingWorkRef.current.get(targetJob.id);
      if (!work) return prev;
      pendingWorkRef.current.delete(targetJob.id);
      workerBusyRef.current = true;

      const updated = [...prev];
      updated[actualIdx] = {
        ...targetJob,
        status: 'running',
        startedAt: Date.now(),
        progress: 0.12,
        statusMessage: 'Starting...',
      };

      // Execute async work outside setState
      queueMicrotask(async () => {
        try {
          const outcome = await work(targetJob.id, (pct, msg) => {
            setJobs((curr) =>
              curr.map((j) => (j.id === targetJob.id ? { ...j, progress: Math.min(1, Math.max(0, pct)), statusMessage: msg } : j))
            );
          });
          setJobs((curr) => {
            let finishedJob: AppJob | null = null;
            const next = curr.map((j) => {
              if (j.id !== targetJob.id) return j;
              finishedJob = {
                ...j,
                status: outcome.ok ? 'completed' : 'failed',
                progress: 1,
                statusMessage: outcome.summary,
                finishedAt: Date.now(),
                resultTargetId: outcome.targetId,
              };
              return finishedJob;
            });
            if (finishedJob) triggerJobCompletionToast(finishedJob);
            return next;
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          setJobs((curr) => {
            let finishedJob: AppJob | null = null;
            const next = curr.map((j) => {
              if (j.id !== targetJob.id) return j;
              finishedJob = { ...j, status: 'failed', progress: 1, statusMessage: errMsg, finishedAt: Date.now() };
              return finishedJob;
            });
            if (finishedJob) triggerJobCompletionToast(finishedJob);
            return next;
          });
        } finally {
          workerBusyRef.current = false;
          processNextJob();
        }
      });

      return updated;
    });
  }, [triggerJobCompletionToast]);

  const enqueueJob = useCallback(
    (kind: AppJobKind, title: string, initialMessage: string, resultSection: SidebarSection, work: JobWorkFn) => {
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      const id = `job-${crypto.randomUUID().slice(0, 8)}`;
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
      pendingWorkRef.current.set(id, work);
      setJobs((prev) => [newJob, ...prev]);
      setTimeout(() => processNextJob(), 20);
    },
    [processNextJob]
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

  const handleConnectGoogleDrive = async () => {
    try {
      const { email } = await requestPersonalGoogleDriveToken(driveState.clientId);
      setDriveState((prev) => ({ ...prev, connectedEmail: email }));
      if (passphrase.length >= 6) {
        handleSyncGoogleDriveNow();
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
        const res = await syncWithPersonalGoogleDrive(driveState.clientId, passphrase);
        onProgress(0.85, 'Updating local IndexedDB...');
        await reloadUserData();
        setDriveState((prev) => ({ ...prev, lastSyncedAt: res.syncedAt, hasPassphrase: true }));
        return {
          ok: true,
          summary: `Synced encrypted backup to your personal Google Drive (${res.uploadedNotes} notes saved, ${res.mergedNotes} merged).`,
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
    const note: PersonalNote = {
      id: `note-${crypto.randomUUID().slice(0, 8)}`,
      title,
      folder,
      content: initialContent,
      tags: [],
      linkedRefs: refs,
      linkedTopicIds: links?.linkedTopicIds || [],
      linkedEntityIds: links?.linkedEntityIds || [],
      revision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await userDb.notes.put(note);
    await reloadUserData();
    setSelectedNoteId(note.id);
    setSection('notes');
  };

  const handleImportCustomBibleJson = async (file: File) => {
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
            if (item && typeof item === 'object' && Array.isArray((item as { chapters?: unknown }).chapters) && BOOKS[idx]) {
              normalized[BOOKS[idx].id] = (item as { chapters: string[][] }).chapters;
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
        throw new Error('Unrecognized Bible JSON format. Expected Scriptura, thiagobodruk, keyed-chapter, or flat-verse JSON.');
      }
      const code = file.name.replace(/\.json$/i, '').replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase().slice(0, 12) || 'CUSTOM';
      await userDb.customTranslations.put({ code, name: file.name.replace(/\.json$/i, ''), data: normalized, importedAt: new Date().toISOString() });
      await reloadUserData();
      setPrimaryTranslation(code);
    } catch (err) {
      alert(`Could not import Bible JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDeleteCustomBible = async (code: string) => {
    await userDb.customTranslations.delete(code);
    if (primaryTranslation === code) setPrimaryTranslation('KJV');
    if (parallelTranslation === code) setParallelTranslation(null);
    await reloadUserData();
  };

  const runningJob = jobs.find((j) => j.status === 'running');
  const queuedCount = jobs.filter((j) => j.status === 'queued').length;
  const activeJobsCount = (runningJob ? 1 : 0) + queuedCount;

  const navGroups: Array<{ title: string; items: Array<{ id: SidebarSection; label: string; icon: React.ComponentType<{ className?: string }> }> }> = [
    {
      title: 'STUDY',
      items: [
        { id: 'bible', label: 'Bible', icon: BookOpen },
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
    navGroups.flatMap((g) => g.items).find((i) => i.id === section)?.label || 'Scriptura';

  const renderSidebarContent = (isMobileDrawer: boolean) => (
    <>
      <div className="px-4 py-4 border-b border-white/10 flex items-center justify-between lg:justify-center">
        <div className="text-left lg:text-center">
          <div className="font-serif-editorial text-2xl font-bold tracking-tight text-[#F6EAD4]">Scriptura</div>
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

      <div className="px-3.5 py-3 border-t border-white/10 text-[11px] space-y-0.5">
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
        <div className="text-[10px] text-[var(--sidebar-muted)] truncate">
          {driveState.connectedEmail ? `Drive: ${driveState.connectedEmail}` : 'Offline PWA · Local IndexedDB'}
        </div>
      </div>
    </>
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-paper)] text-[var(--ink-primary)]">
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
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Compact Mobile Header Bar (< lg) */}
        <header
          className="flex lg:hidden items-center justify-between px-3 py-2.5 text-[#F6EAD4] shrink-0 border-b border-white/10"
          style={{ background: 'linear-gradient(90deg, var(--sidebar-top), var(--sidebar-mid))' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-serif-editorial font-bold text-lg tracking-tight">Scriptura</span>
            <span className="text-xs text-[#E7C67A] truncate">· {activeNavLabel}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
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

        <main className="flex-1 min-h-0 overflow-hidden">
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
                setSection('wordStudies');
              }}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onCreateNoteForVerse={(cid, txt) =>
                createNote(`Study: ${formatCanonicalRef(cid)}`, 'Scripture Notes', `# ${formatCanonicalRef(cid)}\n\n> "${txt}"\n\n`)
              }
              onSaveCommentaryToNote={(entry: CommentaryEntry, refLabel: string) =>
                createNote(`${entry.source}: ${refLabel}`, 'Commentaries', `# ${refLabel} — ${entry.source}\n\n${entry.text}`)
              }
              onOpenTimelineEvent={(id) => {
                setSelectedTimelineEventId(id);
                setSection('timeline');
              }}
              onPinVerseToTimeline={async (cid, txt) => {
                const bk = cid.split('.')[0];
                const era = BOOK_CHRONOLOGY[bk];
                const ev: BiblicalEvent = {
                  id: `ev-user-${crypto.randomUUID().slice(0, 8)}`,
                  title: `Study Event: ${formatCanonicalRef(cid)}`,
                  category: era?.category || 'Personal',
                  description: `${formatCanonicalRef(cid)} — "${txt}"`,
                  dateDisplay: era?.dateRange || 'Personal Study',
                  yearNumeric: era?.anchorYear ?? -586,
                  dateBasis: 'estimated_historical',
                  dateExplanation: 'Pinned from Bible Reader.',
                  keyVerses: [cid],
                  isUserCreated: true,
                };
                await userDb.customTimelineEvents.put(ev);
                setSelectedTimelineEventId(ev.id);
                setSection('timeline');
              }}
              onGenerateFullStudySynthesis={handleGenerateFullStudySynthesis}
              onImportCustomBibleJson={handleImportCustomBibleJson}
            />
          )}

          {section === 'devotionals' && (
            <DevotionalsView
              onNavigateVerse={navigateToVerse}
              onJournalDevotional={(dev: DailyDevotional, tod) => {
                const r = tod === 'morning' ? dev.morning : dev.evening;
                createNote(
                  `Devotional: ${dev.dateLabel} (${tod === 'morning' ? 'Morning' : 'Evening'})`,
                  'Devotionals',
                  `# ${dev.dateLabel} — C. H. Spurgeon\n\n> "${r.quote}" — ${r.reference}\n\n## My Reflection\n\n`
                );
              }}
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'discover' && (
            <DiscoverSearchView
              primaryTranslation={primaryTranslation}
              onNavigateVerse={navigateToVerse}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setSection('topics');
              }}
              onOpenPerson={(id) => {
                setSelectedPersonId(id);
                setSection('people');
              }}
              onOpenPlace={(id) => {
                setSelectedPlaceId(id);
                setSection('places');
              }}
              onOpenWordStudy={(s) => {
                setSelectedStrongs(s);
                setSection('wordStudies');
              }}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onOpenLibraryDoc={(id) => {
                setSelectedLibraryDocId(id);
                setSection('library');
              }}
            />
          )}

          {section === 'assistant' && (
            <StudyAssistantView
              responses={assistantResponses}
              aiConfig={aiConfig}
              selectedVerseId={selectedVerseId}
              isRunningStudy={Boolean(runningJob && (runningJob.kind === 'studyAssistant' || runningJob.kind === 'studySynthesis'))}
              onAsk={handleAskAssistant}
              onNavigateVerse={navigateToVerse}
              onSaveResponseToNote={(res) => createNote(res.question, 'Study Assistant', res.answer)}
              onOpenSettings={() => setSection('settings')}
            />
          )}

          {section === 'notes' && (
            <PersonalNotesView
              notes={notes}
              selectedNoteId={selectedNoteId}
              topics={topics}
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
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setSection('topics');
              }}
            />
          )}

          {section === 'graph' && (
            <KnowledgeGraphView
              anchorVerseId={selectedVerseId}
              primaryTranslation={primaryTranslation}
              topics={topics}
              notes={notes}
              libraryDocs={libraryDocs}
              onNavigateVerse={navigateToVerse}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setSection('topics');
              }}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onOpenLibraryDoc={(id) => {
                setSelectedLibraryDocId(id);
                setSection('library');
              }}
              onOpenPerson={(id) => {
                setSelectedPersonId(id);
                setSection('people');
              }}
              onOpenPlace={(id) => {
                setSelectedPlaceId(id);
                setSection('places');
              }}
              onOpenWordStudy={(strongs) => {
                setSelectedStrongs(strongs);
                setSection('wordStudies');
              }}
            />
          )}

          {section === 'sermons' && (
            <SermonsView
              selectedVerseId={selectedVerseId}
              onNavigateVerse={navigateToVerse}
              onJournalSermon={(s) =>
                createNote(
                  `Sermon: ${s.title}`,
                  'Sermons',
                  `# ${s.title}\n**Speaker:** ${s.speaker}\n\n${s.summary}\n\n${s.refs.length ? `**Scriptures:** ${s.refs.map(formatCanonicalRef).join(', ')}\n\n` : ''}## Notes\n\n`
                )
              }
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'library' && (
            <ResearchLibraryView
              docs={libraryDocs}
              selectedDocId={selectedLibraryDocId}
              topics={topics}
              onSelectDoc={setSelectedLibraryDocId}
              onQueueUploadFiles={handleQueueLibraryFiles}
              onDeleteDoc={async (id) => {
                await userDb.libraryDocuments.delete(id);
                await reloadUserData();
              }}
              onNavigateVerse={navigateToVerse}
              onOpenTopic={(id) => {
                setSelectedTopicId(id);
                setSection('topics');
              }}
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'wordStudies' && (
            <WordStudiesView
              selectedStrongs={selectedStrongs}
              primaryTranslation={primaryTranslation}
              notes={notes}
              onSelectStrongs={setSelectedStrongs}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onAddNoteForWord={(w, sampleRefs) =>
                createNote(
                  `Word Study: ${w.originalScript} (${w.strongsNumber})`,
                  'Word Studies',
                  `# ${w.originalScript} — ${w.transliteration} (${w.strongsNumber})\n\n**Language:** ${w.language}\n**Definition:** ${w.shortDefinition}\n${w.fullDefinition ? `\n${w.fullDefinition}\n` : ''}${w.rootWord ? `\n**Root / Derivation:** ${w.rootWord}\n` : ''}${sampleRefs.length ? `\n**Key Passages:** ${sampleRefs.map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedEntityIds: [w.strongsNumber] }
                )
              }
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'topics' && (
            <TopicsView
              topics={topics}
              selectedTopicId={selectedTopicId}
              primaryTranslation={primaryTranslation}
              notes={notes}
              onSelectTopic={setSelectedTopicId}
              onCreateTopic={async (name, category, description) => {
                const maxNum = topics.reduce((m, t) => Math.max(m, t.chainNumber), 5333);
                const newTopic: BiblicalTopic = {
                  id: `t-user-${crypto.randomUUID().slice(0, 8)}`,
                  chainNumber: maxNum + 1,
                  name,
                  category,
                  description: description || 'Personal Thompson Chain study topic.',
                  keyVerses: [],
                  relatedTopics: [],
                  isUserCreated: true,
                };
                await userDb.customTopics.put(newTopic);
                await reloadUserData();
                setSelectedTopicId(newTopic.id);
              }}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onAddNoteForTopic={(t) =>
                createNote(
                  `Topic #${t.chainNumber}: ${t.name}`,
                  'Topics',
                  `# Chain #${t.chainNumber}: ${t.name}\n\n**Category:** ${t.category}\n${t.description ? `\n${t.description}\n` : ''}${t.keyVerses.length ? `\n**Key Scriptures:** ${t.keyVerses.slice(0, 8).map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedTopicIds: [t.id] }
                )
              }
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'people' && (
            <PeopleView
              selectedPersonId={selectedPersonId}
              primaryTranslation={primaryTranslation}
              notes={notes}
              onSelectPerson={setSelectedPersonId}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onAddNoteForPerson={(p, sampleRefs) =>
                createNote(
                  `Person Study: ${p.name}`,
                  'People',
                  `# ${p.name}\n${(p.alt || []).length ? `\n**Also known as:** ${(p.alt || []).join(', ')}\n` : ''}${p.bio ? `\n${p.bio}\n` : ''}${(p.rels || []).length ? `\n**Relationships:** ${(p.rels || []).slice(0, 10).map((r) => `${r.name} (${r.rel})`).join(', ')}\n` : ''}${sampleRefs.length ? `\n**Key Passages:** ${sampleRefs.map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedEntityIds: [p.id] }
                )
              }
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'places' && (
            <PlacesView
              selectedPlaceId={selectedPlaceId}
              primaryTranslation={primaryTranslation}
              notes={notes}
              onSelectPlace={setSelectedPlaceId}
              onNavigateVerse={navigateToVerse}
              onOpenNote={(id) => {
                setSelectedNoteId(id);
                setSection('notes');
              }}
              onAddNoteForPlace={(pl, sampleRefs) =>
                createNote(
                  `Place Study: ${pl.name}`,
                  'Places',
                  `# ${pl.name}\n${pl.type ? `\n**Type:** ${pl.type}\n` : ''}${pl.lat != null && pl.lon != null ? `**Coordinates:** ${pl.lat.toFixed(4)}° N, ${pl.lon.toFixed(4)}° E\n` : ''}${pl.desc ? `\n${pl.desc}\n` : ''}${sampleRefs.length ? `\n**Key Passages:** ${sampleRefs.map(formatCanonicalRef).join(', ')}\n` : ''}\n## My Notes\n\n`,
                  { linkedEntityIds: [pl.id] }
                )
              }
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'timeline' && (
            <TimelineView
              selectedEventId={selectedTimelineEventId}
              onSelectEvent={setSelectedTimelineEventId}
              onNavigateVerse={navigateToVerse}
              onCreateEvent={async (ev) => {
                const created: BiblicalEvent = {
                  ...ev,
                  id: `ev-user-${crypto.randomUUID().slice(0, 8)}`,
                  isUserCreated: true,
                };
                await userDb.customTimelineEvents.put(created);
                setSelectedTimelineEventId(created.id);
              }}
              onAskLocalAI={(p) => {
                setSection('assistant');
                handleAskAssistant(p, true);
              }}
            />
          )}

          {section === 'jobs' && (
            <JobsView
              jobs={jobs}
              onCancelJob={(id) => {
                pendingWorkRef.current.delete(id);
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
                if (job.resultSection === 'library' && job.resultTargetId) setSelectedLibraryDocId(job.resultTargetId);
                setSection(job.resultSection);
              }}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              colorScheme={colorScheme}
              aiConfig={aiConfig}
              driveState={driveState}
              passphrase={passphrase}
              primaryTranslation={primaryTranslation}
              onSetPrimaryTranslation={setPrimaryTranslation}
              onImportCustomBibleJson={handleImportCustomBibleJson}
              onDeleteCustomBible={handleDeleteCustomBible}
              onSetColorScheme={applyColorScheme}
              onUpdateAIConfig={setAiConfig}
              onUpdateDriveClientId={(cid) => setDriveState((prev) => ({ ...prev, clientId: cid }))}
              onUpdatePassphrase={setPassphrase}
              onConnectGoogleDrive={handleConnectGoogleDrive}
              onSyncGoogleDriveNow={handleSyncGoogleDriveNow}
              onDisconnectGoogleDrive={() => {
                disconnectPersonalGoogleDrive();
                setDriveState((prev) => ({ ...prev, connectedEmail: null }));
              }}
              onReloadUserData={reloadUserData}
            />
          )}
        </main>

        {/* Persistent Bottom Running-Job Status Bar */}
        {runningJob && (
          <div className="px-4 py-2 bg-[var(--bg-toolbar)] border-t border-[var(--border-warm)] flex items-center gap-3 text-xs shrink-0">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--bronze-btn)] shrink-0" />
            <span className="font-bold truncate">{runningJob.title}</span>
            <span className="text-[var(--ink-secondary)] truncate hidden md:inline">· {runningJob.statusMessage}</span>
            <div className="flex-1" />
            <div className="w-28 h-1.5 rounded-full bg-[var(--border-warm)] overflow-hidden">
              <div className="h-full bg-[var(--bronze-btn)]" style={{ width: `${Math.max(10, runningJob.progress * 100)}%` }} />
            </div>
            {queuedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[var(--bronze-btn)] text-white text-[10px] font-bold">
                +{queuedCount} queued
              </span>
            )}
            <button
              type="button"
              onClick={() => setSection('jobs')}
              className="font-bold text-[var(--bronze-btn)] cursor-pointer hover:underline"
            >
              View Jobs →
            </button>
          </div>
        )}

        {/* Floating Job Completion Notification Toast */}
        {jobToast && (
          <div className="fixed top-4 right-4 z-50 max-w-md p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-selected)] shadow-xl flex items-start gap-3">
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
                }
                setSection(jobToast.resultSection);
                setJobToast(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-[var(--bronze-btn)] text-white text-xs font-bold cursor-pointer shrink-0"
            >
              Open →
            </button>
            <button type="button" onClick={() => setJobToast(null)} className="p-0.5 cursor-pointer" aria-label="Dismiss">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
