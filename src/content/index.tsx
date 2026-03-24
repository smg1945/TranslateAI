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
        const nonTranslatableTags = ['script', 'style', 'noscript', 'code', 'pre'];
        if (nonTranslatableTags.includes(parentTag)) {
          return NodeFilter.FILTER_REJECT;
        }
        if (node.textContent && node.textContent.trim().length > 0) {
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_REJECT;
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
    const { targetLang, provider } = request;
    translatePage(targetLang, provider);
  }
  return true;
});

async function translatePage(targetLang: string, provider: string) {
  const textNodes = getTranslatableTextNodes();
  console.log(`Found ${textNodes.length} text nodes to translate.`);
  showToast(`Found ${textNodes.length} elements to translate...`);

  if (textNodes.length === 0) {
    showToast('No text found to translate.', true);
    return;
  }

  // To avoid overwhelming the API, we can send text in chunks
  const batchSize = 100; 
  let successCount = 0;
  
  for (let i = 0; i < textNodes.length; i += batchSize) {
    const batch = textNodes.slice(i, i + batchSize);
    const texts = batch.map(node => node.textContent || "");

    let retries = 3;
    let success = false;

    while (retries > 0 && !success) {
      try {
        const response = await chrome.runtime.sendMessage({
          type: "TRANSLATE_BATCH",
          texts,
          targetLang,
          provider
        });

        if (response && response.translatedTexts) {
          batch.forEach((node, index) => {
             if (response.translatedTexts[index]) {
               node.textContent = response.translatedTexts[index];
             }
          });
          successCount += batch.length;
          showToast(`Translating... (${successCount}/${textNodes.length})`);
          success = true;
          
          // Delay between requests to not exceed the 15 RPM free tier limit
          // 60 seconds / 15 requests = 4 seconds per request. We use 4500ms to be safe.
          await new Promise(res => setTimeout(res, 4500));
        } else if (response && response.error) {
          console.error("Translation error:", response.error);
          
          const errMsg = response.error.toLowerCase();
          // Check for rate limit / quota errors
          if (errMsg.includes("quota") || errMsg.includes("429") || errMsg.includes("retry") || errMsg.includes("limit: 0")) {
            showToast(`API Rate limit. Waiting before retry... (${retries} left)`);
            
            // Extract wait time if Gemini API specifies it in the error message
            let waitTime = 10000; // default 10s wait
            const match = response.error.match(/retry in (\d+(\.\d+)?)s/i);
            if (match && match[1]) {
              waitTime = (parseFloat(match[1]) * 1000) + 2000; // Add 2s buffer
            }
            
            console.log(`Waiting ${waitTime}ms before retrying...`);
            await new Promise(res => setTimeout(res, waitTime));
            retries--;
          } else {
            showToast(`Error: ${response.error}`, true);
            return; // Stop on fatal error to prevent spamming
          }
        } else {
          showToast(`Unknown error communicating with background script.`, true);
          return;
        }
      } catch (err: any) {
        console.error("Failed to send message to background:", err);
        showToast(`Network Error: ${err.message || String(err)}`, true);
        return;
      }
    }
    
    if (!success) {
      showToast(`Failed to translate a chunk after retries. Stopping.`, true);
      return;
    }
  }
  console.log("Translation complete.");
  showToast('Translation complete!');
}
