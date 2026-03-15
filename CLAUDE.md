# CLAUDE.md

Instructions for AI assistants working on this project.

## Project overview

Chrome extension (Manifest V3) that translates selected text on any webpage using OpenAI or Anthropic LLMs, with optional text-to-speech via OpenAI TTS API.

## Tech stack

- **Runtime**: Chrome Extension (Manifest V3 service worker + content scripts)
- **Language**: Vanilla JavaScript (no build step, no bundler)
- **Tests**: Jest (`npm test`)
- **No TypeScript, no React, no framework** — keep it simple

## File roles

- `lib.js` — **pure functions only**, no Chrome API usage. Tested via Jest. Shared by both background.js and content.js.
- `background.js` — service worker. All API calls happen here. Never touches DOM.
- `content.js` — content script. All DOM/UI happens here. Never makes API calls directly.
- `options.js` / `options.html` — settings page. Standalone.

## Important conventions

- `lib.js` uses `if (typeof module !== 'undefined' && module.exports)` guard for Node.js/Jest compatibility
- `background.js` loads `lib.js` via `importScripts('lib.js')`
- `content.js` gets `lib.js` via manifest `content_scripts` array: `["lib.js", "content.js"]`
- All `chrome.tabs.sendMessage` calls must go through `safeSendMessage()` (catches promise rejections from closed tabs)
- Before sending messages to a tab, call `ensureContentScript(tabId)` to inject scripts if needed

## Performance rules

- **Never** run `markdownToHtml()` or `innerHTML=` on every streaming chunk. Accumulate text, show via `textContent` during stream, render markdown **once** at `endText`/`endSummary`.
- **Never** send raw byte arrays through `chrome.tabs.sendMessage`. Convert audio to base64 data URL in the service worker.
- **Always** clean up `document.addEventListener` listeners (mousemove, mouseup from drag) when panel is closed.

## Testing

```bash
npm test          # runs Jest
```

All testable logic lives in `lib.js`. Tests are in `tests/lib.test.js`. Chrome API-dependent code (background.js, content.js) is not unit-tested — test manually by loading the extension.

## Adding a new model

1. Add to `PROVIDERS_CONFIG` in `lib.js` (with `priceIn`/`priceOut` per 1M tokens)
2. Add to `ALL_MODELS` array in `options.js`
3. Update tests in `tests/lib.test.js` if model IDs changed

## Adding a new provider

1. Add provider config to `PROVIDERS_CONFIG` in `lib.js` (apiBase, models, buildAuthHeader)
2. Add SSE parser function in `lib.js`
3. Add streaming function in `background.js` (see `makeAnthropicStreamRequest` as template)
4. Add to `ALL_MODELS` in `options.js`
5. Add API key input in `options.html`

## i18n

Locales are in `_locales/{lang}/messages.json`. When adding new UI strings, add keys to at least `en` and `ru`.

## Common pitfalls

- `safeSendMessage` must call `chrome.tabs.sendMessage(...).catch(() => {})` — NOT wrap in try/catch (promise-based API)
- Don't use `replace_all` on `chrome.tabs.sendMessage` patterns — it will replace the call inside `safeSendMessage` itself, causing infinite recursion
- OpenAI requires `stream_options: { include_usage: true }` to get token usage in streaming mode
- Anthropic sends usage in `message_start` (input tokens) and `message_delta` (output tokens) events
- USD/RUB rate is hardcoded as `USD_RUB` constant in `lib.js`
