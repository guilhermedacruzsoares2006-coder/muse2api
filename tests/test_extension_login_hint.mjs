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
  Date, String,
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
console.log('PASS: the typed sign-in e-mail or phone names the account; password fields are never read');
