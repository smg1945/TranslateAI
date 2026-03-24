console.log("AI Translator Content Script loaded");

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

  // To avoid overwhelming the API, we can send text in chunks
  const batchSize = 20; 
  for (let i = 0; i < textNodes.length; i += batchSize) {
    const batch = textNodes.slice(i, i + batchSize);
    const texts = batch.map(node => node.textContent || "");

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
      } else if (response && response.error) {
        console.error("Translation error:", response.error);
      }
    } catch (err) {
      console.error("Failed to send message to background:", err);
    }
  }
  console.log("Translation complete.");
}
