import {
  getCaptionTracks,
  selectCaptionTrack,
  parseTranscriptXml,
  errorMessage,
  type TranscriptSegment,
} from '../lib/transcript';

let activeMessagesCount = 0;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

function startHeartbeat() {
  activeMessagesCount++;
  if (!heartbeatInterval) {
    console.log("[BG Heartbeat] Starting service worker keep-alive heartbeat...");
    heartbeatInterval = setInterval(() => {
      if (chrome && chrome.runtime && chrome.runtime.getPlatformInfo) {
        chrome.runtime.getPlatformInfo(() => {
          console.log("[BG Heartbeat] Service worker keep-alive heartbeat tick.");
        });
      }
    }, 15000); // Heartbeat tick every 15 seconds
  }
}

function stopHeartbeat() {
  activeMessagesCount = Math.max(0, activeMessagesCount - 1);
  if (activeMessagesCount === 0 && heartbeatInterval) {
    console.log("[BG Heartbeat] Stopping service worker keep-alive heartbeat.");
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
}

// Minimal shape of the YouTube movie_player element we touch in the MAIN world.
interface MoviePlayer extends HTMLElement {
  seekTo?: (seconds: number, allowSeekAhead: boolean) => void;
  playVideo?: () => void;
  getPlayerResponse?: () => unknown;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // --- MAIN-world bridges (replace CSP-fragile inline <script> injection) ---
  if (request.type === "YT_SEEK") {
    seekYouTube(sender.tab?.id, request.seconds)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: errorMessage(error) }));
    return true;
  } else if (request.type === "YT_PLAYER_RESPONSE") {
    getPlayerResponse(sender.tab?.id)
      .then((response) => sendResponse({ response }))
      .catch((error) => sendResponse({ response: null, error: errorMessage(error) }));
    return true;
  }

  const handledTypes = ["TRANSLATE_BATCH", "TRANSLATE_SUBTITLE_BLOCKS", "EXTRACT_TRANSCRIPT", "SUMMARIZE", "CHAPTERS", "CHAT"];
  if (!handledTypes.includes(request.type)) {
    return false; // Not handled by this listener
  }

  startHeartbeat();

  const wrapSendResponse = (data: unknown) => {
    try {
      sendResponse(data);
    } finally {
      stopHeartbeat();
    }
  };

  if (request.type === "TRANSLATE_BATCH") {
    handleTranslation(request.texts, request.targetLang)
      .then(translatedTexts => wrapSendResponse({ translatedTexts }))
      .catch(error => wrapSendResponse({ error: errorMessage(error) }));
    return true; // Keep message channel open for async response
  } else if (request.type === "TRANSLATE_SUBTITLE_BLOCKS") {
    handleSequentialTranslation(request.texts, request.targetLang)
      .then(translatedTexts => wrapSendResponse({ translatedTexts }))
      .catch(error => wrapSendResponse({ error: errorMessage(error) }));
    return true;
  } else if (request.type === "EXTRACT_TRANSCRIPT") {
    extractTranscriptFromBackground(request.videoId)
      .then(result => wrapSendResponse({ transcript: result.transcript, segments: result.segments, debugLog: result.debugLog }))
      .catch(error => wrapSendResponse({ error: errorMessage(error), debugLog: error?.debugLog || [] }));
    return true;
  } else if (request.type === "SUMMARIZE") {
    getApiUrl()
      .then(url => handleSummarize(url, request.text, request.targetLang))
      .then(summary => wrapSendResponse({ summary }))
      .catch(error => wrapSendResponse({ error: errorMessage(error) }));
    return true;
  } else if (request.type === "CHAPTERS") {
    getApiUrl()
      .then(url => callLocalAPISingle(url, "You are a precise video analyst. Output only the requested markdown.", chaptersUserPrompt(request.transcript, request.targetLang), 2200))
      .then(chapters => wrapSendResponse({ chapters }))
      .catch(error => wrapSendResponse({ error: errorMessage(error) }));
    return true;
  } else if (request.type === "CHAT") {
    getApiUrl()
      .then(url => callLocalAPISingle(url, chatSystemPrompt(request.transcript, request.targetLang), request.question, 2000))
      .then(answer => wrapSendResponse({ answer }))
      .catch(error => wrapSendResponse({ error: errorMessage(error) }));
    return true;
  }
});

// Summary, chapters and chat all use non-streaming requests on purpose: LM Studio
// (and similar servers) separate the model's reasoning into a `reasoning_content`
// field and put only the final answer in `content` for non-streamed responses.
// Streaming interleaves that reasoning into the content stream, which is why an
// earlier streaming version leaked the model's "planning" text into the panes.

const SINGLE_PASS_CHAR_LIMIT = 100000; // ~30k tokens; fits comfortably in modern local context windows
const CHAPTERS_CHAR_LIMIT = 150000;
const CHAT_CHAR_LIMIT = 200000;

// NOTE: prompts are deliberately SHORT and direct, with the instruction placed
// before the transcript. Long, instruction-heavy prompts make small local models
// (e.g. Gemma 3n E4B) respond with meta-text ("Constraint Checklist... Plan...")
// instead of the answer, so we keep it minimal and use the language *name* rather
// than a code like "ko", which small models follow more reliably.
const LANG_NAMES: Record<string, string> = {
  ko: 'Korean', en: 'English', ja: 'Japanese', es: 'Spanish', zh: 'Chinese', fr: 'French', de: 'German',
};
function languageName(code: string): string {
  return LANG_NAMES[code] || code;
}

function summarySystemPrompt(targetLang: string): string {
  return `You are a helpful assistant that writes a clear, concise summary in ${languageName(targetLang)} using markdown. Output only the summary.`;
}

function summaryUserPrompt(text: string, targetLang: string): string {
  return `Summarize the transcript below in ${languageName(targetLang)}. Begin with a 3-4 sentence overview, then list the key takeaways as markdown bullet points.\n\nTranscript:\n${text}`;
}

function chaptersUserPrompt(transcript: string, targetLang: string): string {
  return `Split the transcript below into 3 to 7 chapters by topic, written in ${languageName(targetLang)}. For each chapter write a heading '### [MM:SS] Title' (use the topic's start time) then two short bullet points. Output only the markdown chapters.\n\nTranscript:\n${truncate(transcript, CHAPTERS_CHAR_LIMIT)}`;
}

function chatSystemPrompt(transcript: string, targetLang: string): string {
  return `You answer questions about a video using its transcript. Reply in ${languageName(targetLang)}, concisely. If the answer is not in the transcript, say so.\n\nTranscript:\n${truncate(transcript, CHAT_CHAR_LIMIT)}`;
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? text.substring(0, limit) + "... [Truncated]" : text;
}

async function getApiUrl(): Promise<string> {
  const stored = await chrome.storage.local.get(['localApiUrl']);
  return (stored.localApiUrl as string) || 'http://localhost:8080/v1';
}

// Defensive: remove any <think>...</think> block from a response, unless doing so
// would blank it out entirely. (LM Studio already keeps reasoning out of `content`
// for non-streamed responses; this is just a safety net for other servers.)
function stripReasoning(text: string): string {
  const stripped = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return stripped.length > 0 ? stripped : text.trim();
}

// Summarize in a single pass when the transcript fits the context window;
// otherwise fall back to a map-reduce (chunk summaries, then a final summary).
async function handleSummarize(apiUrl: string, text: string, targetLang: string): Promise<string> {
  if (text.length <= SINGLE_PASS_CHAR_LIMIT) {
    // Generous cap: with reasoning enabled the model spends ~1000 tokens thinking
    // (kept out of `content` by the server), so the visible answer needs headroom.
    return await callLocalAPISingle(apiUrl, summarySystemPrompt(targetLang), summaryUserPrompt(text, targetLang), 3000);
  }

  const chunkSize = 90000;
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.substring(i, i + chunkSize));
  }

  const partials: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const part = await callLocalAPISingle(
      apiUrl,
      `You summarize transcript sections concisely in ${languageName(targetLang)}. Output only the summary.`,
      chunks[i],
      1500,
    );
    partials.push(`Part ${i + 1}:\n${part}`);
  }

  return await callLocalAPISingle(
    apiUrl,
    summarySystemPrompt(targetLang),
    `Combine these section summaries into one cohesive, non-repetitive summary in ${languageName(targetLang)}. Begin with a 3-4 sentence overview, then key takeaways as markdown bullets.\n\n${partials.join('\n\n')}`,
    3000,
  );
}

// Seek the active YouTube player by running in the page's MAIN world. Uses the
// scripting API instead of injecting an inline <script> (which YouTube's CSP
// blocks and which Chrome Web Store review flags).
async function seekYouTube(tabId: number | undefined, seconds: number): Promise<void> {
  if (tabId == null) return;
  await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    args: [seconds],
    func: (secs: number) => {
      const player = document.getElementById('movie_player') as MoviePlayer | null;
      if (player && typeof player.seekTo === 'function') {
        player.seekTo(secs, true);
        player.playVideo?.();
      }
    },
  });
}

// Read the live player response object from the page's MAIN world.
async function getPlayerResponse(tabId: number | undefined): Promise<unknown> {
  if (tabId == null) return null;
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: () => {
      const player = document.getElementById('movie_player') as MoviePlayer | null;
      let response: unknown = null;
      if (player && typeof player.getPlayerResponse === 'function') {
        response = player.getPlayerResponse();
      }
      if (!response) {
        const w = window as unknown as { ytInitialPlayerResponse?: unknown };
        if (w.ytInitialPlayerResponse) response = w.ytInitialPlayerResponse;
      }
      return response;
    },
  });
  return results?.[0]?.result ?? null;
}

async function extractTranscriptFromBackground(videoId: string): Promise<{transcript: string | null, segments?: TranscriptSegment[] | null, debugLog: string[]}> {
  const debugLog: string[] = [];
  const log = (msg: string) => { debugLog.push(msg); console.log(`[BG Extract] ${msg}`); };

  try {
    log(`Fetching raw HTML for videoId: ${videoId}`);
    const htmlResponse = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    if (!htmlResponse.ok) {
      log(`HTML fetch failed with status: ${htmlResponse.status}`);
      throw new Error(`HTML fetch failed: ${htmlResponse.status}`);
    }

    const html = await htmlResponse.text();
    log(`HTML fetched (${html.length} bytes). Looking for ytInitialPlayerResponse...`);

    const marker = 'ytInitialPlayerResponse = ';
    const startIndex = html.indexOf(marker);
    let playerResponse: unknown = null;

    if (startIndex !== -1) {
      log("Found ytInitialPlayerResponse marker.");
      const jsonStart = startIndex + marker.length;
      let depth = 0;
      let inString = false;
      let escapeNext = false;
      let endIndex = -1;

      for (let i = jsonStart; i < html.length; i++) {
        const char = html[i];
        if (escapeNext) { escapeNext = false; continue; }
        if (char === '"' && !inString) inString = true;
        else if (char === '"' && inString) inString = false;
        else if (char === '\\' && inString) escapeNext = true;

        if (!inString) {
          if (char === '{') depth++;
          else if (char === '}') {
            depth--;
            if (depth === 0) {
              endIndex = i;
              break;
            }
          }
        }
      }

      if (endIndex !== -1) {
        const jsonStr = html.substring(jsonStart, endIndex + 1);
        try {
          playerResponse = JSON.parse(jsonStr);
          log("Successfully parsed ytInitialPlayerResponse JSON.");
        } catch {
          log("Failed to parse ytInitialPlayerResponse JSON.");
        }
      }
    } else {
       log("Marker ytInitialPlayerResponse not found in HTML.");
    }

    if (!playerResponse) {
       log("Attempting fallback regex for captions in HTML...");
       const captionsMatch = html.match(/"captions"\s*:\s*({.+?})\s*,\s*"videoDetails"/);
       if (captionsMatch) {
          try {
            const captionsObj = JSON.parse(captionsMatch[1]);
            playerResponse = { captions: captionsObj };
            log("Found captions object via fallback regex.");
          } catch {
             log("Failed to parse fallback captions JSON.");
          }
       }
    }

    if (!playerResponse) {
      log("Could not find any caption data in HTML.");
      return { transcript: null, debugLog };
    }

    const captionTracks = getCaptionTracks(playerResponse);

    if (captionTracks.length === 0) {
      log(`No captionTracks found in the parsed data.`);
      return { transcript: null, debugLog };
    }

    log(`Found ${captionTracks.length} caption tracks. Available languages: ${captionTracks.map((t) => t.languageCode).join(', ')}`);

    const track = selectCaptionTrack(captionTracks);

    if (!track || !track.baseUrl) {
      log(`Failed to select a valid caption track with a baseUrl.`);
      return { transcript: null, debugLog };
    }

    log(`Selected track: ${track.languageCode} (${track.vssId}). Fetching XML...`);

    const xmlResponse = await fetch(track.baseUrl).then(res => res.text());
    log(`Fetched XML response (length: ${xmlResponse.length}). Applying regex extraction...`);

    const { transcript, segments } = parseTranscriptXml(xmlResponse);

    log(`Successfully extracted ${segments.length} text/p nodes. Final transcript length: ${transcript.length}`);
    return { transcript: transcript || null, segments, debugLog };
  } catch (e) {
    const message = errorMessage(e);
    log(`Exception caught during extraction: ${message}`);
    throw { message, debugLog };
  }
}

async function handleTranslation(texts: string[], targetLang: string): Promise<string[]> {
  const result = await chrome.storage.local.get(['localApiUrl']);
  const localApiUrl = result.localApiUrl as string || 'http://localhost:8080/v1';

  const systemPrompt = `You are a professional translator. Translate the following array of strings to the language code: ${targetLang}.
Return exactly a valid JSON array of strings in the exact same order. Do not include markdown formatting or any other text.`;
  const userContent = JSON.stringify(texts);

  return await callLocalAPI(localApiUrl, systemPrompt, userContent, texts.length);
}

async function handleSequentialTranslation(texts: string[], targetLang: string): Promise<string[]> {
  const result = await chrome.storage.local.get(['localApiUrl']);
  const localApiUrl = result.localApiUrl as string || 'http://localhost:8080/v1';

  const translatedTexts: string[] = [];
  const systemPrompt = `You are an expert translator. Translate the provided text into the language code: ${targetLang}.
Respond ONLY with the translated text. Do not include any notes, explanations, or markdown blocks.`;

  for (let i = 0; i < texts.length; i++) {
    console.log(`[BG Subtitle Translate] Translating block ${i + 1}/${texts.length}...`);
    const translated = await callLocalAPISingle(localApiUrl, systemPrompt, texts[i]);
    translatedTexts.push(translated);
  }

  return translatedTexts;
}

interface ChatCompletionResponse {
  choices: Array<{ message: { content: string } }>;
}

// For array of strings (translation)
async function callLocalAPI(apiUrl: string, systemPrompt: string, userContent: string, expectedLength: number): Promise<string[]> {
  const response = await fetch(`${apiUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ],
      temperature: 0.3
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Failed to fetch from Local LLM: ${err}`);
  }

  const data = await response.json() as ChatCompletionResponse;
  const content = stripReasoning(data.choices[0].message.content);

  return parseResponse(content, expectedLength);
}

// For a single (non-streamed) string response.
async function callLocalAPISingle(apiUrl: string, systemPrompt: string, userContent: string, maxTokens?: number): Promise<string> {
  const response = await fetch(`${apiUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ],
      temperature: 0.3,
      ...(maxTokens ? { max_tokens: maxTokens } : {})
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Failed to fetch from Local LLM: ${err}`);
  }

  const data = await response.json() as ChatCompletionResponse;
  return stripReasoning(data.choices[0].message.content);
}

function parseResponse(rawText: string, expectedLength: number): string[] {
  let cleaned = rawText;
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.replace(/```json/g, '').replace(/```/g, '').trim();
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) {
       throw new Error("Response is not an array");
    }
    // If length doesn't match perfectly, we pad with empty strings or slice
    if (parsed.length !== expectedLength) {
       console.warn(`Length mismatch. Expected ${expectedLength}, got ${parsed.length}`);
       const result = new Array(expectedLength).fill("");
       for(let i=0; i<Math.min(parsed.length, expectedLength); i++){
         result[i] = parsed[i];
       }
       return result;
    }
    return parsed;
  } catch {
    throw new Error('Failed to parse translation API response.');
  }
}
