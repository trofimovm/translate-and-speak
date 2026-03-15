// Import shared library
importScripts('lib.js');

// =====================================================
// Адаптация lib.js для background.js
// =====================================================
const PROVIDERS = {};
for (const [key, config] of Object.entries(PROVIDERS_CONFIG)) {
  PROVIDERS[key] = {
    ...config,
    authHeader: config.buildAuthHeader,
    parseSSE: key === 'openai' ? parseOpenAISSE : parseAnthropicSSE
  };
}

// Обёртка fetchWithRetry для глобального fetch
async function fetchRetry(url, options, maxRetries = 3) {
  return fetchWithRetry(fetch, url, options, maxRetries);
}

// =====================================================
// Получение настроек
// =====================================================
function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get([
      'provider', 'model', 'target_language',
      'openai_api_key', 'anthropic_api_key',
      'tts_model', 'tts_voice'
    ], (result) => {
      resolve({
        provider: result.provider || 'openai',
        model: result.model || 'gpt-5.4',
        targetLanguage: result.target_language || 'Russian',
        openaiKey: result.openai_api_key || '',
        anthropicKey: result.anthropic_api_key || '',
        ttsModel: result.tts_model || 'tts-1-hd',
        ttsVoice: result.tts_voice || 'nova'
      });
    });
  });
}

function getApiKey(settings) {
  return getApiKeyForProvider(settings);
}

// =====================================================
// Контекстное меню
// =====================================================
function createOrUpdateContextMenus(targetLanguage) {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'translate',
      title: chrome.i18n.getMessage('translateTo', [targetLanguage, '⌃+S']),
      contexts: ['selection']
    });
    chrome.contextMenus.create({
      id: 'translate-and-speak',
      title: chrome.i18n.getMessage('translateAndSpeak', [targetLanguage, '⌘+⇧+S']),
      contexts: ['selection']
    });
    chrome.contextMenus.create({
      id: 'summarize',
      title: chrome.i18n.getMessage('summarizeText', ['⌃+⌘+S']),
      contexts: ['selection']
    });
  });
}

function initContextMenus() {
  chrome.storage.local.get(['target_language'], function(result) {
    const targetLanguage = result.target_language || 'Russian';
    createOrUpdateContextMenus(targetLanguage);
  });
}

chrome.runtime.onInstalled.addListener(() => { initContextMenus(); });
chrome.runtime.onStartup?.addListener(() => { initContextMenus(); });
initContextMenus();

chrome.storage.onChanged.addListener(function(changes, namespace) {
  if (namespace === 'local' && changes.target_language) {
    createOrUpdateContextMenus(changes.target_language.newValue);
  }
});

// =====================================================
// Безопасная отправка сообщений + инъекция content script
// =====================================================
async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { ping: true });
  } catch (e) {
    // Content script не загружен — инжектим
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['lib.js', 'content.js']
    });
  }
}

function safeSendMessage(tabId, message) {
  chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

// =====================================================
// Горячие клавиши
// =====================================================
chrome.commands.onCommand.addListener((command) => {
  if (command === 'translate-text' || command === 'translate-and-speak' || command === 'summarize-text') {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      const activeTab = tabs[0];
      chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        function: () => window.getSelection().toString()
      }, function(results) {
        if (results && results[0] && results[0].result) {
          const selectedText = results[0].result;
          if (selectedText.trim() !== '') {
            if (command === 'translate-text') translateText(selectedText, activeTab.id, false);
            else if (command === 'translate-and-speak') translateText(selectedText, activeTab.id, true);
            else if (command === 'summarize-text') summarizeText(selectedText, activeTab.id);
          }
        }
      });
    });
  }
});

chrome.contextMenus.onClicked.addListener(function(info, tab) {
  if (info.menuItemId === 'translate') translateText(info.selectionText, tab.id, false);
  else if (info.menuItemId === 'translate-and-speak') translateText(info.selectionText, tab.id, true);
  else if (info.menuItemId === 'summarize') summarizeText(info.selectionText, tab.id);
});

// =====================================================
// Перевод текста
// =====================================================
async function translateText(text, tabId, shouldSpeak) {
  await ensureContentScript(tabId);
  const settings = await getSettings();
  safeSendMessage(tabId, { loading: true, modelInfo: { provider: settings.provider, model: settings.model } });
  const apiKey = getApiKey(settings);

  if (!apiKey) {
    safeSendMessage(tabId, { error: 'API ключ не настроен. Настройте расширение в меню настроек.' });
    chrome.runtime.openOptionsPage();
    return;
  }

  // Кэш (только без озвучки)
  if (!shouldSpeak) {
    const cached = getCached(text, settings.targetLanguage, settings.model);
    if (cached) {
      safeSendMessage(tabId, { translatedText: cached });
      safeSendMessage(tabId, { endText: true });
      return;
    }
  }

  const provider = PROVIDERS[settings.provider];
  const systemPrompt = buildTranslationPrompt(settings.targetLanguage);

  if (settings.provider === 'anthropic') {
    await makeAnthropicStreamRequest(provider, apiKey, settings.model, systemPrompt, text, tabId, 0, shouldSpeak, settings);
  } else {
    await makeOpenAIStreamRequest(provider, apiKey, settings.model, systemPrompt, text, tabId, 0, shouldSpeak, settings);
  }
}

// =====================================================
// Суммаризация
// =====================================================
async function summarizeText(text, tabId) {
  await ensureContentScript(tabId);
  const settings = await getSettings();
  safeSendMessage(tabId, { loading: true, isSummary: true, modelInfo: { provider: settings.provider, model: settings.model } });
  const apiKey = getApiKey(settings);

  if (!apiKey) {
    safeSendMessage(tabId, { error: 'API ключ не настроен. Настройте расширение в меню настроек.' });
    chrome.runtime.openOptionsPage();
    return;
  }

  const provider = PROVIDERS[settings.provider];
  const summaryTitle = chrome.i18n.getMessage('summaryTitle') || 'Summary:';
  const keyPointsTitle = chrome.i18n.getMessage('keyPointsTitle') || 'Key points:';
  const systemPrompt = buildSummaryPrompt(settings.targetLanguage, summaryTitle, keyPointsTitle);

  if (settings.provider === 'anthropic') {
    await makeAnthropicStreamRequest(provider, apiKey, settings.model, systemPrompt, text, tabId, 0.3, false, settings, true);
  } else {
    await makeOpenAIStreamRequest(provider, apiKey, settings.model, systemPrompt, text, tabId, 0.3, false, settings, true);
  }
}

// =====================================================
// OpenAI streaming
// =====================================================
async function makeOpenAIStreamRequest(provider, apiKey, model, systemPrompt, text, tabId, temperature, shouldSpeak, settings, isSummary = false) {
  const url = provider.apiBase + '/chat/completions';
  const headers = { 'Content-Type': 'application/json', ...provider.authHeader(apiKey) };
  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text }
    ],
    temperature,
    stream: true,
    stream_options: { include_usage: true }
  };

  try {
    const response = await fetchRetry(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`HTTP ${response.status}: ${errBody.substring(0, 200)}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '', fullText = '', doneSent = false;
    let usage = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (!doneSent) {
          safeSendMessage(tabId, isSummary ? { endSummary: true, usage } : { endText: true, usage });
        }
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        let data = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        if (data.startsWith('data: ')) {
          let json = data.slice(6);
          if (json.trim() === '[DONE]') {
            doneSent = true;
            safeSendMessage(tabId, isSummary ? { endSummary: true, usage } : { endText: true, usage });
            if (!isSummary) setCache(text, settings.targetLanguage, settings.model, fullText);
            if (shouldSpeak && fullText) speakText(fullText, tabId);
          } else {
            try {
              const raw = JSON.parse(json);
              if (raw.usage) {
                usage = { input: raw.usage.prompt_tokens, output: raw.usage.completion_tokens };
              }
              if (raw.choices && raw.choices[0] && raw.choices[0].delta && raw.choices[0].delta.content) {
                const content = raw.choices[0].delta.content;
                fullText += content;
                safeSendMessage(tabId, isSummary ? { summaryText: content } : { translatedText: content });
              }
            } catch (e) {}
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  } catch (error) {
    console.error('Error:', error);
    safeSendMessage(tabId, { error: error.message });
  }
}

// =====================================================
// Anthropic streaming
// =====================================================
async function makeAnthropicStreamRequest(provider, apiKey, model, systemPrompt, text, tabId, temperature, shouldSpeak, settings, isSummary = false) {
  const url = provider.apiBase + '/messages';
  const headers = { 'Content-Type': 'application/json', ...provider.authHeader(apiKey) };
  const body = {
    model,
    max_tokens: 4096,
    system: systemPrompt,
    messages: [{ role: 'user', content: text }],
    temperature,
    stream: true
  };

  try {
    const response = await fetchRetry(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`HTTP ${response.status}: ${errBody.substring(0, 200)}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '', fullText = '', doneSent = false;
    let usage = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (!doneSent) {
          safeSendMessage(tabId, isSummary ? { endSummary: true, usage } : { endText: true, usage });
          if (!isSummary) setCache(text, settings.targetLanguage, settings.model, fullText);
          if (shouldSpeak && fullText) speakText(fullText, tabId);
        }
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        let chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let eventType = '', jsonData = '';
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event: ')) eventType = line.slice(7).trim();
          else if (line.startsWith('data: ')) jsonData = line.slice(6);
        }

        // Anthropic: parse usage from message_start and message_delta
        if (jsonData && (eventType === 'message_start' || eventType === 'message_delta')) {
          try {
            const raw = JSON.parse(jsonData);
            if (eventType === 'message_start' && raw.message && raw.message.usage) {
              usage = { input: raw.message.usage.input_tokens, output: 0 };
            }
            if (eventType === 'message_delta' && raw.usage) {
              if (!usage) usage = { input: 0, output: 0 };
              usage.output = raw.usage.output_tokens;
            }
          } catch (e) {}
        }

        if (eventType === 'message_stop') {
          doneSent = true;
          safeSendMessage(tabId, isSummary ? { endSummary: true, usage } : { endText: true, usage });
          if (!isSummary) setCache(text, settings.targetLanguage, settings.model, fullText);
          if (shouldSpeak && fullText) speakText(fullText, tabId);
        } else if (jsonData && eventType) {
          const parsed = provider.parseSSE(eventType, jsonData);
          if (parsed.content) {
            fullText += parsed.content;
            safeSendMessage(tabId, isSummary ? { summaryText: parsed.content } : { translatedText: parsed.content });
          }
        }

        boundary = buffer.indexOf('\n\n');
      }
    }
  } catch (error) {
    console.error('Error:', error);
    safeSendMessage(tabId, { error: error.message });
  }
}

// =====================================================
// TTS (всегда OpenAI)
// =====================================================
const lastAudioBufferByTab = {};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "downloadAudio") {
    const tabId = sender?.tab?.id;
    if (tabId && lastAudioBufferByTab[tabId]) {
      createAudioPlayerTab(lastAudioBufferByTab[tabId]);
    } else {
      safeSendMessage(sender.tab.id, { error: 'Аудио недоступно' });
    }
  }
  if (message.action === "getProviders") {
    const result = {};
    for (const [key, p] of Object.entries(PROVIDERS)) {
      result[key] = { name: p.name, models: p.models, ttsModels: p.ttsModels, voices: p.voices };
    }
    sendResponse(result);
    return true;
  }
  if (message.action === "testApiKey") {
    testApiKey(message.provider, message.apiKey).then(r => sendResponse(r));
    return true;
  }
});

async function testApiKey(providerName, apiKey) {
  try {
    const provider = PROVIDERS[providerName];
    if (!provider) return { success: false, error: 'Unknown provider' };

    if (providerName === 'openai') {
      const response = await fetch(provider.apiBase + '/models', {
        headers: { ...provider.authHeader(apiKey) }
      });
      return response.ok ? { success: true } : { success: false, error: `HTTP ${response.status}` };
    } else if (providerName === 'anthropic') {
      const response = await fetch(provider.apiBase + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...provider.authHeader(apiKey) },
        body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] })
      });
      if (response.ok || response.status === 400) return { success: true };
      if (response.status === 401) return { success: false, error: 'Invalid API key' };
      return { success: false, error: `HTTP ${response.status}` };
    }
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function speakText(text, tabId) {
  safeSendMessage(tabId, { speakLoading: true });

  const settings = await getSettings();
  const apiKey = settings.openaiKey;

  if (!apiKey) {
    safeSendMessage(tabId, { error: 'OpenAI API ключ необходим для TTS. Настройте его.' });
    return;
  }
  if (!text || text.trim() === '') {
    safeSendMessage(tabId, { error: 'Пустой текст для озвучивания' });
    return;
  }

  try {
    const response = await fetchRetry('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({ model: settings.ttsModel, voice: settings.ttsVoice, input: text, response_format: 'mp3' })
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const arrayBuffer = await response.arrayBuffer();
    // Конвертируем в base64 data URL в service worker, чтобы не
    // отправлять сырой массив байтов через message passing
    const bytes = new Uint8Array(arrayBuffer);
    lastAudioBufferByTab[tabId] = Array.from(bytes); // для downloadAudio
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    const dataUrl = 'data:audio/mp3;base64,' + btoa(binary);

    safeSendMessage(tabId, { audioDataUrl: dataUrl, speakDone: true });
  } catch (error) {
    console.error('Speech API Error:', error);
    safeSendMessage(tabId, { error: error.message, speakDone: true });
  }
}

function createAudioPlayerTab(audioBuffer) {
  const uint8Array = new Uint8Array(audioBuffer);
  const blob = new Blob([uint8Array], { type: 'audio/mp3' });
  const audioUrl = URL.createObjectURL(blob);

  const playerHTML = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Audio Player</title>
  <style>body{font-family:Arial,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;background:#f5f5f5}.player-container{background:white;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.1);padding:20px;text-align:center;width:80%;max-width:500px}h1{margin-top:0;color:#333}.controls{margin:20px 0}button{background:#4CAF50;border:none;color:white;padding:10px 15px;font-size:16px;margin:4px 2px;cursor:pointer;border-radius:4px}button.speed{background:#2196F3}.download-btn{margin-top:20px;background:#ff9800}</style>
  </head><body><div class="player-container"><h1>Audio Player</h1>
  <audio id="audio-player" controls style="width:100%"></audio>
  <div class="controls"><button class="speed" onclick="changeSpeed(1.0)">x1.0</button><button class="speed" onclick="changeSpeed(1.5)">x1.5</button><button class="speed" onclick="changeSpeed(2.0)">x2.0</button></div>
  <button class="download-btn" onclick="downloadAudio()">Download MP3</button></div>
  <script>const ap=document.getElementById('audio-player');ap.src="${audioUrl}";function changeSpeed(s){ap.playbackRate=s}function downloadAudio(){const a=document.createElement('a');a.href="${audioUrl}";a.download='audio.mp3';document.body.appendChild(a);a.click();document.body.removeChild(a)}ap.play().catch(e=>console.log('Auto-play prevented:',e))</script>
  </body></html>`;

  chrome.tabs.create({ url: 'data:text/html;charset=UTF-8,' + encodeURIComponent(playerHTML) });
}
