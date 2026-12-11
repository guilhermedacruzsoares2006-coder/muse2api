const PENDING = 'muse2api_pending_connect';
const ONBOARDING = 'muse2api_onboarding_connection_id';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'KOMBI_MUSE_SIGNED_IN') return onSignedIn(message, sender, sendResponse);
  if (message?.type !== 'KOMBI_MUSE_IMPORT_TICKET') return false;
  let origin;
  try { origin = new URL(sender.url || '').origin; } catch { origin = ''; }
  const valid = origin === 'http://127.0.0.1:8787'
    && typeof message.ticket === 'string'
    && /^[A-Za-z0-9_-]{32,64}$/.test(message.ticket)
    && message.base === 'http://127.0.0.1:18610'
    && (message.connection_id == null
      || (typeof message.connection_id === 'string' && /^[a-f0-9]{32}$/.test(message.connection_id)))
    && Number.isFinite(message.expires_in)
    && message.expires_in > 0 && message.expires_in <= 600;
  if (!valid) {
    sendResponse({ ok: false });
    return false;
  }
  const pending = {
    ticket: message.ticket,
    base: message.base,
    expires_at: Date.now() + message.expires_in * 1000,
  };
  chrome.storage.local.set({ [PENDING]: pending,
    [ONBOARDING]: message.connection_id || null }).then(async () => {
      if (message.connection_id) {
        try { await chrome.tabs.create({ url: 'https://muse.ai/' }); }
        catch { sendResponse({ ok: false }); return; }
      }
      sendResponse({ ok: true });
    });
  return true;
});


// Studio flow only: once the person is signed in to Muse, deliver the session without asking for
// one more click in the extension popup (people did not know that click existed). The popup's
// "Connect account" button stays as the manual way; an expired or already used ticket is left to it.
const HINT = 'muse2api_login_hint';
let delivering = false;

async function deliverSignedInSession() {
  const saved = await chrome.storage.local.get([PENDING, ONBOARDING, HINT]);
  const pending = saved[PENDING];
  const onboarding = saved[ONBOARDING];
  if (!pending || typeof pending.ticket !== 'string' || pending.base !== 'http://127.0.0.1:18610'
      || !Number.isFinite(pending.expires_at) || pending.expires_at <= Date.now()
      || typeof onboarding !== 'string' || !/^[a-f0-9]{32}$/.test(onboarding)) return { ok: false, reason: 'no-ticket' };
  const all = await chrome.cookies.getAll({ url: 'https://muse.ai/api/session' });
  const cookies = {};
  const expires = {};
  for (const cookie of all) {
    if (!cookie.value) continue;
    cookies[cookie.name] = cookie.value;
    if (Number.isFinite(cookie.expirationDate)) expires[cookie.name] = Math.floor(cookie.expirationDate);
  }
  if (!cookies.hatch_sess) return { ok: false, reason: 'not-signed-in' };
  const hint = saved[HINT];
  const label = hint && typeof hint.value === 'string' && hint.value.length <= 80
    && Number.isFinite(hint.at) && Date.now() - hint.at < 60 * 60 * 1000 ? hint.value.trim() : '';
  const response = await fetch(pending.base + '/admin/accounts/connect-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Connect-Ticket': pending.ticket },
    body: JSON.stringify({ label, cookies, expires }),
    redirect: 'error',
  });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) return { ok: false, reason: 'refused', status: response.status };
  if (data.session_verified !== true) return { ok: false, reason: 'not-verified' };
  try {
    await fetch('http://127.0.0.1:8787/api/muse/onboarding/concluida', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connection_id: onboarding }), credentials: 'omit', redirect: 'error',
    });
  } catch { /* the Studio also learns it from the account list */ }
  await chrome.storage.local.remove([PENDING, ONBOARDING, HINT]);
  return { ok: true };
}

function onSignedIn(message, sender, sendResponse) {
  let host;
  try { host = new URL(sender.url || '').hostname; } catch { host = ''; }
  if (host !== 'muse.ai' && !host.endsWith('.muse.ai')) { sendResponse({ ok: false, reason: 'origin' }); return false; }
  if (delivering) { sendResponse({ ok: false, reason: 'busy' }); return false; }
  delivering = true;
  deliverSignedInSession().then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }))
    .finally(() => { delivering = false; });
  return true;
}
