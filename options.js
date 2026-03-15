// Все модели в едином списке, сгруппированные по провайдеру
const ALL_MODELS = [
  { group: 'OpenAI', provider: 'openai', id: 'gpt-5.4', name: 'GPT-5.4', description: 'Most capable', price: '$2.50 / $15' },
  { group: 'OpenAI', provider: 'openai', id: 'gpt-5-mini', name: 'GPT-5 Mini', description: 'Fast & affordable', price: '$0.13 / $1' },
  { group: 'OpenAI', provider: 'openai', id: 'gpt-5-nano', name: 'GPT-5 Nano', description: 'Cheapest & fastest', price: '$0.05 / $0.40' },
  { group: 'Anthropic', provider: 'anthropic', id: 'claude-opus-4-6', name: 'Claude Opus 4.6', description: 'Most intelligent', price: '$15 / $75' },
  { group: 'Anthropic', provider: 'anthropic', id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', description: 'Fast & smart', price: '$3 / $15' },
  { group: 'Anthropic', provider: 'anthropic', id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', description: 'Fastest & cheapest', price: '$0.80 / $4' }
];

let selectedModelId = 'gpt-5.4';

function getSelectedProvider() {
  const model = ALL_MODELS.find(m => m.id === selectedModelId);
  return model ? model.provider : 'openai';
}

// Локализация
function localizeUI() {
  document.title = chrome.i18n.getMessage("settings") || "Settings";
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const msg = chrome.i18n.getMessage(el.getAttribute('data-i18n'));
    if (msg) el.textContent = msg;
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const msg = chrome.i18n.getMessage(el.getAttribute('data-i18n-placeholder'));
    if (msg) el.placeholder = msg;
  });
}

// Рендер списка моделей — все в одном месте
function renderModelList() {
  const container = document.getElementById('modelList');
  container.innerHTML = '';

  let currentGroup = '';

  ALL_MODELS.forEach(m => {
    // Заголовок группы
    if (m.group !== currentGroup) {
      currentGroup = m.group;
      const label = document.createElement('div');
      label.className = 'model-group-label';
      label.textContent = currentGroup;
      container.appendChild(label);

      const cardsRow = document.createElement('div');
      cardsRow.className = 'model-cards';
      cardsRow.dataset.group = currentGroup;
      container.appendChild(cardsRow);
    }

    const cardsRow = container.querySelector(`.model-cards[data-group="${currentGroup}"]`);

    const card = document.createElement('div');
    card.className = 'model-card' + (m.id === selectedModelId ? ' selected' : '');
    card.dataset.modelId = m.id;
    card.innerHTML = `
      <div class="model-name">${m.name}</div>
      <div class="model-desc">${m.description}</div>
      <div class="model-price">${m.price} per 1M tok</div>
    `;
    card.addEventListener('click', () => {
      selectedModelId = m.id;
      // Убираем selected со ВСЕХ карточек
      container.querySelectorAll('.model-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
    });
    cardsRow.appendChild(card);
  });
}

// Тестирование API ключа
async function testApiKey(providerName) {
  const btn = document.getElementById('test' + providerName.charAt(0).toUpperCase() + providerName.slice(1));
  const resultEl = document.getElementById(providerName + 'TestResult');
  const input = document.getElementById(providerName + 'Key');
  const key = input.value.trim();

  if (!key) {
    resultEl.textContent = chrome.i18n.getMessage("apiKeyError") || 'Enter API key first';
    resultEl.className = 'test-result fail';
    return;
  }

  btn.disabled = true;
  resultEl.textContent = '...';
  resultEl.className = 'test-result';

  try {
    const result = await chrome.runtime.sendMessage({
      action: 'testApiKey',
      provider: providerName,
      apiKey: key
    });

    if (result && result.success) {
      resultEl.textContent = chrome.i18n.getMessage("apiKeyValid") || 'Key is valid!';
      resultEl.className = 'test-result ok';
    } else {
      resultEl.textContent = (chrome.i18n.getMessage("apiKeyInvalid") || 'Invalid: ') + (result?.error || 'unknown');
      resultEl.className = 'test-result fail';
    }
  } catch (e) {
    resultEl.textContent = 'Error: ' + e.message;
    resultEl.className = 'test-result fail';
  }

  btn.disabled = false;
}

// Инициализация
document.addEventListener('DOMContentLoaded', function() {
  localizeUI();

  chrome.storage.local.get([
    'openai_api_key', 'anthropic_api_key',
    'provider', 'model', 'target_language',
    'tts_model', 'tts_voice'
  ], function(result) {
    if (result.openai_api_key) document.getElementById('openaiKey').value = result.openai_api_key;
    if (result.anthropic_api_key) document.getElementById('anthropicKey').value = result.anthropic_api_key;
    if (result.model) selectedModelId = result.model;
    if (result.target_language) document.getElementById('targetLanguage').value = result.target_language;
    if (result.tts_model) document.getElementById('ttsModel').value = result.tts_model;
    if (result.tts_voice) document.getElementById('ttsVoice').value = result.tts_voice;

    renderModelList();
  });

  document.getElementById('testOpenai').addEventListener('click', () => testApiKey('openai'));
  document.getElementById('testAnthropic').addEventListener('click', () => testApiKey('anthropic'));

  // Сохранение
  document.getElementById('saveButton').addEventListener('click', function() {
    const openaiKey = document.getElementById('openaiKey').value.trim();
    const anthropicKey = document.getElementById('anthropicKey').value.trim();
    const targetLanguage = document.getElementById('targetLanguage').value;
    const ttsModel = document.getElementById('ttsModel').value;
    const ttsVoice = document.getElementById('ttsVoice').value;
    const provider = getSelectedProvider();

    // Для выбранной модели нужен соответствующий ключ
    if (provider === 'openai' && !openaiKey) {
      showStatus(chrome.i18n.getMessage("apiKeyError") || 'OpenAI API key is required for selected model', 'error');
      return;
    }
    if (provider === 'anthropic' && !anthropicKey) {
      showStatus('Anthropic API key is required for selected model', 'error');
      return;
    }

    chrome.storage.local.set({
      openai_api_key: openaiKey,
      anthropic_api_key: anthropicKey,
      provider: provider,
      model: selectedModelId,
      target_language: targetLanguage,
      tts_model: ttsModel,
      tts_voice: ttsVoice
    }, function() {
      showStatus(chrome.i18n.getMessage("settingsSaved") || 'Settings saved', 'success');
    });
  });
});

function showStatus(message, type) {
  const status = document.getElementById('status');
  status.textContent = message;
  status.className = 'status ' + type;
  status.style.display = 'block';
  setTimeout(() => { status.style.display = 'none'; }, 3000);
}
