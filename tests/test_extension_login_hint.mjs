import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../extension/login-hint.js', import.meta.url), 'utf8');
const manifest = JSON.parse(fs.readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const popup = fs.readFileSync(new URL('../extension/popup.js', import.meta.url), 'utf8');

const handlers = {};
const stored = [];
vm.runInContext(source, vm.createContext({
  document: { addEventListener: (name, fn) => { handlers[name] = fn; } },
  chrome: { storage: { local: { set: (value) => { stored.push(value); } } } },
  Date, String, setInterval: () => 0, clearInterval: () => {},
}));
const type = (input) => handlers.input({ target: { tagName: 'INPUT', type: 'text', autocomplete: '', name: '', ...input } });

type({ autocomplete: 'username webauthn', value: '+55 (21) 99999-0000' });   // the sign-in field takes a phone
assert.equal(stored.at(-1).muse2api_login_hint.value, '+55 (21) 99999-0000');
type({ autocomplete: 'username webauthn', value: 'someone@example.com' });
assert.equal(stored.at(-1).muse2api_login_hint.value, 'someone@example.com');

const before = stored.length;
type({ value: '12345678' });                                     // a confirmation code is not a phone
type({ autocomplete: 'one-time-code', value: '1234567890' });
type({ type: 'tel', value: '+55 (21) 98888-0000' });             // an e-mail is never replaced by a number
type({ type: 'password', value: 'secret@example.com' });          // a password field is never read
type({ autocomplete: 'current-password', value: 'other@example.com' });
type({ name: 'password', value: 'third@example.com' });
type({ value: 'just typing a message' });                        // not an e-mail, not a phone
type({ value: '12345' });                                        // too short to be a phone
type({ value: 'x'.repeat(70) + '@example.com' });                // too long
handlers.input({ target: { tagName: 'TEXTAREA', value: 'area@example.com' } });
assert.equal(stored.length, before);

const scripts = manifest.content_scripts.find((entry) => entry.js.includes('login-hint.js'));
assert.deepEqual(scripts.matches, ['https://muse.ai/*', 'https://*.muse.ai/*']);
assert.match(popup, /if \(!label\) label = await typedLoginHint\(\);/);
assert.match(popup, /remove\('muse2api_login_hint'\)/);

// Signed in: the background delivers the session by itself, only for a pending Studio connection.
{
  const background = fs.readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  let listener; const posts = []; const removed = [];
  const store = { muse2api_pending_connect: { ticket: 'a'.repeat(40), base: 'http://127.0.0.1:18610', expires_at: Date.now() + 60000 },
    muse2api_onboarding_connection_id: 'b'.repeat(32), muse2api_login_hint: { value: 'someone@example.com', at: Date.now() } };
  const context = vm.createContext({ URL, Date, Number, Math, JSON,
    fetch: async (url, options) => { posts.push({ url, options }); return { ok: true, json: async () => ({ session_verified: true }) }; },
    chrome: { runtime: { onMessage: { addListener: (fn) => { listener = fn; } } },
      storage: { local: { get: async (keys) => Object.fromEntries(keys.map((k) => [k, store[k]])), set: async () => {},
        remove: async (keys) => { removed.push(...keys); keys.forEach((k) => delete store[k]); } } },
      cookies: { getAll: async () => [{ name: 'hatch_sess', value: 's', expirationDate: 1900000000.5 }, { name: 'empty', value: '' }] } } });
  vm.runInContext(background, context);
  const ask = (url) => new Promise((resolve) => { if (listener({ type: 'KOMBI_MUSE_SIGNED_IN' }, { url }, resolve) === false) { /* answered inline */ } });
  assert.equal((await ask('https://evil.invalid/')).ok, false);                 // only the Muse page may ask
  assert.equal(posts.length, 0);
  assert.equal((await ask('https://muse.ai/thread/new')).ok, true);
  const sent = JSON.parse(posts[0].options.body);
  assert.equal(posts[0].url, 'http://127.0.0.1:18610/admin/accounts/connect-ticket');
  assert.equal(posts[0].options.headers['X-Connect-Ticket'], 'a'.repeat(40));
  assert.deepEqual(sent, { label: 'someone@example.com', cookies: { hatch_sess: 's' }, expires: { hatch_sess: 1900000000 } });
  assert.equal(posts[1].url, 'http://127.0.0.1:8787/api/muse/onboarding/concluida');
  assert.ok(removed.includes('muse2api_pending_connect'));
  await new Promise((resolve) => setTimeout(resolve, 5));                       // the delivery lock is released after the answer
  assert.equal((await ask('https://muse.ai/thread/new')).reason, 'no-ticket');  // nothing pending: nothing sent
  assert.equal(posts.length, 2);
}
console.log('PASS: the typed sign-in e-mail or phone names the account; password fields are never read');
