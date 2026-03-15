# Translate & Speak — Chrome Extension

Browser extension for translating selected text using AI models (OpenAI GPT-5, Anthropic Claude) with text-to-speech support.

## Features

- **Multi-model translation** — GPT-5.4, GPT-5 Mini, GPT-5 Nano, Claude Opus 4.6, Claude Sonnet 4.6, Claude Haiku 4.5
- **Text-to-speech** — OpenAI TTS with 6 voice options and speed control
- **Summarization** — concise summaries with key points extraction
- **Streaming** — real-time translation display as tokens arrive
- **Markdown rendering** — headings, code blocks, lists, bold/italic in translation output
- **Draggable & resizable panel** — translation panel can be moved and resized
- **Dark mode** — automatic theme detection
- **Translation cache** — LRU cache (100 entries) to avoid repeated API calls
- **Cost tracking** — shows model name, token count, and estimated cost in RUB per request
- **9 languages** — Russian, English, Spanish, German, French, Italian, Japanese, Chinese, Korean
- **Retry logic** — exponential backoff on rate limits (429) and network errors

## Installation

### From source

1. Clone this repository
2. Open `chrome://extensions/` in Chrome/Chromium
3. Enable "Developer mode" (toggle in top right)
4. Click "Load unpacked" and select the project folder
5. Click the extension icon and configure your API keys in Settings

### API Keys

You need at least one API key:
- **OpenAI** — get at [platform.openai.com/api-keys](https://platform.openai.com/api-keys). Required for TTS even when using Anthropic models.
- **Anthropic** — get at [console.anthropic.com](https://console.anthropic.com/settings/keys)

## Usage

### Keyboard shortcuts (macOS)

| Shortcut | Action |
|----------|--------|
| `Ctrl+S` | Translate selected text |
| `Cmd+Shift+S` | Translate and speak |
| `Ctrl+Cmd+S` | Summarize selected text |

### Context menu

Right-click on selected text to access translation, speak, and summarize options.

## Project Structure

```
├── manifest.json        # Chrome extension manifest (v3)
├── background.js        # Service worker — API calls, streaming, TTS
├── content.js           # Content script — UI panel, audio playback
├── lib.js               # Shared pure functions — formatting, cache, config
├── options.html/js      # Settings page
├── popup.html/js        # Extension popup
├── _locales/            # i18n translations (9 languages)
├── tests/
│   └── lib.test.js      # Jest tests (68 tests)
├── package.json
└── icon*.png            # Extension icons
```

## Development

### Prerequisites

- Node.js (for running tests)
- Chrome/Chromium browser

### Setup

```bash
npm install
```

### Run tests

```bash
npm test
```

### Architecture

- **`lib.js`** — pure functions with no browser API dependencies. Shared between background.js (via `importScripts`) and content.js (via manifest content_scripts). Contains: provider/model config, SSE parsers, translation cache, Markdown renderer, cost calculator.
- **`background.js`** — Chrome service worker. Handles API streaming (OpenAI and Anthropic SSE formats), TTS, context menus, keyboard shortcuts. Uses `safeSendMessage` wrapper and `ensureContentScript` to handle tabs where content script isn't loaded.
- **`content.js`** — injected into pages. Manages the translation panel UI, audio playback, notifications. Renders markdown only once when streaming completes (not on every chunk) for performance.

### Key design decisions

- **Streaming text shown as plain text** during streaming, markdown rendered once at `endText` — prevents O(n²) DOM rebuilds
- **Audio sent as base64 data URL** instead of raw byte arrays — avoids 5-6x memory copies through message passing
- **Drag event listeners cleaned up** on panel close — prevents memory leaks
- **`stream_options: { include_usage: true }`** for OpenAI to get token counts in streaming mode

## License

MIT
