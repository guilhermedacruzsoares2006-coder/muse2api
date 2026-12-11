// Remembers which e-mail or phone was typed on the Muse sign-in page, so the connected
// account can say who it is (Muse itself never shows it again after sign-in).
// It never reads password fields and keeps only a value that looks like an e-mail or a phone.
(() => {
  const KEY = 'muse2api_login_hint';
  const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@.]{2,24}$/;
  const PHONE = /^\+?[\d\s().-]{8,24}$/;
  let last = '';

  function identifier(input) {
    if (!input || input.tagName !== 'INPUT') return '';
    const type = String(input.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel'].includes(type)) return '';
    if (/password/i.test(String(input.autocomplete || '') + ' ' + String(input.name || ''))) return '';
    const value = String(input.value || '').trim();
    if (!value || value.length > 80) return '';
    if (EMAIL.test(value)) return value;
    // A phone only counts in the sign-in field itself: a confirmation code typed later is
    // digits too (an 8-digit code once replaced the e-mail that had been typed).
    const signInField = type === 'tel' || /username|tel/i.test(String(input.autocomplete || ''));
    if (signInField && PHONE.test(value) && value.replace(/\D/g, '').length >= 10) return value;
    return '';
  }

  function remember(event) {
    const value = identifier(event.target);
    if (!value || value === last) return;
    if (EMAIL.test(last) && !EMAIL.test(value)) return;  // an e-mail is never replaced by a number
    last = value;
    try { chrome.storage.local.set({ [KEY]: { value, at: Date.now() } }); } catch { /* storage unavailable */ }
  }

  document.addEventListener('input', remember, true);
  document.addEventListener('change', remember, true);

  // Signed in (the chat is on screen and the sign-in field is gone): ask the extension to deliver
  // the session to the Studio by itself. Without a pending Studio connection this does nothing.
  let asked = 0;
  let done = false;
  function signedIn() {
    return !!document.querySelector('textarea')
      && !document.querySelector('input[autocomplete*="username"], input[type="password"]');
  }
  function note(text) {
    const box = document.createElement('div');
    box.textContent = text;
    box.setAttribute('role', 'status');
    box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:18px;transform:translateX(-50%);'
      + 'padding:12px 20px;border-radius:999px;background:#12331f;color:#d6ffe6;font:600 15px system-ui,sans-serif;'
      + 'box-shadow:0 8px 30px rgba(0,0,0,.45)';
    document.documentElement.appendChild(box);
  }
  const timer = setInterval(() => {
    if (done || asked >= 4) { clearInterval(timer); return; }
    if (!signedIn()) return;
    asked += 1;
    try {
      chrome.runtime.sendMessage({ type: 'KOMBI_MUSE_SIGNED_IN' }, (answer) => {
        if (chrome.runtime.lastError || !answer) return;
        if (answer.ok) {
          done = true;
          note('Conta conectada ao Estúdio. Pode fechar esta janela.');
        } else if (answer.reason === 'no-ticket') {
          done = true;
        }
      });
    } catch { /* extension reloaded */ }
  }, 4000);
})();
