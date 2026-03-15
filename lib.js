/**
 * Pure/testable functions shared between background.js and tests.
 * This file has no Chrome API dependencies.
 */

// =====================================================
// Provider & model configuration
// =====================================================
const PROVIDERS_CONFIG = {
  openai: {
    name: 'OpenAI',
    apiBase: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-5.4', name: 'GPT-5.4', description: 'Most capable', priceIn: 2.50, priceOut: 15.00 },
      { id: 'gpt-5-mini', name: 'GPT-5 Mini', description: 'Fast & affordable', priceIn: 0.125, priceOut: 1.00 },
      { id: 'gpt-5-nano', name: 'GPT-5 Nano', description: 'Cheapest & fastest', priceIn: 0.05, priceOut: 0.40 }
    ],
    ttsModels: [
      { id: 'tts-1-hd', name: 'TTS-1 HD', description: 'High quality' },
      { id: 'tts-1', name: 'TTS-1', description: 'Standard' }
    ],
    voices: ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'],
    buildAuthHeader: function(key) {
      return { 'Authorization': 'Bearer ' + key };
    }
  },
  anthropic: {
    name: 'Anthropic',
    apiBase: 'https://api.anthropic.com/v1',
    models: [
      { id: 'claude-opus-4-6', name: 'Claude Opus 4.6', description: 'Most intelligent', priceIn: 15.00, priceOut: 75.00 },
      { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', description: 'Fast & smart', priceIn: 3.00, priceOut: 15.00 },
      { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', description: 'Fastest & cheapest', priceIn: 0.80, priceOut: 4.00 }
    ],
    ttsModels: [],
    voices: [],
    buildAuthHeader: function(key) {
      return {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      };
    }
  }
};

// =====================================================
// SSE parsers
// =====================================================
function parseOpenAISSE(json) {
  try {
    const message = JSON.parse(json);
    if (message.choices && message.choices[0] && message.choices[0].delta && message.choices[0].delta.content) {
      return { content: message.choices[0].delta.content, done: false };
    }
    return { content: '', done: false };
  } catch (err) {
    return { content: '', done: false };
  }
}

function parseAnthropicSSE(eventType, json) {
  try {
    const data = JSON.parse(json);
    if (eventType === 'content_block_delta' && data.delta && data.delta.text) {
      return { content: data.delta.text, done: false };
    }
    if (eventType === 'message_stop') {
      return { content: '', done: true };
    }
    return { content: '', done: false };
  } catch (err) {
    return { content: '', done: false };
  }
}

// =====================================================
// Translation cache (LRU)
// =====================================================
const CACHE_MAX = 100;
const _cache = {};

function getCacheKey(text, lang, model) {
  let hash = 0;
  const str = `${model}:${lang}:${text}`;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return 'c_' + hash;
}

function getCached(text, lang, model) {
  const key = getCacheKey(text, lang, model);
  const entry = _cache[key];
  if (entry) {
    entry.lastUsed = Date.now();
    return entry.value;
  }
  return null;
}

function setCache(text, lang, model, value) {
  const key = getCacheKey(text, lang, model);
  _cache[key] = { value, lastUsed: Date.now() };
  const keys = Object.keys(_cache);
  if (keys.length > CACHE_MAX) {
    let oldestKey = keys[0], oldestTime = _cache[keys[0]].lastUsed;
    for (const k of keys) {
      if (_cache[k].lastUsed < oldestTime) {
        oldestKey = k;
        oldestTime = _cache[k].lastUsed;
      }
    }
    delete _cache[oldestKey];
  }
}

function clearCache() {
  Object.keys(_cache).forEach(k => delete _cache[k]);
}

function getCacheSize() {
  return Object.keys(_cache).length;
}

// =====================================================
// Prompt builders
// =====================================================
function buildTranslationPrompt(targetLanguage) {
  return `You are a professional translator. Translate the following text to ${targetLanguage}.
Rules:
- Preserve the original paragraph structure: each paragraph must remain a separate paragraph separated by a blank line
- Keep all line breaks between paragraphs — do NOT merge paragraphs into a single block of text
- Preserve the original tone and style
- Keep technical terms, proper nouns, brand names, URLs, and code snippets unchanged
- Use Markdown formatting: headings (#, ##), bold (**), italic (*), code blocks (\`\`\`), inline code (\`), bullet lists (-)
- Do not add explanations or notes — output only the translation
- If the text is already in ${targetLanguage}, return it unchanged`;
}

function buildSummaryPrompt(targetLanguage, summaryTitle, keyPointsTitle) {
  return `Create a concise summary of the following text in ${targetLanguage}.
Structure the summary as follows:
1. Start with "${summaryTitle}"
2. Write 2-3 sentences summarizing the main content
3. Then add "${keyPointsTitle}"
4. List 3-5 key points as bullet points using "•"`;
}

// =====================================================
// Retry logic
// =====================================================
async function fetchWithRetry(fetchFn, url, options, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const response = await fetchFn(url, options);
      if (response.status === 429) {
        const waitMs = Math.pow(2, i) * 1000;
        await new Promise(r => setTimeout(r, waitMs));
        continue;
      }
      return response;
    } catch (e) {
      if (i === maxRetries - 1) throw e;
      const waitMs = Math.pow(2, i) * 1000;
      await new Promise(r => setTimeout(r, waitMs));
    }
  }
}

// =====================================================
// Settings helpers
// =====================================================
function getApiKeyForProvider(settings) {
  if (settings.provider === 'anthropic') return settings.anthropicKey;
  return settings.openaiKey;
}

// Курс USD → RUB (примерный)
const USD_RUB = 80;

/**
 * Рассчитывает стоимость запроса в рублях.
 * @param {string} modelId — id модели (например 'claude-opus-4-6')
 * @param {number} inputTokens
 * @param {number} outputTokens
 * @returns {{ costUsd: number, costRub: number, costRubFormatted: string } | null}
 */
function calculateCost(modelId, inputTokens, outputTokens) {
  let modelConfig = null;
  for (const provider of Object.values(PROVIDERS_CONFIG)) {
    modelConfig = provider.models.find(m => m.id === modelId);
    if (modelConfig) break;
  }
  if (!modelConfig || !modelConfig.priceIn) return null;

  const costUsd = (inputTokens / 1_000_000) * modelConfig.priceIn +
                  (outputTokens / 1_000_000) * modelConfig.priceOut;
  const costRub = costUsd * USD_RUB;

  // Форматируем: если меньше 1 копейки — показываем в копейках
  let costRubFormatted;
  if (costRub < 0.01) {
    costRubFormatted = '<0.01 ₽';
  } else if (costRub < 1) {
    costRubFormatted = costRub.toFixed(2) + ' ₽';
  } else {
    costRubFormatted = costRub.toFixed(2) + ' ₽';
  }

  return { costUsd, costRub, costRubFormatted };
}

// =====================================================
// Text formatting — lightweight Markdown to HTML
// =====================================================
function formatText(text) {
  return markdownToHtml(text);
}

function formatSummaryText(text, summaryTitle, keyPointsTitle) {
  return markdownToHtml(text);
}

/**
 * Lightweight Markdown → HTML renderer.
 * Supports: headings, code blocks, inline code, bold, italic,
 * bullet/numbered lists, horizontal rules, paragraphs.
 */
function markdownToHtml(md) {
  const lines = md.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block: ``` ... ```
    if (line.trimStart().startsWith('```')) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(escHtml(lines[i]));
        i++;
      }
      i++; // skip closing ```
      out.push(
        '<pre style="background:#1e1e2e;color:#cdd6f4;padding:12px 14px;border-radius:6px;overflow-x:auto;font-size:13px;line-height:1.45;margin:10px 0;font-family:\'SF Mono\',Menlo,Consolas,monospace;">' +
        '<code>' + codeLines.join('\n') + '</code></pre>'
      );
      continue;
    }

    // Blank line — skip (paragraph breaks handled by grouping)
    if (line.trim() === '') { i++; continue; }

    // Headings: # ## ### #### etc.
    const headingMatch = line.match(/^(#{1,6})\s+(.+)/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const sizes = { 1: '22px', 2: '18px', 3: '16px', 4: '15px', 5: '14px', 6: '13px' };
      const margins = { 1: '20px 0 12px', 2: '18px 0 10px', 3: '15px 0 8px', 4: '12px 0 6px', 5: '10px 0 5px', 6: '8px 0 4px' };
      out.push(
        `<h${level} style="font-size:${sizes[level]};font-weight:600;margin:${margins[level]};line-height:1.3;">` +
        inlineFormat(headingMatch[2]) + `</h${level}>`
      );
      i++;
      continue;
    }

    // Horizontal rule: ---, ***, ___
    if (/^[-*_]{3,}\s*$/.test(line.trim())) {
      out.push('<hr style="border:none;border-top:1px solid #ddd;margin:16px 0;">');
      i++;
      continue;
    }

    // Unordered list: - item, * item, • item
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(inlineFormat(lines[i].replace(/^\s*[-*•]\s+/, '')));
        i++;
      }
      out.push(
        '<ul style="margin:8px 0;padding-left:24px;">' +
        items.map(item => `<li style="margin:4px 0;line-height:1.5;">${item}</li>`).join('') +
        '</ul>'
      );
      continue;
    }

    // Ordered list: 1. item, 2. item
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(inlineFormat(lines[i].replace(/^\s*\d+\.\s+/, '')));
        i++;
      }
      out.push(
        '<ol style="margin:8px 0;padding-left:24px;">' +
        items.map(item => `<li style="margin:4px 0;line-height:1.5;">${item}</li>`).join('') +
        '</ol>'
      );
      continue;
    }

    // Regular paragraph — collect consecutive non-empty, non-special lines
    const paraLines = [];
    while (i < lines.length && lines[i].trim() !== '' &&
           !lines[i].trimStart().startsWith('```') &&
           !lines[i].match(/^#{1,6}\s+/) &&
           !/^\s*[-*•]\s+/.test(lines[i]) &&
           !/^\s*\d+\.\s+/.test(lines[i]) &&
           !/^[-*_]{3,}\s*$/.test(lines[i].trim())) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      out.push(`<p style="margin:10px 0;line-height:1.5;">${inlineFormat(paraLines.join(' '))}</p>`);
    }
  }

  return out.join('');
}

/** Escape HTML entities */
function escHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Format inline markdown: bold, italic, inline code, links */
function inlineFormat(text) {
  text = escHtml(text);
  // Inline code: `code`
  text = text.replace(/`([^`]+)`/g,
    '<code style="background:rgba(128,128,128,0.15);padding:2px 6px;border-radius:3px;font-size:0.9em;font-family:\'SF Mono\',Menlo,Consolas,monospace;">$1</code>');
  // Bold: **text** or __text__
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__(.+?)__/g, '<strong>$1</strong>');
  // Italic: *text* or _text_
  text = text.replace(/\*(.+?)\*/g, '<em>$1</em>');
  text = text.replace(/_(.+?)_/g, '<em>$1</em>');
  return text;
}

// =====================================================
// Exports (for Node.js/Jest)
// =====================================================
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PROVIDERS_CONFIG,
    parseOpenAISSE,
    parseAnthropicSSE,
    CACHE_MAX,
    getCacheKey,
    getCached,
    setCache,
    clearCache,
    getCacheSize,
    buildTranslationPrompt,
    buildSummaryPrompt,
    fetchWithRetry,
    getApiKeyForProvider,
    formatText,
    formatSummaryText,
    calculateCost,
    USD_RUB
  };
}
