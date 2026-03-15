const {
  PROVIDERS_CONFIG,
  parseOpenAISSE,
  parseAnthropicSSE,
  CACHE_MAX,
  getCacheKey,
  getCached,
  setCache,
  clearCache,
  getCacheSize,
  calculateCost,
  USD_RUB,
  buildTranslationPrompt,
  buildSummaryPrompt,
  fetchWithRetry,
  getApiKeyForProvider,
  formatText,
  formatSummaryText
} = require('../lib.js');

// =====================================================
// PROVIDERS configuration
// =====================================================
describe('PROVIDERS_CONFIG', () => {
  test('should have openai and anthropic providers', () => {
    expect(PROVIDERS_CONFIG.openai).toBeDefined();
    expect(PROVIDERS_CONFIG.anthropic).toBeDefined();
  });

  test('openai should have correct models', () => {
    const ids = PROVIDERS_CONFIG.openai.models.map(m => m.id);
    expect(ids).toContain('gpt-5.4');
    expect(ids).toContain('gpt-5-mini');
    expect(ids).toContain('gpt-5-nano');
  });

  test('anthropic should have correct models', () => {
    const ids = PROVIDERS_CONFIG.anthropic.models.map(m => m.id);
    expect(ids).toContain('claude-opus-4-6');
    expect(ids).toContain('claude-sonnet-4-6');
    expect(ids).toContain('claude-haiku-4-5');
  });

  test('openai should have TTS models', () => {
    const ids = PROVIDERS_CONFIG.openai.ttsModels.map(m => m.id);
    expect(ids).toContain('tts-1-hd');
    expect(ids).toContain('tts-1');
  });

  test('openai should have 6 voices', () => {
    expect(PROVIDERS_CONFIG.openai.voices).toContain('nova');
    expect(PROVIDERS_CONFIG.openai.voices).toContain('alloy');
    expect(PROVIDERS_CONFIG.openai.voices.length).toBe(6);
  });

  test('anthropic should have no TTS models', () => {
    expect(PROVIDERS_CONFIG.anthropic.ttsModels.length).toBe(0);
  });

  test('openai auth header should return Bearer token', () => {
    const h = PROVIDERS_CONFIG.openai.buildAuthHeader('test-key');
    expect(h.Authorization).toBe('Bearer test-key');
  });

  test('anthropic auth header should return x-api-key and version', () => {
    const h = PROVIDERS_CONFIG.anthropic.buildAuthHeader('test-key');
    expect(h['x-api-key']).toBe('test-key');
    expect(h['anthropic-version']).toBe('2023-06-01');
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  test('each model should have id, name, description', () => {
    for (const [, provider] of Object.entries(PROVIDERS_CONFIG)) {
      for (const model of provider.models) {
        expect(model.id).toBeTruthy();
        expect(model.name).toBeTruthy();
        expect(model.description).toBeTruthy();
      }
    }
  });
});

// =====================================================
// SSE Parsers
// =====================================================
describe('parseOpenAISSE', () => {
  test('should parse content from SSE chunk', () => {
    const json = JSON.stringify({ choices: [{ delta: { content: 'Hello' } }] });
    expect(parseOpenAISSE(json)).toEqual({ content: 'Hello', done: false });
  });

  test('should handle chunk without content', () => {
    const json = JSON.stringify({ choices: [{ delta: {} }] });
    expect(parseOpenAISSE(json)).toEqual({ content: '', done: false });
  });

  test('should handle missing choices', () => {
    expect(parseOpenAISSE(JSON.stringify({}))).toEqual({ content: '', done: false });
  });

  test('should handle invalid JSON', () => {
    expect(parseOpenAISSE('not json')).toEqual({ content: '', done: false });
  });

  test('should handle empty string', () => {
    expect(parseOpenAISSE('')).toEqual({ content: '', done: false });
  });
});

describe('parseAnthropicSSE', () => {
  test('should parse content_block_delta', () => {
    const json = JSON.stringify({ delta: { text: 'Привет' } });
    expect(parseAnthropicSSE('content_block_delta', json)).toEqual({ content: 'Привет', done: false });
  });

  test('should detect message_stop', () => {
    expect(parseAnthropicSSE('message_stop', '{}')).toEqual({ content: '', done: true });
  });

  test('should handle message_start', () => {
    expect(parseAnthropicSSE('message_start', '{}')).toEqual({ content: '', done: false });
  });

  test('should handle invalid JSON', () => {
    expect(parseAnthropicSSE('content_block_delta', 'bad')).toEqual({ content: '', done: false });
  });

  test('should handle content_block_start', () => {
    expect(parseAnthropicSSE('content_block_start', '{}')).toEqual({ content: '', done: false });
  });
});

// =====================================================
// Cache
// =====================================================
describe('Translation cache', () => {
  beforeEach(() => clearCache());

  test('getCacheKey returns consistent keys', () => {
    const k1 = getCacheKey('hello', 'Russian', 'gpt-5.4');
    const k2 = getCacheKey('hello', 'Russian', 'gpt-5.4');
    expect(k1).toBe(k2);
  });

  test('getCacheKey returns different keys for different inputs', () => {
    const k1 = getCacheKey('hello', 'Russian', 'gpt-5.4');
    const k2 = getCacheKey('hello', 'English', 'gpt-5.4');
    const k3 = getCacheKey('hello', 'Russian', 'claude-opus-4-6');
    const k4 = getCacheKey('world', 'Russian', 'gpt-5.4');
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toBe(k4);
  });

  test('setCache and getCached work together', () => {
    setCache('test', 'Russian', 'gpt-5.4', 'Тест');
    expect(getCached('test', 'Russian', 'gpt-5.4')).toBe('Тест');
  });

  test('getCached returns null for missing', () => {
    expect(getCached('missing', 'Russian', 'gpt-5.4')).toBeNull();
  });

  test('cache evicts oldest when over limit', () => {
    for (let i = 0; i < CACHE_MAX + 10; i++) {
      setCache(`text_${i}`, 'Russian', 'gpt-5.4', `result_${i}`);
    }
    expect(getCacheSize()).toBeLessThanOrEqual(CACHE_MAX);
  });

  test('clearCache empties the cache', () => {
    setCache('a', 'Russian', 'gpt-5.4', 'b');
    expect(getCacheSize()).toBe(1);
    clearCache();
    expect(getCacheSize()).toBe(0);
  });

  test('cache key starts with c_', () => {
    const key = getCacheKey('test', 'en', 'gpt-5.4');
    expect(key.startsWith('c_')).toBe(true);
  });
});

// =====================================================
// Prompt builders
// =====================================================
describe('buildTranslationPrompt', () => {
  test('should include target language', () => {
    const p = buildTranslationPrompt('Russian');
    expect(p).toContain('Russian');
    expect(p).toContain('professional translator');
  });

  test('should include preservation rules', () => {
    const p = buildTranslationPrompt('German');
    expect(p).toContain('Preserve the original paragraph structure');
    expect(p).toContain('technical terms');
    expect(p).toContain('proper nouns');
    expect(p).toContain('URLs');
    expect(p).toContain('Markdown');
  });

  test('should instruct to return unchanged if same language', () => {
    const p = buildTranslationPrompt('French');
    expect(p).toContain('already in French');
    expect(p).toContain('return it unchanged');
  });

  test('should mention no explanations', () => {
    const p = buildTranslationPrompt('Japanese');
    expect(p).toContain('Do not add explanations');
    expect(p).toContain('output only the translation');
  });

  test('should require paragraph preservation', () => {
    const p = buildTranslationPrompt('Russian');
    expect(p).toContain('paragraph');
    expect(p).toContain('do NOT merge');
  });
});

describe('buildSummaryPrompt', () => {
  test('should include all parameters', () => {
    const p = buildSummaryPrompt('Russian', 'Краткий пересказ:', 'Основные мысли:');
    expect(p).toContain('Russian');
    expect(p).toContain('Краткий пересказ:');
    expect(p).toContain('Основные мысли:');
  });

  test('should include bullet point instruction', () => {
    const p = buildSummaryPrompt('English', 'Summary:', 'Key points:');
    expect(p).toContain('bullet points');
    expect(p).toContain('•');
  });

  test('should include 2-3 sentences instruction', () => {
    const p = buildSummaryPrompt('English', 'S:', 'K:');
    expect(p).toContain('2-3 sentences');
  });
});

// =====================================================
// fetchWithRetry
// =====================================================
describe('fetchWithRetry', () => {
  test('should return response on success', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const result = await fetchWithRetry(mockFetch, 'https://test.com', {});
    expect(result.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('should retry on 429', async () => {
    const mockFetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({ ok: true, status: 200 });

    const result = await fetchWithRetry(mockFetch, 'https://test.com', {}, 3);
    expect(result.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  test('should retry on network error', async () => {
    const mockFetch = jest.fn()
      .mockRejectedValueOnce(new Error('Network fail'))
      .mockResolvedValueOnce({ ok: true, status: 200 });

    const result = await fetchWithRetry(mockFetch, 'https://test.com', {}, 3);
    expect(result.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  test('should throw after max retries on errors', async () => {
    const mockFetch = jest.fn().mockRejectedValue(new Error('Persistent'));
    await expect(fetchWithRetry(mockFetch, 'https://test.com', {}, 2))
      .rejects.toThrow('Persistent');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  test('should pass non-429 errors through', async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: false, status: 500 });
    const result = await fetchWithRetry(mockFetch, 'https://test.com', {}, 3);
    expect(result.status).toBe(500);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

// =====================================================
// getApiKeyForProvider
// =====================================================
describe('getApiKeyForProvider', () => {
  test('should return openai key for openai provider', () => {
    expect(getApiKeyForProvider({
      provider: 'openai', openaiKey: 'sk-test', anthropicKey: 'sk-ant'
    })).toBe('sk-test');
  });

  test('should return anthropic key for anthropic provider', () => {
    expect(getApiKeyForProvider({
      provider: 'anthropic', openaiKey: 'sk-test', anthropicKey: 'sk-ant'
    })).toBe('sk-ant');
  });

  test('should return undefined for unknown provider', () => {
    expect(getApiKeyForProvider({ provider: 'unknown' })).toBeUndefined();
  });
});

// =====================================================
// Markdown text formatting
// =====================================================
describe('formatText (Markdown)', () => {
  test('should escape HTML tags (XSS prevention)', () => {
    const result = formatText('<script>alert("xss")</script>');
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
  });

  test('should format paragraphs', () => {
    const result = formatText('First para\n\nSecond para');
    expect(result).toContain('<p');
    expect(result).toContain('First para');
    expect(result).toContain('Second para');
  });

  test('should format markdown headings ## ', () => {
    const result = formatText('## Installation');
    expect(result).toContain('<h2');
    expect(result).toContain('Installation');
  });

  test('should format h1, h3, h4 headings', () => {
    expect(formatText('# Title')).toContain('<h1');
    expect(formatText('### Sub')).toContain('<h3');
    expect(formatText('#### Deep')).toContain('<h4');
  });

  test('should format fenced code blocks', () => {
    const result = formatText('```\nconst x = 1;\nconsole.log(x);\n```');
    expect(result).toContain('<pre');
    expect(result).toContain('<code>');
    expect(result).toContain('const x = 1;');
  });

  test('should escape HTML inside code blocks', () => {
    const result = formatText('```\n<div>test</div>\n```');
    expect(result).toContain('&lt;div&gt;');
    expect(result).not.toContain('<div>test</div>');
  });

  test('should format inline code', () => {
    const result = formatText('Use `npm install` to install');
    expect(result).toContain('<code');
    expect(result).toContain('npm install');
  });

  test('should format bold text', () => {
    const result = formatText('This is **bold** text');
    expect(result).toContain('<strong>bold</strong>');
  });

  test('should format italic text', () => {
    const result = formatText('This is *italic* text');
    expect(result).toContain('<em>italic</em>');
  });

  test('should format unordered lists', () => {
    const result = formatText('- Item one\n- Item two\n- Item three');
    expect(result).toContain('<ul');
    expect(result).toContain('<li');
    expect(result).toContain('Item one');
    expect(result).toContain('Item three');
  });

  test('should format bullet lists with •', () => {
    const result = formatText('• First\n• Second');
    expect(result).toContain('<ul');
    expect(result).toContain('First');
    expect(result).toContain('Second');
  });

  test('should format ordered lists', () => {
    const result = formatText('1. First\n2. Second\n3. Third');
    expect(result).toContain('<ol');
    expect(result).toContain('<li');
    expect(result).toContain('First');
  });

  test('should format horizontal rules', () => {
    expect(formatText('---')).toContain('<hr');
    expect(formatText('***')).toContain('<hr');
  });

  test('should handle empty text', () => {
    expect(formatText('')).toBe('');
  });

  test('should handle single line', () => {
    const result = formatText('Hello World');
    expect(result).toContain('Hello World');
  });

  test('should handle special characters', () => {
    const result = formatText('Price: $100 & more < $200');
    expect(result).toContain('&lt;');
    expect(result).toContain('&amp;');
    expect(result).toContain('$100');
  });

  test('should handle complex markdown document', () => {
    const md = '## Title\n\nSome text here.\n\n```\ncode block\n```\n\n- item 1\n- item 2\n\nAnother paragraph.';
    const result = formatText(md);
    expect(result).toContain('<h2');
    expect(result).toContain('<pre');
    expect(result).toContain('<ul');
    expect(result).toContain('Another paragraph');
  });
});

describe('formatSummaryText (Markdown)', () => {
  test('should format summary with markdown headings', () => {
    const result = formatSummaryText('## Summary\n\nText here.\n\n## Key points\n\n- Point 1\n- Point 2', 'Summary:', 'Key points:');
    expect(result).toContain('<h2');
    expect(result).toContain('<ul');
    expect(result).toContain('Point 1');
  });

  test('should escape HTML in summary', () => {
    const result = formatSummaryText('<img src=x>', 'S:', 'K:');
    expect(result).toContain('&lt;img');
    expect(result).not.toContain('<img src');
  });

  test('should format bullet points', () => {
    const result = formatSummaryText('• Point one\n• Point two', 'S:', 'K:');
    expect(result).toContain('Point one');
    expect(result).toContain('Point two');
    expect(result).toContain('<ul');
  });
});

// =====================================================
// Cost calculation
// =====================================================
describe('calculateCost', () => {
  test('should calculate cost for claude-opus-4-6', () => {
    const cost = calculateCost('claude-opus-4-6', 367, 385);
    expect(cost).not.toBeNull();
    // 367/1M * 15 + 385/1M * 75 = 0.005505 + 0.028875 = 0.03438 USD
    expect(cost.costUsd).toBeCloseTo(0.03438, 4);
    expect(cost.costRub).toBeCloseTo(0.03438 * USD_RUB, 2);
    expect(cost.costRubFormatted).toContain('₽');
  });

  test('should calculate cost for gpt-5-mini', () => {
    const cost = calculateCost('gpt-5-mini', 1000, 500);
    expect(cost).not.toBeNull();
    // 1000/1M * 0.125 + 500/1M * 1.00 = 0.000125 + 0.0005 = 0.000625 USD
    expect(cost.costUsd).toBeCloseTo(0.000625, 5);
    expect(cost.costRubFormatted).toContain('₽');
  });

  test('should calculate cost for claude-haiku-4-5', () => {
    const cost = calculateCost('claude-haiku-4-5', 500, 200);
    expect(cost).not.toBeNull();
    expect(cost.costUsd).toBeGreaterThan(0);
  });

  test('should return null for unknown model', () => {
    expect(calculateCost('unknown-model', 100, 100)).toBeNull();
  });

  test('should show <0.01 for very cheap requests', () => {
    const cost = calculateCost('gpt-5-nano', 10, 10);
    expect(cost.costRubFormatted).toBe('<0.01 ₽');
  });

  test('all models should have price fields', () => {
    for (const provider of Object.values(PROVIDERS_CONFIG)) {
      for (const model of provider.models) {
        expect(model.priceIn).toBeDefined();
        expect(model.priceOut).toBeDefined();
        expect(model.priceIn).toBeGreaterThan(0);
        expect(model.priceOut).toBeGreaterThan(0);
      }
    }
  });
});
