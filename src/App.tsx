import { useState, useEffect } from 'react';

function App() {
  const [apiKey, setApiKey] = useState('');
  const [provider, setProvider] = useState('openai'); // openai or gemini
  const [targetLang, setTargetLang] = useState('ko');
  const [status, setStatus] = useState('');

  useEffect(() => {
    // Load saved settings
    if (chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['apiKey', 'provider', 'targetLang'], (result) => {
        if (result.apiKey) setApiKey(result.apiKey as string);
        if (result.provider) setProvider(result.provider as string);
        if (result.targetLang) setTargetLang(result.targetLang as string);
      });
    }
  }, []);

  const handleSave = () => {
    if (chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ apiKey, provider, targetLang }, () => {
        setStatus('Settings saved!');
        setTimeout(() => setStatus(''), 2000);
      });
    } else {
      setStatus('Storage API not available (run as extension).');
    }
  };

  const handleTranslate = async () => {
    setStatus('Translating...');
    if (chrome && chrome.tabs) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab.id) {
        // Send message to content script to trigger translation
        chrome.tabs.sendMessage(tab.id, { type: 'START_TRANSLATE', targetLang, provider }, (response) => {
          if (chrome.runtime.lastError) {
            setStatus('Error: Refresh the page and try again.');
          } else {
             setStatus('Translation started!');
          }
        });
      }
    } else {
      setStatus('Tabs API not available.');
    }
  };

  return (
    <div className="w-full h-full p-4 bg-white flex flex-col gap-4 text-sm font-sans">
      <h1 className="text-xl font-bold text-gray-800">AI Translator</h1>
      
      <div className="flex flex-col gap-1">
        <label className="font-semibold text-gray-600">AI Provider</label>
        <select 
          value={provider} 
          onChange={(e) => setProvider(e.target.value)}
          className="p-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="openai">OpenAI</option>
          <option value="gemini">Google Gemini</option>
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <label className="font-semibold text-gray-600">API Key</label>
        <input 
          type="password" 
          value={apiKey} 
          onChange={(e) => setApiKey(e.target.value)} 
          placeholder="Enter your API key"
          className="p-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="font-semibold text-gray-600">Target Language</label>
        <select 
          value={targetLang} 
          onChange={(e) => setTargetLang(e.target.value)}
          className="p-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="ko">Korean</option>
          <option value="en">English</option>
          <option value="ja">Japanese</option>
          <option value="es">Spanish</option>
          <option value="zh">Chinese</option>
          <option value="fr">French</option>
          <option value="de">German</option>
        </select>
      </div>

      <button 
        onClick={handleSave}
        className="mt-2 bg-gray-800 text-white font-semibold py-2 rounded hover:bg-gray-700 transition-colors"
      >
        Save Settings
      </button>

      <hr className="my-2" />

      <button 
        onClick={handleTranslate}
        className="bg-blue-600 text-white font-semibold py-2 rounded hover:bg-blue-500 transition-colors"
      >
        Translate Page
      </button>

      {status && <p className="text-center text-xs text-green-600 mt-2">{status}</p>}
    </div>
  );
}

export default App;
