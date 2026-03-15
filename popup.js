function localizeUI() {
  document.title = chrome.i18n.getMessage("appName") || "Text Translator";

  document.querySelectorAll('[data-i18n]').forEach(element => {
    const messageName = element.getAttribute('data-i18n');
    const msg = chrome.i18n.getMessage(messageName);
    if (msg) element.textContent = msg;
  });
}

document.addEventListener('DOMContentLoaded', function() {
  localizeUI();

  document.getElementById('openSettings').addEventListener('click', function() {
    chrome.runtime.openOptionsPage();
  });

  // Проверяем, настроен ли хотя бы один API ключ
  chrome.storage.local.get(['openai_api_key', 'anthropic_api_key'], function(result) {
    if (!result.openai_api_key && !result.anthropic_api_key) {
      alert(chrome.i18n.getMessage("apiKeyNotSet") || 'Please set up your API key');
      chrome.runtime.openOptionsPage();
    }
  });
});
