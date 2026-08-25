import { useState, useEffect } from 'react';

function App() {
  const [localApiUrl, setLocalApiUrl] = useState('http://localhost:8080/v1');
  const [targetLang, setTargetLang] = useState('ko');
  const [status, setStatus] = useState('');
  const [showingTranslation, setShowingTranslation] = useState(true);

  useEffect(() => {
    // Load saved settings
    if (chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['localApiUrl', 'targetLang'], (result) => {
        if (result.localApiUrl) setLocalApiUrl(result.localApiUrl as string);
        if (result.targetLang) setTargetLang(result.targetLang as string);
      });
    }
  }, []);

  const handleSave = () => {
    if (chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ localApiUrl, targetLang }, () => {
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
        chrome.tabs.sendMessage(tab.id, { type: 'START_TRANSLATE', targetLang }, () => {
          if (chrome.runtime.lastError) {
            setStatus('Error: Refresh the page and try again.');
          } else {
             setStatus('Translation started!');
             setTimeout(() => setStatus(''), 2000);
          }
        });
      }
    }
  };

  const handleDownloadSubtitles = async () => {
    if (chrome && chrome.tabs) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'DOWNLOAD_SUBTITLES' }, () => {
          if (chrome.runtime.lastError) {
            setStatus('Error: Refresh the page and try again.');
          } else {
             setStatus('Download triggered!');
             setTimeout(() => setStatus(''), 2000);
          }
        });
      }
    }
  };

  const handleToggleTranslation = async () => {
    if (chrome && chrome.tabs) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_TRANSLATION' }, (response) => {
          if (chrome.runtime.lastError) {
            setStatus('Error: Refresh the page and try again.');
          } else if (response && typeof response.total === 'number') {
            if (response.total === 0) {
              setStatus('Nothing translated on this page yet.');
            } else {
              setShowingTranslation(response.showingTranslation);
              setStatus(response.showingTranslation ? 'Showing translation.' : 'Showing original.');
            }
            setTimeout(() => setStatus(''), 2000);
          }
        });
      }
    }
  };

  const handleSummarizeYouTube = async () => {
    if (chrome && chrome.tabs) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab.url && !tab.url.includes('youtube.com/watch')) {
        setStatus('Please navigate to a YouTube video first.');
        return;
      }
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'SUMMARIZE_YOUTUBE', targetLang }, () => {
          if (chrome.runtime.lastError) {
            setStatus('Error: Refresh the YouTube page and try again.');
          } else {
             setStatus('Summary started! Check the sidebar.');
             setTimeout(() => setStatus(''), 2000);
          }
        });
      }
    }
  };

  return (
    <div className="w-full h-full p-4 bg-white flex flex-col gap-4 text-sm font-sans">
      <h1 className="text-xl font-bold text-gray-800">Local AI Translator</h1>
      
      <div className="flex flex-col gap-1">
        <label className="font-semibold text-gray-600">Local API URL</label>
        <input 
          type="text" 
          value={localApiUrl} 
          onChange={(e) => setLocalApiUrl(e.target.value)} 
          placeholder="http://localhost:8080/v1"
          className="p-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <span className="text-xs text-gray-500">Must be OpenAI API compatible (e.g., llama-server or LM Studio)</span>
      </div>

      <div className="flex flex-col gap-1">
        <label className="font-semibold text-gray-600">Target Language (Summary & Translation)</label>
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

      <div className="grid grid-cols-1 gap-2">
        <button
          onClick={handleTranslate}
          className="bg-blue-600 text-white font-semibold py-2 rounded hover:bg-blue-500 transition-colors"
        >
          Translate Page
        </button>

        <button
          onClick={handleToggleTranslation}
          className="bg-slate-200 text-slate-800 font-semibold py-2 rounded hover:bg-slate-300 transition-colors"
        >
          {showingTranslation ? 'Show Original' : 'Show Translation'}
        </button>

        <button
          onClick={handleDownloadSubtitles}
          className="bg-green-600 text-white font-semibold py-2 rounded hover:bg-green-500 transition-colors"
        >
          Download Translated Text (Subtitles)
        </button>

        <button 
          onClick={handleSummarizeYouTube}
          className="bg-red-600 text-white font-semibold py-2 rounded hover:bg-red-500 transition-colors flex items-center justify-center gap-2"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
            <path d="M8.051 1.999h.089c.822.003 4.987.033 6.11.335a2.01 2.01 0 0 1 1.415 1.42c.101.38.172.883.22 1.402l.01.104.022.26.008.104c.065.914.073 1.77.074 1.957v.075c-.001.194-.01 1.052-.072 1.972l-.008.104-.022.26-.01.104c-.048.519-.119 1.023-.22 1.402a2.007 2.007 0 0 1-1.415 1.42c-1.16.312-5.569.334-6.18.335h-.142c-.309 0-1.587-.006-2.927-.052l-.17-.006-.087-.004-.171-.007-.171-.007c-1.11-.049-2.167-.128-2.654-.26a2.007 2.007 0 0 1-1.415-1.419c-.111-.417-.185-.986-.235-1.558L.09 9.82l-.008-.104A31.4 31.4 0 0 1 0 7.68v-.123c.002-.215.01-.958.064-1.778l.007-.103.003-.052.008-.104.022-.26.01-.104c.048-.519.119-1.023.22-1.402a2.007 2.007 0 0 1 1.415-1.42c.487-.13 1.544-.21 2.654-.26l.17-.007.172-.006.086-.003.171-.007A99.788 99.788 0 0 1 7.858 2h.193zM6.4 5.209v4.818l4.157-2.408L6.4 5.209z"/>
          </svg>
          Summarize YouTube Video
        </button>
      </div>

      {status && <p className="text-center text-xs text-gray-600 mt-2 font-medium">{status}</p>}
    </div>
  );
}

export default App;
