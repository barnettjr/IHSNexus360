import type {
  BiblicalEvent,
  BiblicalTopic,
  CommentaryEntry,
  LexiconWord,
  LibraryDocument,
  LocalAIConfig,
  LocalAIResponse,
  PersonalNote,
  ScriptureConnection,
  StudyResponseSection,
} from '../types/models';
import {
  BOOK_CHRONOLOGY,
  extractScriptureReferences,
  formatCanonicalRef,
  validateScriptureReferences,
} from '../data/books';
import {
  getConnectionsForVerse,
  getVerseTextSync,
  loadBibleTranslation,
  loadCommentariesForVerse,
  loadPeople,
  loadPlaces,
  loadStepBibleInterlinear,
  loadStrongsLexicon,
  loadTimelineEvents,
  loadTopics,
} from './dataLoader';
import {
  STREAM_BY_ID,
  formatSynchronologyRagContext,
  formatYearRange,
  getSynchronologyForVerse,
  loadSynchronologyEntries,
} from './synchronologyEngine';
import {
  EMPTY_STUDY_SECTIONS,
  formatBookOverviewRagContext,
  formatStudySectionsRagContext,
  loadBookOverviews,
  loadStudySections,
} from './studySectionsEngine';
import { guardedLocalLLMFetch } from './privacyGuard';
import { userDb } from '../db/storage';

function safeId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // fallback below
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = globalThis.setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`)), ms);
      }),
    ]);
  } finally {
    if (timer) globalThis.clearTimeout(timer);
  }
}

// Strip reasoning tags (<think>...</think> and Gemma 4 <|channel>thought...<channel|>)
function stripThinkingTags(raw: string): string {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\|channel>thought[\s\S]*?<channel\|>/gi, '')
    .replace(/<\|channel>[a-zA-Z0-9_]+/gi, '')
    .replace(/<channel\|>/gi, '')
    .replace(/<\|message\|>/gi, '')
    .trim();
  return cleaned || raw.trim();
}

function parseMarkdownSections(text: string): { summary: string; sections: StudyResponseSection[] } {
  const lines = text.split('\n');
  let summary = '';
  const sections: StudyResponseSection[] = [];
  let curTitle: string | null = null;
  let curLines: string[] = [];
  const accents: Array<'gold' | 'blue' | 'purple' | 'green'> = ['gold', 'purple', 'blue', 'green'];

  const flush = () => {
    const body = curLines.join('\n').trim();
    if (curTitle && body) {
      sections.push({
        title: curTitle,
        accent: accents[sections.length % accents.length],
        body,
      });
    } else if (!curTitle && body && !summary) {
      summary = body;
    }
    curLines = [];
  };

  for (const line of lines) {
    const m = line.match(/^#{1,3}\s+(.+)$/);
    if (m) {
      flush();
      curTitle = m[1].trim();
    } else {
      curLines.push(line);
    }
  }
  flush();

  if (!summary && sections.length > 0) {
    summary = sections[0].body.slice(0, 260) + (sections[0].body.length > 260 ? '…' : '');
  }
  return { summary, sections };
}

export async function testLocalLLMConnection(config: LocalAIConfig): Promise<{ ok: boolean; message: string }> {
  if (!config.enabled || config.provider === 'deterministic') {
    return { ok: true, message: 'Deterministic Local Engine active (100% offline, zero AI required).' };
  }
  if (config.provider === 'webgpu') {
    const navGpu = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu : undefined;
    if (!navGpu) {
      return { ok: false, message: 'WebGPU is not enabled in this browser. Deterministic Local Mode (100% offline) is recommended on mobile.' };
    }
    try {
      const adapter = await withTimeout(navGpu.requestAdapter(), 4000, 'WebGPU adapter check');
      return adapter
        ? { ok: true, message: `WebGPU GPU adapter detected! Ready to run ${config.webgpuModel} locally in-browser.` }
        : { ok: false, message: 'No compatible WebGPU adapter found on this device. Switch to Deterministic Local Mode or desktop Chrome/Edge.' };
    } catch {
      return { ok: false, message: 'WebGPU could not initialize on this device. Deterministic Local Mode remains fully available offline.' };
    }
  }

  try {
    const base = config.endpoint.replace(/\/+$/, '');
    const probeUrl = config.provider === 'ollama' ? `${base}/api/tags` : `${base}/v1/models`;
    const resp = await guardedLocalLLMFetch(probeUrl, { method: 'GET' }, 5000);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return { ok: true, message: `Connected to local ${config.provider.toUpperCase()} at ${base} (${config.model}).` };
  } catch (err) {
    return {
      ok: false,
      message: `Could not reach ${config.endpoint}. Make sure ${config.provider.toUpperCase()} is running locally with CORS enabled for this site. (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

/**
 * Stall-aware promise timeout: only rejects if no progress heartbeat fires for `stallMs`,
 * or if overall wall-clock exceeds `maxMs`. Prevents killing active WebGPU downloads/streaming!
 */
async function withActivityTimeout<T>(
  work: (heartbeat: () => void) => Promise<T>,
  stallMs: number,
  maxMs: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    let maxTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (stallTimer) globalThis.clearTimeout(stallTimer);
      if (maxTimer) globalThis.clearTimeout(maxTimer);
    };

    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    const resetStall = () => {
      if (settled) return;
      if (stallTimer) globalThis.clearTimeout(stallTimer);
      stallTimer = globalThis.setTimeout(
        () => fail(`${label} stalled with no progress for ${Math.round(stallMs / 1000)}s.`),
        stallMs
      );
    };

    maxTimer = globalThis.setTimeout(
      () => fail(`${label} exceeded maximum runtime (${Math.round(maxMs / 1000)}s).`),
      maxMs
    );
    resetStall();

    work(resetStall).then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

// Optional WebGPU engine cache (loaded lazily via ESM CDN only if user chooses WebGPU mode)
type WebGpuChunk = { choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }> };
let webGpuEngine: {
  modelId: string;
  chat: {
    completions: {
      create: (req: unknown) => Promise<WebGpuChunk | AsyncIterable<WebGpuChunk>>;
    };
  };
} | null = null;

async function invokeWebGpuLLM(
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  onProgress?: (pct: number, text: string) => void
): Promise<string> {
  const navGpu = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu : undefined;
  if (!navGpu) {
    throw new Error('WebGPU is not available in this mobile/desktop browser.');
  }
  const adapter = await withTimeout(navGpu.requestAdapter(), 5000, 'WebGPU adapter check');
  if (!adapter) {
    throw new Error('No WebGPU hardware adapter available on this device.');
  }
  if (!webGpuEngine || webGpuEngine.modelId !== modelId) {
    onProgress?.(0.1, `Loading WebGPU local model (${modelId}) — first run downloads & caches weights locally...`);
    const webllmUrl = 'https://esm.run/@mlc-ai/web-llm';
    const mod = (await withTimeout(import(/* @vite-ignore */ webllmUrl), 45000, 'WebLLM module load')) as {
      CreateMLCEngine: (
        id: string,
        opts?: { initProgressCallback?: (r: { progress?: number; text?: string }) => void }
      ) => Promise<typeof webGpuEngine>;
    };
    // Stall timeout (180s without progress, 15m max) so large first-time model downloads finish cleanly
    const eng = await withActivityTimeout(
      (heartbeat) =>
        mod.CreateMLCEngine(modelId, {
          initProgressCallback: (r) => {
            heartbeat();
            onProgress?.(0.1 + (r.progress || 0) * 0.55, r.text || 'Preparing local WebGPU weights...');
          },
        }),
      180000,
      900000,
      'WebGPU model initialization'
    );
    if (!eng) throw new Error('Failed to initialize WebGPU engine.');
    webGpuEngine = { ...eng, modelId };
  }

  // Trim oversized context slightly for WebGPU so prompt prefill stays snappy on browser GPUs
  const compactPrompt = userPrompt.length > 5200 ? `${userPrompt.slice(0, 5200)}\n\n[Additional sources summarized for fast local WebGPU inference.]` : userPrompt;
  onProgress?.(0.68, `Running ${modelId} locally on your GPU (streaming tokens)...`);

  // Stream tokens with an activity-resettable stall timeout (180s prefill / stall, 10m max)
  return await withActivityTimeout(
    async (heartbeat) => {
      const resp = await webGpuEngine!.chat.completions.create({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: compactPrompt },
        ],
        temperature: 0.3,
        max_tokens: 1100,
        stream: true,
      });

      // Handle async iterable stream (standard @mlc-ai/web-llm streaming)
      if (resp && typeof (resp as AsyncIterable<WebGpuChunk>)[Symbol.asyncIterator] === 'function') {
        let fullText = '';
        let chunkCount = 0;
        for await (const chunk of resp as AsyncIterable<WebGpuChunk>) {
          const delta = chunk.choices?.[0]?.delta?.content || chunk.choices?.[0]?.message?.content || '';
          if (delta) {
            fullText += delta;
            chunkCount++;
            heartbeat();
            if (chunkCount === 1 || chunkCount % 16 === 0) {
              const pct = Math.min(0.96, 0.7 + (chunkCount / 900) * 0.26);
              onProgress?.(pct, `Generating locally on GPU (${chunkCount} tokens)...`);
            }
          }
        }
        return fullText;
      }

      // Fallback if runtime returned a non-streaming completion object
      heartbeat();
      return (resp as WebGpuChunk)?.choices?.[0]?.message?.content || '';
    },
    180000,
    600000,
    'WebGPU local inference'
  );
}

async function invokeLoopbackLLM(config: LocalAIConfig, systemPrompt: string, userPrompt: string): Promise<string> {
  const base = config.endpoint.replace(/\/+$/, '');
  // Fast 3.5s reachability preflight so phones without a local server never hang!
  const probeUrl = config.provider === 'ollama' ? `${base}/api/tags` : `${base}/v1/models`;
  const probe = await guardedLocalLLMFetch(probeUrl, { method: 'GET' }, 3500);
  if (!probe.ok) throw new Error(`Local server unreachable (HTTP ${probe.status})`);

  const url = config.provider === 'ollama' ? `${base}/api/chat` : `${base}/v1/chat/completions`;
  const body =
    config.provider === 'ollama'
      ? {
          model: config.model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }
      : {
          model: config.model,
          stream: false,
          temperature: 0.3,
          max_tokens: 1400,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        };

  const resp = await guardedLocalLLMFetch(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    180000
  );
  if (!resp.ok) throw new Error(`Local server returned HTTP ${resp.status}`);
  const json = (await resp.json()) as {
    message?: { content?: string };
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = config.provider === 'ollama' ? json.message?.content : json.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty response from local model.');
  return content;
}

const SYSTEM_PROMPT =
  'You are IHS Nexus 360, a private, 100% local biblical research assistant. Rely strictly on the provided verified Scripture, STEPBible original-language lexicon, Thompson Chain topics, classic commentaries, and user notes. Never fabricate Bible references. Clearly distinguish explicit biblical statements, historical context, lexical definitions, and theological interpretation. Format with clear Markdown ## headings.';

export async function generateFullVerseStudySynthesis(
  verseId: string,
  translationCode: string,
  config: LocalAIConfig,
  onProgress?: (pct: number, text: string) => void
): Promise<LocalAIResponse> {
  const refLabel = formatCanonicalRef(verseId);
  const question = `Full Study Synthesis: ${refLabel}`;
  onProgress?.(0.15, `Gathering linked Scriptures, Topics, Commentaries, Notes & Lexicon for ${refLabel}...`);

  const [bookId, chStr, vsStr] = verseId.split('.');
  const ch = Number(chStr) || 1;
  const vs = Number(vsStr) || 1;
  const bible = await loadBibleTranslation(translationCode);
  const chapterTexts = bible[bookId]?.[ch - 1] || [];
  const primaryText = chapterTexts[vs - 1] || getVerseTextSync('KJV', verseId);

  const surrounding: Array<{ cid: string; text: string }> = [];
  for (let v = Math.max(1, vs - 2); v <= Math.min(chapterTexts.length, vs + 2); v++) {
    surrounding.push({ cid: `${bookId}.${ch}.${v}`, text: chapterTexts[v - 1] });
  }

  const [connections, allTopics, commentaries, interlinear, allEvents, syncEntries, studySections, bookOverviews, notes, docs] = await Promise.all([
    getConnectionsForVerse(verseId).catch(() => []),
    loadTopics().catch(() => []),
    loadCommentariesForVerse(verseId).catch(() => []),
    loadStepBibleInterlinear(verseId).catch(() => []),
    loadTimelineEvents().catch(() => []),
    loadSynchronologyEntries().catch(() => []),
    loadStudySections().catch(() => EMPTY_STUDY_SECTIONS),
    loadBookOverviews().catch(() => []),
    userDb.notes.where('linkedRefs').equals(verseId).toArray().catch(() => []),
    userDb.libraryDocuments.where('linkedRefs').equals(verseId).toArray().catch(() => []),
  ]);

  const priority = ['prophecy_fulfillment', 'direct_quotation', 'parallel_passage', 'typology', 'thematic'];
  const sortedConns = [...connections].sort((a, b) => {
    const ai = priority.indexOf(a.relationshipType);
    const bi = priority.indexOf(b.relationshipType);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  const topConns = sortedConns.slice(0, 12);

  const chPrefix = `${bookId}.${ch}.`;
  const exactTopics = allTopics.filter((t) => t.keyVerses.includes(verseId));
  const chTopics = allTopics.filter(
    (t) => !exactTopics.some((e) => e.id === t.id) && t.keyVerses.some((v) => v.startsWith(chPrefix))
  );
  const linkedTopics = [...exactTopics, ...chTopics].slice(0, 10);

  const lexWords: LexiconWord[] = [];
  const seenStrongs = new Set<string>();
  for (const tok of interlinear) {
    if (tok.lexicon && tok.strongsNumber && !seenStrongs.has(tok.strongsNumber)) {
      seenStrongs.add(tok.strongsNumber);
      lexWords.push(tok.lexicon);
    }
  }

  const era = BOOK_CHRONOLOGY[bookId];
  const matchingEvents = allEvents
    .filter((ev) => ev.keyVerses.includes(verseId) || ev.keyVerses.some((k) => k.startsWith(`${bookId}.`)))
    .slice(0, 3);
  const verseSync = syncEntries.length > 0 ? getSynchronologyForVerse(verseId, syncEntries, 'historical') : null;
  const syncRagBlock = syncEntries.length > 0 ? formatSynchronologyRagContext(verseId, question, syncEntries) : '';
  const bookOverviewRag = formatBookOverviewRagContext(bookId, bookOverviews);
  const studyRagBlock = [bookOverviewRag, formatStudySectionsRagContext(verseId, primaryText, question, studySections)]
    .filter(Boolean)
    .join('\n');

  const citedBase = Array.from(new Set([verseId, ...surrounding.map((s) => s.cid), ...topConns.map((c) => c.otherRef)]));

  const buildDeterministic = (warning?: string): LocalAIResponse => {
    const sections: StudyResponseSection[] = [];
    const summary = `**${refLabel}** — "${primaryText}" Synthesized from ${topConns.length} linked scriptures, ${linkedTopics.length} Thompson Chain topics, ${commentaries.length} commentaries, ${notes.length} personal notes, and ${lexWords.length} STEPBible original-language words.`;

    const overviewParts: string[] = [];
    if (era) overviewParts.push(`**Historical Era:** ${era.era} (${era.dateRange})\n${era.historicalSetting}`);
    if (verseSync && (verseSync.rulingEmpires.length > 0 || verseSync.contemporaryLeaders.length > 0)) {
      const empLine =
        verseSync.rulingEmpires.length > 0
          ? `• **Parallel World Empires:** ${verseSync.rulingEmpires
              .slice(0, 4)
              .map((e) => `${e.title} (${formatYearRange(e.historicalStart, e.historicalEnd)})`)
              .join('; ')}`
          : '';
      const contempLine =
        verseSync.contemporaryLeaders.length > 0
          ? `• **Contemporaries on the Stream of Time:** ${verseSync.contemporaryLeaders
              .slice(0, 5)
              .map((e) => `${e.title} [${STREAM_BY_ID[e.stream].shortLabel}]`)
              .join('; ')}`
          : '';
      const danLine = verseSync.danielKingdom ? `• **Daniel 2 / 7 Prophetic Era:** ${verseSync.danielKingdom}` : '';
      overviewParts.push(
        [
          `**Adams Synchronology (Hist: ${verseSync.historicalYearLabel} · Ussher: ${verseSync.ussherYearLabel}):**`,
          danLine,
          empLine,
          contempLine,
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
    if (matchingEvents.length > 0) {
      overviewParts.push(
        '**Timeline Anchors:**\n' + matchingEvents.map((e) => `• **${e.title}** (${e.dateDisplay}): ${e.description}`).join('\n')
      );
    }
    if (surrounding.length > 0) {
      overviewParts.push(
        '**Immediate Literary Context:**\n' +
          surrounding.map((s) => `${s.cid === verseId ? '▸ ' : '• '}**${formatCanonicalRef(s.cid)}** — "${s.text}"`).join('\n')
      );
    }
    sections.push({ title: '1. Passage Overview & Historical Context', accent: 'gold', body: overviewParts.join('\n\n') });

    if (lexWords.length > 0) {
      sections.push({
        title: '2. STEPBible Original-Language & Lexical Insights',
        accent: 'purple',
        body: lexWords
          .map(
            (w) =>
              `• **${w.originalScript}** (*${w.transliteration}*, \`${w.strongsNumber}\`, ${w.language}${w.partOfSpeech ? ` · ${w.partOfSpeech}` : ''}): ${w.shortDefinition}. ${w.fullDefinition}`
          )
          .join('\n\n'),
      });
    }

    const connBlocks: string[] = [];
    if (topConns.length > 0) {
      connBlocks.push(
        '**Linked Scriptures:**\n' +
          topConns
            .map((c) => `• **${c.otherLabel}** (*${c.relationshipType.replace(/_/g, ' ')}*): ${c.explanation}`)
            .join('\n')
      );
    }
    if (linkedTopics.length > 0) {
      connBlocks.push(
        '**Linked Thompson Chain Topics:**\n' +
          linkedTopics
            .map(
              (t) =>
                `• **Chain #${t.chainNumber} ${t.name}** (${t.category}): ${t.description} — *Key verses: ${t.keyVerses.slice(0, 5).map(formatCanonicalRef).join(', ')}*`
            )
            .join('\n')
      );
    }
    if (connBlocks.length > 0) {
      sections.push({ title: '3. Connected Scriptures & Thompson Topic Chains', accent: 'blue', body: connBlocks.join('\n\n') });
    }

    if (studyRagBlock) {
      sections.push({
        title: 'Study Sections Reference (Prophecies, Gospel Harmony, Dictionary, Prayers & Measures)',
        accent: 'purple',
        body: studyRagBlock,
      });
    }

    if (commentaries.length > 0) {
      sections.push({
        title: '4. Classic Commentary Synthesis',
        accent: 'gold',
        body: commentaries.map((c) => `**${c.source}**\n${c.text}`).join('\n\n'),
      });
    }

    const personalBlocks: string[] = [];
    if (notes.length > 0) {
      personalBlocks.push(
        '**Your Personal Notes:**\n' +
          notes.map((n) => `• **${n.title}** (*${n.folder}*): ${n.content.slice(0, 320)}`).join('\n\n')
      );
    }
    if (docs.length > 0) {
      personalBlocks.push(
        '**Research Library Documents:**\n' +
          docs.map((d) => `• **${d.title}** (${d.fileType}): ${d.extractedText.slice(0, 260)}`).join('\n\n')
      );
    }
    if (personalBlocks.length > 0) {
      sections.push({ title: '5. Your Personal Notes & Research Library', accent: 'green', body: personalBlocks.join('\n\n') });
    }

    return {
      id: safeId('res'),
      question,
      anchorRef: verseId,
      mode: 'deterministic_local',
      modelUsed: 'Full Local Study Synthesis Engine (Zero Cloud AI)',
      summary,
      sections,
      answer: [summary, ...sections.map((s) => `## ${s.title}\n${s.body}`)].join('\n\n'),
      citedRefs: citedBase,
      lexicalWords: lexWords,
      invalidRefsStripped: [],
      warning,
      timestamp: Date.now(),
    };
  };

  if (!config.enabled || config.provider === 'deterministic') {
    onProgress?.(1, 'Completed deterministic full study synthesis.');
    return buildDeterministic();
  }

  // Construct grounded prompt with ALL linked sources
  const contextText = [
    `Primary Verse (${refLabel}, ${translationCode}): "${primaryText}"`,
    era ? `Historical Era: ${era.era} (${era.dateRange}) — ${era.historicalSetting}` : '',
    syncRagBlock ? `Adams Synchronology & Parallel World History:\n${syncRagBlock}` : '',
    matchingEvents.length > 0
      ? `Timeline Events: ${matchingEvents.map((e) => `${e.title} (${e.dateDisplay})`).join(' | ')}`
      : '',
    lexWords.length > 0
      ? `Original-Language Lexicon:\n${lexWords.slice(0, 10).map((w) => `- ${w.originalScript} (${w.transliteration}, ${w.strongsNumber}, ${w.partOfSpeech || w.language}): ${w.shortDefinition}`).join('\n')}`
      : '',
    topConns.length > 0
      ? `Linked Scriptures:\n${topConns.slice(0, 10).map((c) => `- ${c.otherLabel} (${c.relationshipType}): ${c.explanation}`).join('\n')}`
      : '',
    linkedTopics.length > 0
      ? `Linked Thompson Chain Topics:\n${linkedTopics.slice(0, 8).map((t) => `- Chain #${t.chainNumber} ${t.name}: ${t.description}`).join('\n')}`
      : '',
    studyRagBlock ? `Study Sections Reference (Prophecies, Gospel Harmony, Prayers, Dictionary & Measures):\n${studyRagBlock}` : '',
    commentaries.length > 0
      ? `Classic Commentaries:\n${commentaries.slice(0, 2).map((c) => `- ${c.source}: ${c.text.slice(0, 500)}`).join('\n')}`
      : '',
    notes.length > 0
      ? `Personal Notes:\n${notes.slice(0, 3).map((n) => `- ${n.title}: ${n.content.slice(0, 300)}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const userPrompt = `Create a structured, scholarly Bible study for ${refLabel} synthesizing ALL provided local sources under these Markdown ## headings:
## 1. Passage Overview & Historical Context
## 2. Original-Language & Lexical Insights
## 3. Connected Scripture & Thompson Topic Chains
## 4. Classic Commentary Synthesis
## 5. Integration with Personal Notes & Application

Verified Local Sources:
${contextText}`;

  try {
    const raw =
      config.provider === 'webgpu'
        ? await invokeWebGpuLLM(config.webgpuModel, SYSTEM_PROMPT, userPrompt, onProgress)
        : await invokeLoopbackLLM(config, SYSTEM_PROMPT, userPrompt);
    const cleaned = stripThinkingTags(raw);
    const val = validateScriptureReferences(cleaned);
    let safeText = cleaned;
    for (const bad of val.invalidRaw) {
      safeText = safeText.replaceAll(bad, `[Unverified ref removed: ${bad}]`);
    }
    const parsed = parseMarkdownSections(safeText);
    return {
      id: safeId('res'),
      question,
      anchorRef: verseId,
      mode: config.provider === 'webgpu' ? 'local_webgpu' : 'local_loopback',
      modelUsed:
        config.provider === 'webgpu'
          ? `In-Browser WebGPU · ${config.webgpuModel}`
          : `${config.provider.toUpperCase()} · ${config.model}`,
      summary: parsed.summary,
      sections: parsed.sections,
      answer: safeText,
      citedRefs: Array.from(new Set([...citedBase, ...val.valid])),
      lexicalWords: lexWords,
      invalidRefsStripped: val.invalidRaw,
      timestamp: Date.now(),
    };
  } catch (err) {
    return buildDeterministic(
      `Local ${config.provider.toUpperCase()} unavailable (${err instanceof Error ? err.message : String(err)}). Showing full deterministic local synthesis (zero cloud AI).`
    );
  }
}

export async function askLocalStudyAssistant(
  question: string,
  contextVerseId: string,
  translationCode: string,
  config: LocalAIConfig,
  useEntireAppScope: boolean,
  onProgress?: (pct: number, text: string) => void
): Promise<LocalAIResponse> {
  onProgress?.(0.2, 'Retrieving relevant Scriptures, Topics, Notes & Lexicon locally...');
  const mentionedRefs = extractScriptureReferences(question);
  const anchorRef = mentionedRefs[0] || contextVerseId;

  const [bible, allTopics, allNotes, allDocs, interlinear, conns, strongsData, allPeople, allPlaces, syncEntries, studySections] = await Promise.all([
    loadBibleTranslation(translationCode).catch(() => ({} as Record<string, string[][]>)),
    loadTopics().catch(() => []),
    userDb.notes.toArray().catch(() => []),
    userDb.libraryDocuments.toArray().catch(() => []),
    loadStepBibleInterlinear(anchorRef).catch(() => []),
    getConnectionsForVerse(anchorRef).catch(() => []),
    loadStrongsLexicon().catch(() => ({ list: [] as LexiconWord[], map: new Map<string, LexiconWord>() })),
    loadPeople().catch(() => []),
    loadPlaces().catch(() => []),
    loadSynchronologyEntries().catch(() => []),
    loadStudySections().catch(() => EMPTY_STUDY_SECTIONS),
  ]);

  const stopWords = new Set([
    'what', 'does', 'bible', 'about', 'with', 'from', 'that', 'this', 'explain', 'summarize',
    'provide', 'thorough', 'biblical', 'study', 'theological', 'synthesis', 'meaning', 'total',
    'occurrences', 'across', 'verses', 'their', 'where', 'when', 'which', 'have', 'into',
    'history', 'comprehensive', 'significance', 'known', 'relationships', 'passages', 'description',
    'located', 'historical', 'geographical', 'major', 'events', 'occurred', 'here', 'theme',
  ]);
  const qTerms = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !stopWords.has(t));

  // Extract explicit Strong's numbers mentioned in question (e.g. G2962, H430)
  const mentionedStrongs = Array.from(new Set((question.match(/\b[GH]\d{1,5}\b/gi) || []).map((s) => s.toUpperCase())));

  // Retrieve matching verses across Bible (defensively guarded for custom imported JSONs)
  const retrievedVerses: Array<{ cid: string; text: string }> = [];
  const seenV = new Set<string>();
  const addV = (cid: string) => {
    if (seenV.has(cid)) return;
    const t = getVerseTextSync(translationCode, cid);
    if (t) {
      seenV.add(cid);
      retrievedVerses.push({ cid, text: t });
    }
  };
  for (const r of mentionedRefs) addV(r);
  if (!useEntireAppScope || mentionedRefs.length === 0) addV(anchorRef);

  if (qTerms.length > 0 && retrievedVerses.length < 8) {
    outer: for (const [bk, chaps] of Object.entries(bible)) {
      if (!Array.isArray(chaps)) continue;
      for (let ci = 0; ci < chaps.length; ci++) {
        const vsArr = chaps[ci];
        if (!Array.isArray(vsArr)) continue;
        for (let vi = 0; vi < vsArr.length; vi++) {
          const vText = vsArr[vi];
          if (typeof vText !== 'string') continue;
          const low = vText.toLowerCase();
          const hits = qTerms.filter((term) => low.includes(term)).length;
          if (hits >= Math.min(2, qTerms.length)) {
            addV(`${bk}.${ci + 1}.${vi + 1}`);
            if (retrievedVerses.length >= 10) break outer;
          }
        }
      }
    }
  }

  const matchedTopics: BiblicalTopic[] = allTopics
    .filter((t) => qTerms.some((term) => t.name.toLowerCase().includes(term)) || t.keyVerses.includes(anchorRef))
    .slice(0, 6);

  const matchedNotes: PersonalNote[] = allNotes
    .filter((n) => qTerms.some((term) => n.title.toLowerCase().includes(term) || n.content.toLowerCase().includes(term)))
    .slice(0, 4);

  const matchedDocs: LibraryDocument[] = allDocs
    .filter((d) => qTerms.some((term) => d.title.toLowerCase().includes(term) || d.extractedText.toLowerCase().includes(term)))
    .slice(0, 3);

  const lexByStrongs = new Map<string, LexiconWord>();
  for (const s of mentionedStrongs) {
    const w = strongsData.map.get(s);
    if (w) lexByStrongs.set(w.strongsNumber, w);
  }
  for (const tok of interlinear) {
    if (tok.lexicon && !lexByStrongs.has(tok.lexicon.strongsNumber)) {
      lexByStrongs.set(tok.lexicon.strongsNumber, tok.lexicon);
    }
  }
  const lexWords: LexiconWord[] = Array.from(lexByStrongs.values()).slice(0, 8);

  const qLower = question.toLowerCase();
  const matchedPeople = allPeople
    .filter((p) => {
      const base = p.name.split('(')[0].trim();
      return base.length >= 4 && new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(qLower);
    })
    .slice(0, 4);
  const matchedPlaces = allPlaces
    .filter((pl) => {
      const base = pl.name.split('(')[0].trim();
      return base.length >= 4 && new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(qLower);
    })
    .slice(0, 4);

  const syncRagContext = syncEntries.length > 0 ? formatSynchronologyRagContext(anchorRef, question, syncEntries) : '';
  const anchorText = getVerseTextSync(translationCode, anchorRef);
  const studyRagContext = formatStudySectionsRagContext(anchorRef, anchorText, question, studySections);

  const buildDet = (warning?: string): LocalAIResponse => {
    const sections: StudyResponseSection[] = [];
    if (lexWords.length > 0 && mentionedStrongs.length > 0) {
      sections.push({
        title: 'Original-Language Lexicon Analysis',
        accent: 'purple',
        body: lexWords
          .map(
            (w) =>
              `• **${w.originalScript}** (*${w.transliteration}*, \`${w.strongsNumber}\`, ${w.language}): **${w.shortDefinition}**. ${w.fullDefinition || ''}${w.rootWord ? ` *(Root: ${w.rootWord})*` : ''}`
          )
          .join('\n\n'),
      });
    }
    if (matchedPeople.length > 0) {
      sections.push({
        title: 'Biblical People & Biographical Context',
        accent: 'gold',
        body: matchedPeople
          .map(
            (p) =>
              `• **${p.name}**${(p.alt || []).length ? ` *(also ${(p.alt || []).join(', ')})*` : ''}: ${p.bio || 'Mentioned across Scripture.'}${(p.rels || []).length ? `\n  Relationships: ${(p.rels || []).slice(0, 8).map((r) => `${r.name} (${r.rel})`).join(', ')}` : ''}`
          )
          .join('\n\n'),
      });
    }
    if (matchedPlaces.length > 0) {
      sections.push({
        title: 'Biblical Geography & Historical Setting',
        accent: 'green',
        body: matchedPlaces
          .map(
            (pl) =>
              `• **${pl.name}**${pl.type ? ` *(${pl.type})*` : ''}${pl.lat != null && pl.lon != null ? ` · \`${pl.lat.toFixed(3)}°N, ${pl.lon.toFixed(3)}°E\`` : ''}: ${pl.desc || 'Biblical location recorded in Scripture.'}`
          )
          .join('\n\n'),
      });
    }
    if (syncRagContext) {
      sections.push({
        title: 'Adams Synchronology & Parallel World History',
        accent: 'blue',
        body: syncRagContext
          .split('\n')
          .map((l) => `• ${l}`)
          .join('\n'),
      });
    }
    if (studyRagContext) {
      sections.push({
        title: 'Study Sections Reference (Prophecies, Gospel Harmony, Dictionary, Prayers & Measures)',
        accent: 'purple',
        body: studyRagContext,
      });
    }
    if (retrievedVerses.length > 0) {
      sections.push({
        title: 'Scripture Witness',
        accent: 'gold',
        body: retrievedVerses.slice(0, 8).map((v) => `• **${formatCanonicalRef(v.cid)}** — "${v.text}"`).join('\n\n'),
      });
    }
    if (conns.length > 0) {
      sections.push({
        title: 'Verified Cross-References & Parallels',
        accent: 'blue',
        body: conns.slice(0, 8).map((c) => `• **${c.otherLabel}** (*${c.relationshipType.replace(/_/g, ' ')}*): ${c.explanation}`).join('\n\n'),
      });
    }
    if (matchedTopics.length > 0) {
      sections.push({
        title: 'Related Thompson Chain Topics',
        accent: 'purple',
        body: matchedTopics.map((t) => `• **Chain #${t.chainNumber} ${t.name}** (${t.category}): ${t.description}`).join('\n\n'),
      });
    }
    if (matchedNotes.length > 0 || matchedDocs.length > 0) {
      sections.push({
        title: 'Your Personal Notes & Research Library',
        accent: 'green',
        body: [
          ...matchedNotes.map((n) => `• **Note: ${n.title}** — ${n.content.slice(0, 240)}`),
          ...matchedDocs.map((d) => `• **Doc: ${d.title}** — ${d.extractedText.slice(0, 220)}`),
        ].join('\n\n'),
      });
    }
    const summary = `Synthesized locally from ${retrievedVerses.length} Scripture passages, ${matchedTopics.length} Thompson topics, ${lexWords.length} lexicon entries, and ${matchedNotes.length + matchedDocs.length} personal research items (100% offline, zero cloud AI).`;
    return {
      id: safeId('res'),
      question,
      anchorRef,
      mode: 'deterministic_local',
      modelUsed: 'Verified Local Retrieval Engine (Zero Cloud AI)',
      summary,
      sections,
      answer: [summary, ...sections.map((s) => `## ${s.title}\n${s.body}`)].join('\n\n'),
      citedRefs: retrievedVerses.map((v) => v.cid),
      lexicalWords: lexWords,
      invalidRefsStripped: [],
      warning,
      timestamp: Date.now(),
    };
  };

  if (!config.enabled || config.provider === 'deterministic') {
    return buildDet();
  }

  const prompt = `Study Question: ${question}
Scope: ${useEntireAppScope ? 'Entire Local Study Library' : formatCanonicalRef(anchorRef)}

Retrieved Local Scripture:
${retrievedVerses.map((v) => `- ${formatCanonicalRef(v.cid)}: "${v.text}"`).join('\n')}

${matchedTopics.length > 0 ? `Related Topics:\n${matchedTopics.map((t) => `- #${t.chainNumber} ${t.name}: ${t.description}`).join('\n')}` : ''}
${matchedNotes.length > 0 ? `Personal Notes:\n${matchedNotes.map((n) => `- ${n.title}: ${n.content.slice(0, 260)}`).join('\n')}` : ''}
${lexWords.length > 0 ? `Verified Lexicon:\n${lexWords.map((w) => `- ${w.originalScript} (${w.strongsNumber}): ${w.shortDefinition}`).join('\n')}` : ''}
${syncRagContext ? `Verified Adams Synchronology & World History:\n${syncRagContext}` : ''}
${studyRagContext ? `Verified Study Sections Reference:\n${studyRagContext}` : ''}

Answer thoroughly with Markdown ## headings and cite supporting Scripture references.`;

  try {
    const raw =
      config.provider === 'webgpu'
        ? await invokeWebGpuLLM(config.webgpuModel, SYSTEM_PROMPT, prompt, onProgress)
        : await invokeLoopbackLLM(config, SYSTEM_PROMPT, prompt);
    const cleaned = stripThinkingTags(raw);
    const val = validateScriptureReferences(cleaned);
    let safeText = cleaned;
    for (const bad of val.invalidRaw) {
      safeText = safeText.replaceAll(bad, `[Unverified ref removed: ${bad}]`);
    }
    const parsed = parseMarkdownSections(safeText);
    return {
      id: safeId('res'),
      question,
      anchorRef,
      mode: config.provider === 'webgpu' ? 'local_webgpu' : 'local_loopback',
      modelUsed:
        config.provider === 'webgpu'
          ? `In-Browser WebGPU · ${config.webgpuModel}`
          : `${config.provider.toUpperCase()} · ${config.model}`,
      summary: parsed.summary,
      sections: parsed.sections,
      answer: safeText,
      citedRefs: Array.from(new Set([...retrievedVerses.map((v) => v.cid), ...val.valid])),
      lexicalWords: lexWords,
      invalidRefsStripped: val.invalidRaw,
      timestamp: Date.now(),
    };
  } catch (err) {
    return buildDet(
      `Local ${config.provider.toUpperCase()} unavailable (${err instanceof Error ? err.message : String(err)}). Showing deterministic local research synthesis (zero cloud AI).`
    );
  }
}
