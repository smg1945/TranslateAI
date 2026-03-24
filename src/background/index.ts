chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "TRANSLATE_BATCH") {
    handleTranslation(request.texts, request.targetLang, request.provider)
      .then(translatedTexts => sendResponse({ translatedTexts }))
      .catch(error => sendResponse({ error: error.message || String(error) }));
    return true; // Keep message channel open for async response
  }
});

async function handleTranslation(texts: string[], targetLang: string, provider: string): Promise<string[]> {
  const result = await chrome.storage.local.get(['apiKey']);
  const apiKey = result.apiKey as string;

  if (!apiKey) {
    throw new Error('API Key is not set in extension options.');
  }

  const systemPrompt = `You are a professional translator. Translate the following array of strings to the language code: ${targetLang}. 
Return exactly a valid JSON array of strings in the exact same order. Do not include markdown formatting or any other text.`;
  const userContent = JSON.stringify(texts);

  if (provider === 'openai') {
    return await translateOpenAI(apiKey, systemPrompt, userContent, texts.length);
  } else if (provider === 'gemini') {
    return await translateGemini(apiKey, systemPrompt, userContent, texts.length);
  } else {
    throw new Error('Unknown AI provider selected.');
  }
}

async function translateOpenAI(apiKey: string, systemPrompt: string, userContent: string, expectedLength: number): Promise<string[]> {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'gpt-3.5-turbo', // or gpt-4o, configurable later
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ],
      temperature: 0.3
    })
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error?.message || 'Failed to fetch from OpenAI');
  }

  const data = await response.json();
  const content = data.choices[0].message.content.trim();
  
  return parseResponse(content, expectedLength);
}

async function translateGemini(apiKey: string, systemPrompt: string, userContent: string, expectedLength: number): Promise<string[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      contents: [{
        role: "user",
        parts: [{ text: systemPrompt + "\n\n" + userContent }]
      }],
      generationConfig: {
        temperature: 0.3
      }
    })
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error?.message || 'Failed to fetch from Gemini');
  }

  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  
  return parseResponse(text, expectedLength);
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
  } catch (e) {
    throw new Error('Failed to parse translation API response.');
  }
}
