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
  loadStepBibleInterlinear,
  loadTimelineEvents,
  loadTopics,
} from './dataLoader';
import { guardedLocalLLMFetch } from './privacyGuard';
import { userDb } from '../db/storage';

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
    const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    return hasGpu
      ? { ok: true, message: `WebGPU detected! Ready to run ${config.webgpuModel} locally in-browser.` }
      : { ok: false, message: 'WebGPU is not enabled in this browser. Try desktop Chrome/Edge, or use Ollama/LM Studio.' };
  }

  try {
    const base = config.endpoint.replace(/\/+$/, '');
    const probeUrl = config.provider === 'ollama' ? `${base}/api/tags` : `${base}/v1/models`;
    const resp = await guardedLocalLLMFetch(probeUrl, { method: 'GET' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return { ok: true, message: `Connected to local ${config.provider.toUpperCase()} at ${base} (${config.model}).` };
  } catch (err) {
    return {
      ok: false,
      message: `Could not reach ${config.endpoint}. Make sure ${config.provider.toUpperCase()} is running locally with CORS enabled for this site. (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

// Optional WebGPU engine cache (loaded lazily via ESM CDN only if user chooses WebGPU mode)
let webGpuEngine: {
  modelId: string;
  chat: { completions: { create: (req: unknown) => Promise<{ choices?: Array<{ message?: { content?: string } }> }> } };
} | null = null;

async function invokeWebGpuLLM(
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  onProgress?: (pct: number, text: string) => void
): Promise<string> {
  if (!('gpu' in navigator)) {
    throw new Error('WebGPU is not available in this browser.');
  }
  if (!webGpuEngine || webGpuEngine.modelId !== modelId) {
    onProgress?.(0.15, `Loading WebGPU local model (${modelId}) — cached in browser storage...`);
    // Dynamic ESM import from jsDelivr so initial bundle stays tiny and zero cloud inference occurs
    const webllmUrl = 'https://esm.run/@mlc-ai/web-llm';
    const mod = (await import(/* @vite-ignore */ webllmUrl)) as {
      CreateMLCEngine: (
        id: string,
        opts?: { initProgressCallback?: (r: { progress?: number; text?: string }) => void }
      ) => Promise<typeof webGpuEngine>;
    };
    const eng = await mod.CreateMLCEngine(modelId, {
      initProgressCallback: (r) => {
        onProgress?.(0.15 + (r.progress || 0) * 0.6, r.text || 'Preparing local WebGPU weights...');
      },
    });
    if (!eng) throw new Error('Failed to initialize WebGPU engine.');
    webGpuEngine = { ...eng, modelId };
  }
  onProgress?.(0.8, 'Generating local study response on your GPU...');
  const reply = await webGpuEngine.chat.completions.create({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.3,
    max_tokens: 1400,
  });
  return reply.choices?.[0]?.message?.content || '';
}

async function invokeLoopbackLLM(config: LocalAIConfig, systemPrompt: string, userPrompt: string): Promise<string> {
  const base = config.endpoint.replace(/\/+$/, '');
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

  const resp = await guardedLocalLLMFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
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
  'You are Scriptura, a private, 100% local biblical research assistant. Rely strictly on the provided verified Scripture, STEPBible original-language lexicon, Thompson Chain topics, classic commentaries, and user notes. Never fabricate Bible references. Clearly distinguish explicit biblical statements, historical context, lexical definitions, and theological interpretation. Format with clear Markdown ## headings.';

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

  const [connections, allTopics, commentaries, interlinear, allEvents, notes, docs] = await Promise.all([
    getConnectionsForVerse(verseId),
    loadTopics(),
    loadCommentariesForVerse(verseId),
    loadStepBibleInterlinear(verseId),
    loadTimelineEvents(),
    userDb.notes.where('linkedRefs').equals(verseId).toArray(),
    userDb.libraryDocuments.where('linkedRefs').equals(verseId).toArray(),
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

  const citedBase = Array.from(new Set([verseId, ...surrounding.map((s) => s.cid), ...topConns.map((c) => c.otherRef)]));

  const buildDeterministic = (warning?: string): LocalAIResponse => {
    const sections: StudyResponseSection[] = [];
    const summary = `**${refLabel}** — "${primaryText}" Synthesized from ${topConns.length} linked scriptures, ${linkedTopics.length} Thompson Chain topics, ${commentaries.length} commentaries, ${notes.length} personal notes, and ${lexWords.length} STEPBible original-language words.`;

    const overviewParts: string[] = [];
    if (era) overviewParts.push(`**Historical Era:** ${era.era} (${era.dateRange})\n${era.historicalSetting}`);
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
      id: `res-${crypto.randomUUID().slice(0, 8)}`,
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
      id: `res-${crypto.randomUUID().slice(0, 8)}`,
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

  const [bible, allTopics, allNotes, allDocs, interlinear, conns] = await Promise.all([
    loadBibleTranslation(translationCode),
    loadTopics(),
    userDb.notes.toArray(),
    userDb.libraryDocuments.toArray(),
    loadStepBibleInterlinear(anchorRef),
    getConnectionsForVerse(anchorRef),
  ]);

  const qTerms = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !['what', 'does', 'bible', 'about', 'with', 'from', 'that', 'this', 'explain', 'summarize'].includes(t));

  // Retrieve matching verses across Bible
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
      for (let ci = 0; ci < chaps.length; ci++) {
        for (let vi = 0; vi < chaps[ci].length; vi++) {
          const low = chaps[ci][vi].toLowerCase();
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

  const lexWords: LexiconWord[] = interlinear
    .map((t) => t.lexicon)
    .filter((w): w is LexiconWord => Boolean(w))
    .slice(0, 8);

  const buildDet = (warning?: string): LocalAIResponse => {
    const sections: StudyResponseSection[] = [];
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
    const summary = `Found ${retrievedVerses.length} matching Scripture passages, ${matchedTopics.length} Thompson topics, and ${matchedNotes.length + matchedDocs.length} personal research matches locally.`;
    return {
      id: `res-${crypto.randomUUID().slice(0, 8)}`,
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
      id: `res-${crypto.randomUUID().slice(0, 8)}`,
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
