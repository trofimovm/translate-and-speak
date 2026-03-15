let accumulatedText = '';
let audioElement = null;
let currentPlaybackRate = 1.0;
let dragCleanup = null; // для очистки drag listeners

// Загружаем скорость воспроизведения
chrome.storage.local.get(['playbackRate'], function(result) {
  if (result.playbackRate) currentPlaybackRate = result.playbackRate;
});

// formatText, formatSummaryText, markdownToHtml, escHtml, inlineFormat, calculateCost
// загружаются из lib.js (подключён в manifest.json перед content.js)

// =====================================================
// Тёмная тема
// =====================================================
function isDarkMode() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function getThemeStyles() {
  if (isDarkMode()) {
    return {
      bg: '#1e1e2e', color: '#e0e0e0', border: '#555',
      headerBg: '#2a2a3e', btnBg: '#3a3a5e', btnHover: '#4a4a6e'
    };
  }
  return {
    bg: '#ffffff', color: '#333333', border: '#ddd',
    headerBg: '#f5f5f5', btnBg: '#f0f0f0', btnHover: '#e0e0e0'
  };
}

// =====================================================
// Панель перевода (draggable, resizable, close button)
// =====================================================
function createTranslationPanel() {
  const theme = getThemeStyles();

  const panel = document.createElement('div');
  panel.id = 'translationPanel';
  panel.style.cssText = `
    position: fixed; right: 20px; bottom: 20px;
    width: 420px; max-width: 90vw; min-width: 280px;
    max-height: 70vh; min-height: 120px;
    background: ${theme.bg}; color: ${theme.color};
    border: 1px solid ${theme.border}; border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.18);
    z-index: 2147483647; display: flex; flex-direction: column;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    resize: both; overflow: hidden;
  `;

  // Header (draggable)
  const header = document.createElement('div');
  header.id = 'translationPanelHeader';
  header.style.cssText = `
    display: flex; justify-content: space-between; align-items: center;
    padding: 10px 14px; background: ${theme.headerBg};
    border-bottom: 1px solid ${theme.border}; cursor: grab;
    border-radius: 12px 12px 0 0; flex-shrink: 0; user-select: none;
  `;

  const title = document.createElement('span');
  title.style.cssText = 'font-weight: 600; font-size: 13px; opacity: 0.7;';
  title.textContent = chrome.i18n.getMessage("appName") || 'Translation';
  header.appendChild(title);

  const headerBtns = document.createElement('div');
  headerBtns.style.cssText = 'display: flex; gap: 6px; align-items: center;';

  // Кнопка копирования
  const copyBtn = document.createElement('button');
  copyBtn.textContent = '📋';
  copyBtn.title = 'Copy';
  copyBtn.style.cssText = 'background: none; border: none; cursor: pointer; font-size: 16px; padding: 2px 4px; opacity: 0.6; transition: opacity 0.2s;';
  copyBtn.onmouseenter = () => copyBtn.style.opacity = '1';
  copyBtn.onmouseleave = () => copyBtn.style.opacity = '0.6';
  copyBtn.onclick = () => {
    const content = panel.querySelector('#translationContent');
    if (content) {
      navigator.clipboard.writeText(content.innerText).then(() => {
        copyBtn.textContent = '✓';
        setTimeout(() => copyBtn.textContent = '📋', 1500);
      });
    }
  };
  headerBtns.appendChild(copyBtn);

  // Кнопка закрытия
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.title = 'Close';
  closeBtn.style.cssText = `
    background: none; border: none; cursor: pointer; font-size: 16px;
    color: ${theme.color}; padding: 2px 6px; opacity: 0.6;
    transition: opacity 0.2s; font-weight: bold;
  `;
  closeBtn.onmouseenter = () => { closeBtn.style.opacity = '1'; closeBtn.style.color = '#f44336'; };
  closeBtn.onmouseleave = () => { closeBtn.style.opacity = '0.6'; closeBtn.style.color = theme.color; };
  closeBtn.onclick = () => closePanel();
  headerBtns.appendChild(closeBtn);
  header.appendChild(headerBtns);
  panel.appendChild(header);

  // Content area
  const content = document.createElement('div');
  content.id = 'translationContent';
  content.style.cssText = `
    padding: 14px; overflow-y: auto; flex: 1;
    font-size: 14px; line-height: 1.5; white-space: pre-wrap;
  `;
  panel.appendChild(content);

  // Status bar
  const statusBar = document.createElement('div');
  statusBar.id = 'translationStatusBar';
  statusBar.style.cssText = `
    padding: 6px 14px; font-size: 11px; opacity: 0.6;
    border-top: 1px solid ${theme.border}; flex-shrink: 0;
    display: flex; justify-content: space-between; align-items: center;
    font-family: 'SF Mono', Menlo, Consolas, monospace;
  `;
  const modelInfo = window._translatorModelInfo;
  if (modelInfo) statusBar.textContent = modelInfo.model;
  panel.appendChild(statusBar);

  // Drag logic (с cleanup)
  dragCleanup = makeDraggable(panel, header);

  document.body.appendChild(panel);
  return panel;
}

function closePanel() {
  const panel = document.getElementById('translationPanel');
  if (panel) panel.remove();
  if (audioElement) { audioElement.pause(); audioElement = null; }
  if (dragCleanup) { dragCleanup(); dragCleanup = null; }
  const audioContainer = document.getElementById('audio-container');
  if (audioContainer) audioContainer.remove();
}

function makeDraggable(element, handle) {
  let offsetX, offsetY, isDragging = false;

  const onMouseDown = (e) => {
    if (e.target.tagName === 'BUTTON') return;
    isDragging = true;
    handle.style.cursor = 'grabbing';
    offsetX = e.clientX - element.getBoundingClientRect().left;
    offsetY = e.clientY - element.getBoundingClientRect().top;
    e.preventDefault();
  };

  const onMouseMove = (e) => {
    if (!isDragging) return;
    element.style.left = Math.max(0, Math.min(e.clientX - offsetX, window.innerWidth - 100)) + 'px';
    element.style.top = Math.max(0, Math.min(e.clientY - offsetY, window.innerHeight - 50)) + 'px';
    element.style.right = 'auto';
    element.style.bottom = 'auto';
  };

  const onMouseUp = () => {
    if (isDragging) { isDragging = false; handle.style.cursor = 'grab'; }
  };

  handle.addEventListener('mousedown', onMouseDown);
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('mouseup', onMouseUp);

  // Возвращаем функцию очистки
  return () => {
    handle.removeEventListener('mousedown', onMouseDown);
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  };
}

// =====================================================
// Статус-бар
// =====================================================
function updateStatusBar(usage) {
  const statusBar = document.getElementById('translationStatusBar');
  if (!statusBar) return;

  const modelInfo = window._translatorModelInfo;
  const parts = [];
  if (modelInfo) parts.push(modelInfo.model);

  if (usage) {
    const tokIn = usage.input || 0;
    const tokOut = usage.output || 0;
    parts.push(`in: ${tokIn}  out: ${tokOut}`);
    if (modelInfo && typeof calculateCost === 'function') {
      const cost = calculateCost(modelInfo.model, tokIn, tokOut);
      if (cost) parts.push(cost.costRubFormatted);
    }
  }

  statusBar.textContent = parts.join('  ·  ');
}

// =====================================================
// Уведомления
// =====================================================
function showNotification(text, color, duration = 5000) {
  const div = document.createElement('div');
  div.style.cssText = `
    position: fixed; bottom: 10px; left: 50%; transform: translateX(-50%);
    background: ${color}; color: white; padding: 12px 20px;
    z-index: 2147483647; border-radius: 8px; font-size: 14px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.2); max-width: 500px;
    font-family: -apple-system, sans-serif;
  `;
  div.textContent = text;
  document.body.appendChild(div);
  setTimeout(() => div.remove(), duration);
}

// =====================================================
// Обработка сообщений
// =====================================================
chrome.runtime.onMessage.addListener(function(request, sender, sendResponse) {

  // Ping для ensureContentScript
  if (request.ping) return;

  // Прелоадер — новый запрос, закрываем старую панель
  if (request.loading) {
    closePanel();
    accumulatedText = '';
    if (request.modelInfo) window._translatorModelInfo = request.modelInfo;

    const theme = getThemeStyles();
    let preloader = document.getElementById('preloader');
    if (!preloader) {
      preloader = document.createElement('div');
      preloader.id = 'preloader';
      preloader.style.cssText = `
        position: fixed; bottom: 20px; right: 20px;
        background: ${theme.bg}; color: ${theme.color};
        border: 1px solid ${theme.border}; border-radius: 8px;
        padding: 12px 20px; z-index: 2147483647; font-size: 14px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.1);
        font-family: -apple-system, sans-serif;
      `;
      document.body.appendChild(preloader);
    }
    preloader.textContent = request.isSummary ?
      (chrome.i18n.getMessage("summarizing") || 'Summarizing...') :
      (chrome.i18n.getMessage("translating") || 'Translating...');
  }

  // Переведённый текст — во время стриминга просто накапливаем,
  // НЕ парсим markdown (делаем это один раз в endText)
  else if (request.translatedText) {
    let preloader = document.getElementById('preloader');
    if (preloader) preloader.remove();

    let panel = document.getElementById('translationPanel');
    if (!panel) panel = createTranslationPanel();

    accumulatedText += request.translatedText;

    // Простое отображение текста без парсинга markdown
    const contentDiv = panel.querySelector('#translationContent');
    if (contentDiv) contentDiv.textContent = accumulatedText;
  }

  // Прелоадер TTS
  else if (request.speakLoading) {
    const theme = getThemeStyles();
    let sp = document.getElementById('speakPreloader');
    if (!sp) {
      sp = document.createElement('div');
      sp.id = 'speakPreloader';
      sp.style.cssText = `
        position: fixed; bottom: 80px; right: 20px;
        background: ${theme.bg}; color: ${theme.color};
        border: 1px solid ${theme.border}; border-radius: 8px;
        padding: 10px 16px; z-index: 2147483647; font-size: 14px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.1);
      `;
      document.body.appendChild(sp);
    }
    sp.textContent = chrome.i18n.getMessage("preparingSpeech") || 'Preparing speech...';
  }

  // Аудио — принимаем data URL напрямую (не сырые байты)
  else if (request.audioDataUrl) {
    let sp = document.getElementById('speakPreloader');
    if (sp) sp.remove();

    if (audioElement) { audioElement.pause(); audioElement = null; }

    audioElement = new Audio(request.audioDataUrl);
    audioElement.playbackRate = currentPlaybackRate;
    audioElement.onerror = (e) => console.error('Audio error:', e);

    if (!window.location.hostname.includes('github.com')) {
      audioElement.play().catch(() => {});
    }

    const panel = document.getElementById('translationPanel');
    if (panel) setupAudioControls(panel);
  }

  // Ошибки
  else if (request.error) {
    showNotification(chrome.i18n.getMessage("error", [request.error]) || ('Error: ' + request.error), '#f44336');
    const preloader = document.getElementById('preloader');
    if (preloader) preloader.remove();
    const sp = document.getElementById('speakPreloader');
    if (sp) sp.remove();
  }

  // Summary текст — аналогично translatedText
  else if (request.summaryText) {
    let preloader = document.getElementById('preloader');
    if (preloader) preloader.remove();

    let panel = document.getElementById('translationPanel');
    if (!panel) panel = createTranslationPanel();

    accumulatedText += request.summaryText;
    const contentDiv = panel.querySelector('#translationContent');
    if (contentDiv) contentDiv.textContent = accumulatedText;
  }

  // Завершение стрима — ОДИН РАЗ рендерим markdown
  if (request.endText === true || request.endSummary === true) {
    const contentDiv = document.querySelector('#translationContent');
    if (contentDiv && accumulatedText) {
      // Убираем white-space: pre-wrap, ставим обычный стиль для HTML
      contentDiv.style.whiteSpace = 'normal';
      contentDiv.innerHTML = formatText(accumulatedText);
    }
    accumulatedText = '';
    updateStatusBar(request.usage);
  }

  if (request.speakDone) {
    const sp = document.getElementById('speakPreloader');
    if (sp) sp.remove();
  }
});

// =====================================================
// Аудио-контролы
// =====================================================
function setupAudioControls(panel) {
  let controls = document.getElementById('audioControls');
  if (!controls) {
    controls = document.createElement('div');
    controls.id = 'audioControls';
    controls.style.cssText = `
      padding: 10px 14px; display: flex; justify-content: center;
      gap: 8px; border-top: 1px solid ${getThemeStyles().border};
      flex-shrink: 0;
    `;
    panel.appendChild(controls);
  }
  controls.innerHTML = '';

  const btnStyle = (bg) => `padding: 6px 14px; background: ${bg}; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 13px;`;

  const playBtn = document.createElement('button');
  playBtn.textContent = chrome.i18n.getMessage("play") || 'Play';
  playBtn.style.cssText = btnStyle('#4CAF50');
  playBtn.onclick = () => {
    if (!audioElement) return;
    if (window.location.hostname.includes('github.com')) {
      chrome.runtime.sendMessage({ action: "downloadAudio" });
      return;
    }
    audioElement.play().catch(() => {
      showNotification('Autoplay blocked. Click Play again or enable autoplay.', '#ff9800', 5000);
    });
  };
  controls.appendChild(playBtn);

  const pauseBtn = document.createElement('button');
  pauseBtn.textContent = chrome.i18n.getMessage("pause") || 'Pause';
  pauseBtn.style.cssText = btnStyle('#f44336');
  pauseBtn.onclick = () => { if (audioElement) audioElement.pause(); };
  controls.appendChild(pauseBtn);

  [1.0, 1.5, 2.0].forEach(speed => {
    const btn = document.createElement('button');
    btn.textContent = 'x' + speed;
    btn.style.cssText = btnStyle(currentPlaybackRate === speed ? '#2196F3' : '#808080');
    btn.onclick = () => {
      currentPlaybackRate = speed;
      if (audioElement) audioElement.playbackRate = speed;
      controls.querySelectorAll('button').forEach((b, i) => {
        if (i >= 2) {
          b.style.backgroundColor = currentPlaybackRate === [1.0, 1.5, 2.0][i - 2] ? '#2196F3' : '#808080';
        }
      });
      chrome.storage.local.set({ playbackRate: currentPlaybackRate });
    };
    controls.appendChild(btn);
  });
}
