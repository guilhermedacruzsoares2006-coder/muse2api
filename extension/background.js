const PENDING = 'muse2api_pending_connect';
const ONBOARDING = 'muse2api_onboarding_connection_id';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
