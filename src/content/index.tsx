import {
  getCaptionTracks,
  selectCaptionTrack,
  parseTranscriptXml,
  errorMessage,
} from '../lib/transcript';
import { renderMarkdown, formatInlineMarkdown } from '../lib/markdown';

console.log("AI Translator Content Script loaded");

function showToast(message: string, isError = false) {
  let toast = document.getElementById('ai-translator-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'ai-translator-toast';
    toast.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      padding: 12px 20px;
      border-radius: 8px;
      font-family: sans-serif;
      font-size: 14px;
      z-index: 9999999;
      box-shadow: 0 4px 6px rgba(0,0,0,0.1);
      transition: opacity 0.3s;
    `;
    document.body.appendChild(toast);
  }
  toast.style.backgroundColor = isError ? '#fee2e2' : '#3b82f6';
  toast.style.color = isError ? '#991b1b' : '#ffffff';
  toast.style.border = isError ? '1px solid #ef4444' : 'none';
  toast.innerText = message;
  toast.style.opacity = '1';
  
  setTimeout(() => {
    if (toast) toast.style.opacity = '0';
  }, 4000);
}

function getTranslatableTextNodes() {
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: function(node) {
        if (!node.parentNode) return NodeFilter.FILTER_REJECT;
        const parentTag = node.parentNode.nodeName.toLowerCase();
        const nonTranslatableTags = ['script', 'style', 'noscript', 'code', 'pre', 'textarea', 'input', 'select', 'option'];
        if (nonTranslatableTags.includes(parentTag)) {
          return NodeFilter.FILTER_REJECT;
        }

        const text = node.textContent?.trim() || "";
        if (text.length === 0) return NodeFilter.FILTER_REJECT;
        
        // Skip short non-alphabet/non-hangul boilerplate (e.g. "|", ">", "1", "2026", emojis, dates)
        if (text.length <= 2 && !/[a-zA-Z가-힣ㄱ-ㅎㅏ-ㅣ]/.test(text)) {
          return NodeFilter.FILTER_REJECT;
        }
        
        // Skip if it only contains numbers, punctuation, special chars, emojis, or spaces
        if (!/[a-zA-Z가-힣ㄱ-ㅎㅏ-ㅣ]/.test(text)) {
          return NodeFilter.FILTER_REJECT;
        }

        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  const nodes: Text[] = [];
  let currentNode = walker.nextNode();
  while (currentNode) {
    nodes.push(currentNode as Text);
    currentNode = walker.nextNode();
  }
  return nodes;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "START_TRANSLATE") {
    sendResponse({ status: "started" });
    const { targetLang } = request;
    translatePage(targetLang);
  } else if (request.type === "DOWNLOAD_SUBTITLES") {
    downloadSubtitles();
    sendResponse({ status: "downloaded" });
  } else if (request.type === "SUMMARIZE_YOUTUBE") {
    sendResponse({ status: "started" });
    startYouTubeSummarization(request.targetLang);
  } else if (request.type === "TOGGLE_TRANSLATION") {
    sendResponse(toggleTranslation());
  }
  return true;
});

async function downloadSubtitles() {
  let content = "";
  
  if (window.location.href.includes('youtube.com/watch')) {
     showToast("Extracting YouTube transcript for download...");
     const result = await extractYouTubeTranscript();
     if (result) {
         content = result.transcript;
     } else {
         showToast("Failed to extract YouTube transcript.", true);
         return;
     }
  } else {
      const textNodes = getTranslatableTextNodes();
      const texts = textNodes
        .map(node => node.textContent?.trim())
        .filter(text => text && text.length > 0);
      
      if (texts.length === 0) {
        showToast('No text found to download.', true);
        return;
      }
      content = texts.join('\n\n');
  }

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  
  const a = document.createElement('a');
  a.href = url;
  a.download = window.location.href.includes('youtube.com/watch') ? `youtube_transcript_${Date.now()}.txt` : `translated_page_text_${Date.now()}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  
  showToast('Text (subtitles) downloaded!');
}

function isNodeInViewport(node: Text): boolean {
  const parent = node.parentNode as HTMLElement;
  if (!parent) return false;
  
  const style = window.getComputedStyle(parent);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  
  const rect = parent.getBoundingClientRect();
  const threshold = 300; // 300px lookahead buffer for smooth scrolling
  return (
    rect.top >= -threshold &&
    rect.left >= -threshold &&
    rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) + threshold &&
    rect.right <= (window.innerWidth || document.documentElement.clientWidth) + threshold
  );
}

// Registry of every text node we have translated on this page, so the popup can
// toggle each node between its original and translated text. We keep the
// original captured *before* overwriting, and only swap a node later if it still
// holds the exact value we last wrote — dynamically re-rendered nodes are left
// untouched instead of being clobbered.
interface TranslationRecord {
  node: Text;
  original: string;
  translated: string;
}
let translationRecords: TranslationRecord[] = [];
let showingTranslation = true;

function toggleTranslation(): { showingTranslation: boolean; count: number; total: number } {
  const total = translationRecords.length;
  if (total === 0) {
    return { showingTranslation, count: 0, total: 0 };
  }

  showingTranslation = !showingTranslation;
  const target = (rec: TranslationRecord) => (showingTranslation ? rec.translated : rec.original);
  const previous = (rec: TranslationRecord) => (showingTranslation ? rec.original : rec.translated);

  let count = 0;
  for (const rec of translationRecords) {
    if (!rec.node.isConnected) continue;
    // Only swap if the node still holds what we last set it to.
    if (rec.node.textContent === previous(rec)) {
      rec.node.textContent = target(rec);
      count++;
    }
  }
  return { showingTranslation, count, total };
}

async function translateBatch(batch: Text[], targetLang: string): Promise<boolean> {
  const texts = batch.map(node => node.textContent || "");
  let retries = 3;
  let success = false;

  while (retries > 0 && !success) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "TRANSLATE_BATCH",
        texts,
        targetLang
      });

      if (response && response.translatedTexts) {
        batch.forEach((node, index) => {
           const translated = response.translatedTexts[index];
           if (translated) {
             translationRecords.push({ node, original: texts[index], translated });
             node.textContent = translated;
           }
        });
        success = true;
      } else if (response && response.error) {
        console.error("Translation batch error:", response.error);
        const errMsg = response.error.toLowerCase();
        if (errMsg.includes("quota") || errMsg.includes("429") || errMsg.includes("limit") || errMsg.includes("fetch")) {
          await new Promise(res => setTimeout(res, 2000));
          retries--;
        } else {
          return false; // Fatal error
        }
      } else {
        return false;
      }
    } catch (err) {
      console.error("Translation message failed:", err);
      await new Promise(res => setTimeout(res, 2000));
      retries--;
    }
  }
  return success;
}

async function translatePage(targetLang: string) {
  // Fresh translation run — drop any records from a previous run/page.
  translationRecords = [];
  showingTranslation = true;

  const allNodes = getTranslatableTextNodes();
  console.log(`Smart filtered nodes: ${allNodes.length}`);
  
  if (allNodes.length === 0) {
    showToast('No translatable text found on the page.', true);
    return;
  }

  // Divide into Viewport (On-screen) and Background (Off-screen) nodes
  const visibleNodes: Text[] = [];
  const invisibleNodes: Text[] = [];
  allNodes.forEach(node => {
    if (isNodeInViewport(node)) {
      visibleNodes.push(node);
    } else {
      invisibleNodes.push(node);
    }
  });

  const batchSize = 15; // Small, highly-reactive batch size for instant LLM generations
  let successCount = 0;

  addDebugLog(`Viewport nodes: ${visibleNodes.length}, Off-screen nodes: ${invisibleNodes.length}`);
  showToast(`Translating active screen first... (${visibleNodes.length} elements)`);

  // 1. Viewport Translation (Blocking/High Priority)
  for (let i = 0; i < visibleNodes.length; i += batchSize) {
    const batch = visibleNodes.slice(i, i + batchSize);
    const success = await translateBatch(batch, targetLang);
    if (success) {
      successCount += batch.length;
      showToast(`Translating screen... (${successCount}/${visibleNodes.length})`);
    } else {
      showToast('Screen translation interrupted.', true);
      return;
    }
    // Small yield to UI thread to prevent browser stutter
    await new Promise(res => setTimeout(res, 50));
  }

  showToast(`Active screen translated! Translating rest of the page in background...`);
  addDebugLog(`Active screen translation complete. Starting background translation queue...`);

  // 2. Off-screen Background Translation (Non-blocking/Idle Priority)
  setTimeout(async () => {
    let backgroundSuccessCount = 0;
    for (let i = 0; i < invisibleNodes.length; i += batchSize) {
      const batch = invisibleNodes.slice(i, i + batchSize);
      
      const success = await translateBatch(batch, targetLang);
      if (success) {
        backgroundSuccessCount += batch.length;
        console.log(`[BG Translate] Progress: ${backgroundSuccessCount}/${invisibleNodes.length}`);
      } else {
        console.warn(`[BG Translate] Failed to translate batch of size ${batch.length}`);
      }
      
      // Small yield between background batches. The batches are already awaited
      // sequentially (the local LLM processes one request at a time), so this is
      // only a courtesy yield to the UI thread — not a throttle. It used to be
      // 800ms, which added ~0.8s of pure sleeping per batch for no benefit.
      await new Promise(res => setTimeout(res, 100));
    }
    showToast('Full page translation complete!');
    addDebugLog('Full page background translation queue finished.');
  }, 500);
}

// --- YouTube Summarizer & Q&A Feature ---

let cachedTranscript: string | null = null;
let currentTargetLang: string = 'ko';

interface SubtitleBlock {
  start: number;
  text: string;
  translatedText?: string;
}

function switchTab(tabId: 'summary' | 'chapters' | 'subtitles' | 'chat') {
  ['summary', 'chapters', 'subtitles', 'chat'].forEach(id => {
    const pane = document.getElementById(`ai-pane-${id}`);
    const tabBtn = document.getElementById(`ai-tab-${id}`);
    if (pane) pane.style.display = 'none';
    if (tabBtn) {
      tabBtn.style.color = '#606060';
      tabBtn.style.borderBottom = 'none';
      tabBtn.style.fontWeight = 'normal';
    }
  });
  
  const activePane = document.getElementById(`ai-pane-${tabId}`);
  const activeTabBtn = document.getElementById(`ai-tab-${tabId}`);
  if (activePane) {
    if (tabId === 'chat') {
      activePane.style.display = 'flex';
    } else {
      activePane.style.display = 'block';
    }
  }
  if (activeTabBtn) {
    activeTabBtn.style.color = '#3b82f6';
    activeTabBtn.style.borderBottom = '2px solid #3b82f6';
    activeTabBtn.style.fontWeight = 'bold';
  }
}

function jumpToYoutubeTimestamp(seconds: number) {
  addDebugLog(`Jumping to YouTube timestamp: ${seconds}s`);
  // Ask the background worker to seek in the page's MAIN world via the scripting
  // API — avoids injecting an inline <script> that YouTube's CSP would block.
  chrome.runtime.sendMessage({ type: "YT_SEEK", seconds }).catch(() => { /* best effort */ });
}

function timeStringToSeconds(hoursStr: string | undefined, minutesStr: string, secondsStr: string): number {
  const h = hoursStr ? parseInt(hoursStr, 10) : 0;
  const m = parseInt(minutesStr, 10);
  const s = parseInt(secondsStr, 10);
  return h * 3600 + m * 60 + s;
}

function formatTimestampsWithLinks(text: string): string {
  return text.replace(/\b(?:(\d{1,2}):)?(\d{2}):(\d{2})\b/g, (match, h, m, s) => {
    const totalSeconds = timeStringToSeconds(h, m, s);
    return `<span class="ai-timestamp-link" data-seconds="${totalSeconds}" style="color:#2563eb; font-weight:bold; cursor:pointer; text-decoration:underline;">${match}</span>`;
  });
}

function formatSecondsToMMSS(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  
  const mStr = String(m).padStart(2, '0');
  const sStr = String(s).padStart(2, '0');
  
  if (h > 0) {
    return `${h}:${mStr}:${sStr}`;
  }
  return `${mStr}:${sStr}`;
}

function groupSegmentsIntoBlocks(segments: Array<{ start: number; text: string }>, windowMinutes = 2): SubtitleBlock[] {
  const windowSeconds = windowMinutes * 60;
  const blocks: SubtitleBlock[] = [];
  
  let currentBlockStart = 0;
  let currentBlockText = "";
  
  segments.forEach((seg, idx) => {
    if (idx === 0) {
      currentBlockStart = seg.start;
      currentBlockText = seg.text;
    } else {
      if (seg.start - currentBlockStart >= windowSeconds) {
        blocks.push({
          start: currentBlockStart,
          text: currentBlockText.trim()
        });
        currentBlockStart = seg.start;
        currentBlockText = seg.text;
      } else {
        currentBlockText += " " + seg.text;
      }
    }
  });
  
  if (currentBlockText) {
    blocks.push({
      start: currentBlockStart,
      text: currentBlockText.trim()
    });
  }
  
  return blocks;
}

function renderSubtitlesPane(segments: Array<{ start: number; text: string }>, targetLang: string) {
  const subtitlesPane = document.getElementById('ai-pane-subtitles');
  if (!subtitlesPane) return;

  const blocks = groupSegmentsIntoBlocks(segments, 2);

  // Build the pane with DOM APIs rather than an innerHTML template so that
  // caption text (third-party controlled) is inserted via textContent and can
  // never inject markup.
  subtitlesPane.replaceChildren();

  const header = document.createElement('div');
  header.style.cssText = 'margin-bottom:15px; display:flex; justify-content:space-between; align-items:center; border-bottom: 1px solid #eee; padding-bottom: 10px;';

  const countLabel = document.createElement('span');
  countLabel.style.cssText = 'font-weight: 600; font-size: 13px; color: #606060;';
  countLabel.textContent = `2-Minute Segments (${blocks.length})`;

  const transBtn = document.createElement('button');
  transBtn.id = 'ai-translate-subs-btn';
  transBtn.textContent = 'Translate Subtitles';
  transBtn.style.cssText = 'padding: 6px 12px; background: #2563eb; color: white; border: none; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: pointer;';

  header.appendChild(countLabel);
  header.appendChild(transBtn);

  const list = document.createElement('div');
  list.id = 'ai-subtitles-list';
  list.style.cssText = 'display:flex; flex-direction:column; gap:16px;';

  const translatedEls: HTMLElement[] = [];

  blocks.forEach((block, idx) => {
    const blockEl = document.createElement('div');
    blockEl.className = 'ai-sub-block';
    blockEl.dataset.index = String(idx);
    blockEl.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; padding:12px; border-radius:8px;';

    const timeRow = document.createElement('div');
    timeRow.style.cssText = 'display:flex; align-items:center; gap:8px; margin-bottom:6px;';

    const timeLink = document.createElement('span');
    timeLink.className = 'ai-timestamp-link';
    timeLink.dataset.seconds = String(Math.floor(block.start));
    timeLink.style.cssText = 'color:#2563eb; font-weight:bold; cursor:pointer; text-decoration:underline; font-size:12px;';
    timeLink.textContent = `[${formatSecondsToMMSS(block.start)}]`;
    timeRow.appendChild(timeLink);

    const original = document.createElement('div');
    original.className = 'ai-sub-original';
    original.style.cssText = 'color:#475569; font-size:13px; line-height:1.5;';
    original.textContent = block.text;

    const translated = document.createElement('div');
    translated.className = 'ai-sub-translated';
    translated.style.cssText = 'color:#0f172a; font-size:13px; line-height:1.5; font-weight:500; margin-top:8px; display:none;';
    translatedEls[idx] = translated;

    blockEl.appendChild(timeRow);
    blockEl.appendChild(original);
    blockEl.appendChild(translated);
    list.appendChild(blockEl);
  });

  subtitlesPane.appendChild(header);
  subtitlesPane.appendChild(list);
  subtitlesPane.scrollTop = 0;

  transBtn.onclick = async () => {
    transBtn.textContent = 'Translating...';
    transBtn.disabled = true;
    transBtn.style.background = '#94a3b8';

    try {
      addDebugLog(`Sending TRANSLATE_SUBTITLE_BLOCKS message for ${blocks.length} blocks...`);
      const response = await chrome.runtime.sendMessage({
        type: "TRANSLATE_SUBTITLE_BLOCKS",
        texts: blocks.map(b => b.text),
        targetLang
      });

      if (response && response.translatedTexts) {
        addDebugLog("Sequential translation of subtitles successful.");
        response.translatedTexts.forEach((translation: string, index: number) => {
          const transDiv = translatedEls[index];
          if (transDiv) {
            transDiv.textContent = translation;
            transDiv.style.display = 'block';
          }
        });
        transBtn.textContent = 'Translation Complete';
        transBtn.style.background = '#10b981';
      } else {
        transBtn.textContent = 'Translation Failed';
        transBtn.style.background = '#ef4444';
        transBtn.disabled = false;
        showToast('Failed to translate subtitles.', true);
      }
    } catch (err) {
      addDebugLog(`Subtitle Translation Error: ${errorMessage(err)}`);
      transBtn.textContent = 'Error';
      transBtn.style.background = '#ef4444';
      transBtn.disabled = false;
    }
  };
}

function createSidebarUI() {
  let toggleBtn = document.getElementById('ai-youtube-toggle-btn');
  if (!toggleBtn) {
    toggleBtn = document.createElement('div');
    toggleBtn.id = 'ai-youtube-toggle-btn';
    toggleBtn.innerText = '🤖 AI';
    toggleBtn.style.cssText = `
      position: fixed;
      top: 50%;
      right: 0;
      transform: translateY(-50%);
      background-color: #3b82f6;
      color: white;
      padding: 10px 8px;
      border-radius: 8px 0 0 8px;
      cursor: pointer;
      font-family: sans-serif;
      font-size: 14px;
      font-weight: bold;
      box-shadow: -2px 0 5px rgba(0,0,0,0.2);
      z-index: 9999998;
      display: none;
      user-select: none;
    `;
    
    toggleBtn.onclick = () => {
      const sb = document.getElementById('ai-youtube-sidebar');
      if (sb) {
        sb.style.right = '0px';
        toggleBtn!.style.display = 'none';
      }
    };
    document.body.appendChild(toggleBtn);
  }

  let sidebar = document.getElementById('ai-youtube-sidebar');
  if (!sidebar) {
    sidebar = document.createElement('div');
    sidebar.id = 'ai-youtube-sidebar';
    sidebar.style.cssText = `
      position: fixed;
      top: 60px;
      right: -400px;
      width: 350px;
      height: calc(100vh - 80px);
      background-color: #ffffff;
      border-radius: 12px 0 0 12px;
      box-shadow: -4px 0 15px rgba(0,0,0,0.1);
      z-index: 9999999;
      transition: right 0.3s ease-in-out;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      font-family: 'Roboto', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      color: #0f0f0f;
    `;

    const header = document.createElement('div');
    header.style.cssText = `
      padding: 14px 20px;
      border-bottom: 1px solid #e5e5e5;
      display: flex;
      justify-content: space-between;
      align-items: center;
      background-color: #f8f8f8;
    `;
    
    const title = document.createElement('h2');
    title.innerText = 'AI Video Companion';
    title.style.cssText = `margin: 0; font-size: 15px; font-weight: 600; color: #0f0f0f;`;
    
    const closeBtn = document.createElement('button');
    closeBtn.innerHTML = '&times;';
    closeBtn.title = 'Hide Sidebar';
    closeBtn.style.cssText = `
      background: none; border: none; font-size: 24px; cursor: pointer; color: #606060; padding: 0; line-height: 1;
    `;
    closeBtn.onclick = () => {
      sidebar!.style.right = '-400px';
      const tb = document.getElementById('ai-youtube-toggle-btn');
      if (tb) tb.style.display = 'block';
    };

    header.appendChild(title);
    header.appendChild(closeBtn);

    const tabsNav = document.createElement('div');
    tabsNav.style.cssText = `
      display: flex;
      border-bottom: 1px solid #e5e5e5;
      background-color: #f8f8f8;
      user-select: none;
    `;

    const tabsList = [
      { id: 'summary', name: 'Summary' },
      { id: 'chapters', name: 'Chapters' },
      { id: 'subtitles', name: 'Subtitles' },
      { id: 'chat', name: 'Chat' }
    ];

    tabsList.forEach((tab, index) => {
      const tabBtn = document.createElement('button');
      tabBtn.id = `ai-tab-${tab.id}`;
      tabBtn.innerText = tab.name;
      tabBtn.style.cssText = `
        flex: 1;
        padding: 12px 6px;
        border: none;
        background: none;
        font-family: inherit;
        font-size: 13px;
        font-weight: ${index === 0 ? 'bold' : 'normal'};
        color: ${index === 0 ? '#3b82f6' : '#606060'};
        border-bottom: ${index === 0 ? '2px solid #3b82f6' : 'none'};
        cursor: pointer;
        transition: all 0.2s ease;
      `;
      tabBtn.onclick = () => switchTab(tab.id as 'summary' | 'chapters' | 'subtitles' | 'chat');
      tabsNav.appendChild(tabBtn);
    });

    const panesContainer = document.createElement('div');
    panesContainer.style.cssText = `
      flex-grow: 1;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      position: relative;
    `;

    const summaryPane = document.createElement('div');
    summaryPane.id = 'ai-pane-summary';
    summaryPane.style.cssText = `
      padding: 20px;
      height: 100%;
      overflow-y: auto;
      font-size: 14px;
      line-height: 1.6;
      box-sizing: border-box;
      display: block;
    `;
    summaryPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Waiting for transcript...</div>';

    const chaptersPane = document.createElement('div');
    chaptersPane.id = 'ai-pane-chapters';
    chaptersPane.style.cssText = `
      padding: 20px;
      height: 100%;
      overflow-y: auto;
      font-size: 14px;
      line-height: 1.6;
      box-sizing: border-box;
      display: none;
    `;
    chaptersPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Waiting for transcript...</div>';

    const subtitlesPane = document.createElement('div');
    subtitlesPane.id = 'ai-pane-subtitles';
    subtitlesPane.style.cssText = `
      padding: 20px;
      height: 100%;
      overflow-y: auto;
      font-size: 14px;
      line-height: 1.6;
      box-sizing: border-box;
      display: none;
    `;
    subtitlesPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Waiting for transcript...</div>';

    const chatPane = document.createElement('div');
    chatPane.id = 'ai-pane-chat';
    chatPane.style.cssText = `
      height: 100%;
      display: none;
      flex-direction: column;
      box-sizing: border-box;
      overflow: hidden;
    `;

    const chatHistory = document.createElement('div');
    chatHistory.id = 'ai-chat-history';
    chatHistory.style.cssText = `
      flex-grow: 1;
      padding: 20px;
      overflow-y: auto;
      font-size: 14px;
      line-height: 1.6;
    `;
    chatHistory.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Ask anything about the video!</div>';

    const chatFooter = document.createElement('div');
    chatFooter.id = 'ai-youtube-chat-footer';
    chatFooter.style.cssText = `
      padding: 15px;
      background: #f8f8f8;
      border-top: 1px solid #e5e5e5;
      display: flex;
      flex-direction: column;
      gap: 10px;
    `;

    const chatInput = document.createElement('input');
    chatInput.type = 'text';
    chatInput.id = 'ai-youtube-chat-input';
    chatInput.placeholder = 'Ask a question...';
    chatInput.style.cssText = `
      width: 100%;
      padding: 10px;
      border: 1px solid #ccc;
      border-radius: 8px;
      outline: none;
      font-size: 14px;
      box-sizing: border-box;
    `;
    
    const sendBtn = document.createElement('button');
    sendBtn.innerText = 'Ask AI';
    sendBtn.style.cssText = `
      width: 100%;
      padding: 10px;
      background: #3b82f6;
      color: white;
      border: none;
      border-radius: 8px;
      cursor: pointer;
      font-weight: bold;
      font-size: 14px;
    `;

    sendBtn.onclick = async () => {
      const question = chatInput.value.trim();
      if (!question || !cachedTranscript) return;
      chatInput.value = '';
      
      const userBubble = document.createElement('div');
      userBubble.style.cssText = `margin-top: 15px; padding: 10px; background: #e0f2fe; border-radius: 8px; color: #0369a1; font-weight: 500;`;
      userBubble.innerText = "Q: " + question;
      chatHistory.appendChild(userBubble);
      chatHistory.scrollTop = chatHistory.scrollHeight;
      
      const aiBubble = document.createElement('div');
      aiBubble.style.cssText = `margin-top: 10px; padding: 10px; background: #f1f5f9; border-radius: 8px; color: #334155;`;
      aiBubble.innerText = "AI is thinking...";
      chatHistory.appendChild(aiBubble);
      chatHistory.scrollTop = chatHistory.scrollHeight;
      
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "CHAT",
          transcript: cachedTranscript,
          question,
          targetLang: currentTargetLang
        });

        if (resp && resp.answer) {
          aiBubble.innerHTML = "<b>A:</b> <br>" + formatInlineMarkdown(resp.answer);
        } else {
          aiBubble.innerHTML = "<b>Error:</b> ";
          aiBubble.appendChild(document.createTextNode(resp?.error || "Failed to get answer"));
          aiBubble.style.color = "#991b1b";
          aiBubble.style.background = "#fee2e2";
        }
      } catch (err) {
        aiBubble.innerHTML = "<b>Error:</b> ";
        aiBubble.appendChild(document.createTextNode(errorMessage(err)));
        aiBubble.style.color = "#991b1b";
        aiBubble.style.background = "#fee2e2";
      }
      chatHistory.scrollTop = chatHistory.scrollHeight;
    };

    chatInput.addEventListener('keypress', (e) => {
       if (e.key === 'Enter') sendBtn.click();
    });

    chatFooter.appendChild(chatInput);
    chatFooter.appendChild(sendBtn);
    chatPane.appendChild(chatHistory);
    chatPane.appendChild(chatFooter);

    panesContainer.appendChild(summaryPane);
    panesContainer.appendChild(chaptersPane);
    panesContainer.appendChild(subtitlesPane);
    panesContainer.appendChild(chatPane);

    sidebar.appendChild(header);
    sidebar.appendChild(tabsNav);
    sidebar.appendChild(panesContainer);
    
    sidebar.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target && target.classList.contains('ai-timestamp-link')) {
        const seconds = parseInt(target.getAttribute('data-seconds') || '0', 10);
        jumpToYoutubeTimestamp(seconds);
      }
    });

    document.body.appendChild(sidebar);
  }

  setTimeout(() => {
    sidebar!.style.right = '0px';
  }, 10);
}

let debugTrace: string[] = [];
function addDebugLog(msg: string) {
  const timestamp = new Date().toISOString().split('T')[1].split('.')[0];
  debugTrace.push(`[${timestamp}] ${msg}`);
  console.log(`[TranslateAI Debug] ${msg}`);
}

async function startYouTubeSummarization(targetLang: string) {
  debugTrace = [];
  currentTargetLang = targetLang;
  cachedTranscript = null;
  addDebugLog(`Starting YouTube summarization process for target language: ${targetLang}`);
  
  if (!window.location.href.includes('youtube.com/watch')) {
    showToast('This feature only works on YouTube video pages.', true);
    addDebugLog("Error: Not on a youtube.com/watch page.");
    return;
  }

  createSidebarUI();
  switchTab('summary');

  const summaryPane = document.getElementById('ai-pane-summary');
  const chaptersPane = document.getElementById('ai-pane-chapters');
  const subtitlesPane = document.getElementById('ai-pane-subtitles');
  const chatHistory = document.getElementById('ai-chat-history');

  if (summaryPane) summaryPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Extracting transcript...</div>';
  if (chaptersPane) chaptersPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Waiting for transcript...</div>';
  if (subtitlesPane) subtitlesPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Waiting for transcript...</div>';
  if (chatHistory) chatHistory.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Ask anything about the video!</div>';

  try {
    addDebugLog("Calling extractYouTubeTranscript()...");
    const result = await extractYouTubeTranscript();
    
    if (!result || !result.transcript) {
      addDebugLog("Extraction returned null. Transcript not found.");
      if (summaryPane) {
        summaryPane.innerHTML = `<div style="color:#991b1b; padding:10px; background:#fee2e2; border-radius:8px;">No transcript found for this video. The video might not have captions enabled.</div>
        <div style="margin-top: 15px; font-size: 11px; color: #555; text-align: left;"><b>Debug Log:</b><br><pre style="white-space: pre-wrap; word-wrap: break-word; overflow-x: auto; background: #f0f0f0; padding: 10px; border-radius: 5px; max-height: 400px; overflow-y: auto;">${debugTrace.join('\n')}</pre></div>`;
      }
      return;
    }

    const { transcript, segments } = result;
    cachedTranscript = transcript;

    renderSubtitlesPane(segments, targetLang);

    if (summaryPane) summaryPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Summarizing with Local LLM...<br>(this may take a moment)</div>';
    if (chaptersPane) chaptersPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Waiting for summary to finish...</div>';

    // Summary first, then chapters — sequentially. On a single local GPU,
    // concurrent requests just split throughput and double KV-cache pressure,
    // so running them one at a time is faster overall. Non-streaming requests are
    // used on purpose (see background/index.ts): the server keeps the model's
    // reasoning out of the returned answer only for non-streamed responses.
    if (summaryPane) {
      try {
        const resp = await chrome.runtime.sendMessage({ type: "SUMMARIZE", text: transcript, targetLang });
        if (resp && resp.summary) {
          summaryPane.innerHTML = renderMarkdown(resp.summary);
          summaryPane.scrollTop = 0;
          addDebugLog("Summary complete.");
        } else {
          summaryPane.innerHTML = `<div style="color:#991b1b; padding:10px; background:#fee2e2; border-radius:8px;">Error: ${resp?.error || "No summary was generated."}</div>`;
        }
      } catch (err) {
        addDebugLog(`Summary error: ${errorMessage(err)}`);
        summaryPane.innerHTML = `<div style="color:#991b1b; padding:10px; background:#fee2e2; border-radius:8px;">Error: ${errorMessage(err)}</div>`;
      }
    }

    if (chaptersPane) {
      chaptersPane.innerHTML = '<div style="display:flex; justify-content:center; align-items:center; height:100%; color:#606060;">Generating chapters...</div>';
      try {
        const resp = await chrome.runtime.sendMessage({ type: "CHAPTERS", transcript, targetLang });
        if (resp && resp.chapters) {
          chaptersPane.innerHTML = formatTimestampsWithLinks(renderMarkdown(resp.chapters));
          chaptersPane.scrollTop = 0;
          addDebugLog("Chapters complete.");
        } else {
          chaptersPane.innerHTML = `<div style="color:#991b1b; padding:10px; background:#fee2e2; border-radius:8px;">Error: ${resp?.error || "No chapters were generated."}</div>`;
        }
      } catch (err) {
        addDebugLog(`Chapters error: ${errorMessage(err)}`);
        chaptersPane.innerHTML = `<div style="color:#991b1b; padding:10px; background:#fee2e2; border-radius:8px;">Error: ${errorMessage(err)}</div>`;
      }
    }

  } catch (err) {
    addDebugLog(`Unexpected error in startYouTubeSummarization: ${errorMessage(err)}`);
    if (summaryPane) {
       summaryPane.innerHTML = `<div style="color:#991b1b; padding:10px; background:#fee2e2; border-radius:8px;">Failed to summarize: ${errorMessage(err)}</div>`;
    }
  }
}

async function extractYouTubeTranscript(): Promise<{ transcript: string; segments: Array<{ start: number; text: string }> } | null> {
  try {
    addDebugLog("Tier 1: Requesting player response from page MAIN world via background scripting...");
    const playerResponse = await chrome.runtime.sendMessage({ type: "YT_PLAYER_RESPONSE" })
      .then((r) => r?.response ?? null)
      .catch(() => null);

    if (playerResponse) {
      addDebugLog("Tier 1: Player response object obtained from memory.");
      const captionTracks = getCaptionTracks(playerResponse);
      if (captionTracks.length > 0) {
        addDebugLog(`Tier 1: Found ${captionTracks.length} caption tracks. Available languages: ${captionTracks.map((t) => t.languageCode).join(', ')}`);
        const track = selectCaptionTrack(captionTracks);

        if (track && track.baseUrl) {
          addDebugLog(`Tier 1: Selected track URL: ${track.baseUrl}`);
          const xmlResponse = await fetch(track.baseUrl).then(res => res.text());
          const { transcript, segments } = parseTranscriptXml(xmlResponse);
          addDebugLog(`Tier 1: XML fetched. Parsed ${segments.length} text/p nodes.`);
          if (transcript) {
            addDebugLog("Tier 1 Success: Successfully extracted transcript via movie_player API.");
            return { transcript, segments };
          } else {
             addDebugLog("Tier 1: Parsed XML but the resulting transcript was empty.");
          }
        } else {
           addDebugLog("Tier 1: Found tracks but none had a valid baseUrl.");
        }
      } else {
         addDebugLog("Tier 1: playerResponse contained no captionTracks.");
      }
    } else {
       addDebugLog("Tier 1 Failed: Could not get playerResponse from memory (timeout or missing).");
    }

    addDebugLog("Tier 2: Attempting DOM Scraping Fallback...");
    const domSegments = document.querySelectorAll('ytd-transcript-segment-renderer');
    if (domSegments.length > 0) {
      addDebugLog(`Tier 2: Found ${domSegments.length} transcript segments on screen.`);
      let domTranscript = "";
      const segments: Array<{ start: number; text: string }> = [];
      domSegments.forEach(seg => {
         const textEl = seg.querySelector('.segment-text');
         const timeEl = seg.querySelector('.segment-timestamp');
         if (textEl) {
           const text = (textEl.textContent || "").trim();
           const timeStr = timeEl ? (timeEl.textContent || "").trim() : "0:00";
           if (text.length > 0) {
             domTranscript += text + " ";
             
             const parts = timeStr.split(':').map(Number);
             let start = 0;
             if (parts.length === 2) start = parts[0] * 60 + parts[1];
             else if (parts.length === 3) start = parts[0] * 3600 + parts[1] * 60 + parts[2];
             
             segments.push({ start, text });
           }
         }
      });
      if (domTranscript.trim()) {
        addDebugLog("Tier 2 Success: Successfully scraped transcript from the screen (DOM).");
        return { transcript: domTranscript.trim(), segments };
      }
    } else {
       addDebugLog("Tier 2 Failed: No transcript segments found on screen (transcript panel is probably closed).");
    }

    addDebugLog("Tier 3: Direct InnerTube API Fetch from Content Script...");
    const url = new URL(window.location.href);
    const videoId = url.searchParams.get('v');
    if (videoId) {
      addDebugLog(`Tier 3: Attempting direct InnerTube API fetch for videoId: ${videoId}`);
      try {
        const response = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          credentials: 'omit',
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'ANDROID',
                clientVersion: '20.10.38'
              }
            },
            videoId: videoId
          })
        });

        if (!response.ok) {
          addDebugLog(`Tier 3 Failed: InnerTube API responded with status ${response.status}`);
        } else {
          const data = await response.json();
          const captionTracks = getCaptionTracks(data);

          if (captionTracks.length > 0) {
            addDebugLog(`Tier 3: Found ${captionTracks.length} tracks. Available: ${captionTracks.map((t) => t.languageCode).join(', ')}`);
            const track = selectCaptionTrack(captionTracks);

            if (track && track.baseUrl) {
              addDebugLog(`Tier 3: Selected track URL: ${track.baseUrl}`);
              const xmlResponse = await fetch(track.baseUrl, { credentials: 'omit' }).then(res => res.text());
              addDebugLog(`Tier 3: XML fetched. Length: ${xmlResponse.length}`);

              if (xmlResponse.length > 0) {
                const { transcript, segments } = parseTranscriptXml(xmlResponse);
                if (transcript) {
                  addDebugLog(`Tier 3 Success: Extracted ${segments.length} nodes. Transcript length: ${transcript.length}`);
                  return { transcript, segments };
                } else {
                  addDebugLog("Tier 3 Failed: Regex matched 0 nodes in XML.");
                }
              } else {
                addDebugLog("Tier 3 Failed: XML response length was 0.");
              }
            } else {
              addDebugLog("Tier 3 Failed: No valid baseUrl found in tracks.");
            }
          } else {
            addDebugLog("Tier 3 Failed: No caption tracks in InnerTube JSON.");
          }
        }
      } catch (innerErr) {
        addDebugLog(`Tier 3 Exception: ${errorMessage(innerErr)}`);
      }
    } else {
       addDebugLog("Tier 3 Failed: Could not parse video ID from URL.");
    }

    return null;
  } catch (e) {
    addDebugLog(`Fatal extraction error: ${errorMessage(e)}`);
    console.error("Extraction failed:", e);
    return null;
  }
}
