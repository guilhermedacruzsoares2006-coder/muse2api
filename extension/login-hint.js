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
})();
