// The phone link: a token-guarded HTTP front desk for the phone. The token is generated on first use and
// persists in its file, every request needs it, /state is the console's payload, /say enqueues the words
// (and they land in /chat as the user's line), and the conversation buffer follows the ui() mirror.
// Runs against a throwaway token file (the test runner's HOME is already a temp folder) and a free port.
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { createPhoneLink, ensurePhoneToken, newPhoneToken, readPhoneToken, writePhoneToken } = await import('../phoneapi.mjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-phone-test-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const FILE = path.join(TMP, 'Data', 'phone-token.json');

// --- The token: made up once, saved private, read back; a new one replaces it.
assert.equal(readPhoneToken(FILE), null, 'no file, no token');
const t1 = ensurePhoneToken(FILE);
assert.ok(t1.length >= 20, 'a token is long enough to be a secret');
assert.equal(readPhoneToken(FILE), t1, 'the token persists');
assert.equal(ensurePhoneToken(FILE), t1, 'and is not remade on the next ask');
assert.equal(fs.statSync(FILE).mode & 0o777, 0o600, 'the token file is private');
const t2 = writePhoneToken(FILE, newPhoneToken());
assert.notEqual(t2, t1);
assert.equal(readPhoneToken(FILE), t2, 'a written token replaces the old one');
fs.writeFileSync(FILE, '{"token":"short"}');
assert.equal(readPhoneToken(FILE), null, 'a short token in the file is no token');
fs.writeFileSync(FILE, 'not json');
assert.equal(readPhoneToken(FILE), null, 'an unreadable file is no token');

// --- The server: auth first, then the three endpoints.
const said = [];
const state = { name: 'Nou', status: { state: 'ready', text: 'Ready' }, facts: [{ id: 'f1', text: '大阪に住んでいる' }], commitments: [], work: { waiting: { on: false, ids: [] }, items: [], card: null } };
const link = createPhoneLink({ tokenFile: path.join(TMP, 'tok.json'), port: 0, getState: () => state, say: (t) => said.push(t) });
const port = await link.start();
assert.ok(port > 0, 'a free port was bound');
assert.equal(link.running, true);
const token = link.token();
const call = (method, p, { auth = token, body } = {}) => fetch(`http://127.0.0.1:${port}${p}`, {
  method,
  headers: { ...(auth == null ? {} : { authorization: `Bearer ${auth}` }), ...(body ? { 'content-type': 'application/json' } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

assert.equal((await call('GET', '/state', { auth: null })).status, 401, 'no token, no state');
assert.equal((await call('GET', '/state', { auth: 'wrong-token-wrong-token' })).status, 401, 'a wrong token is refused');
assert.equal((await call('GET', '/chat', { auth: null })).status, 401, 'no token, no chat');
assert.equal((await call('POST', '/say', { auth: null, body: { text: 'hi' } })).status, 401, 'no token, no say');
assert.deepEqual(said, [], 'a refused say never reaches the queue');

const got = await (await call('GET', '/state')).json();
assert.deepEqual(got, state, '/state is the console payload, unchanged');

assert.equal((await call('POST', '/say', { body: {} })).status, 400, 'a say with no text is a bad request');
assert.equal((await call('POST', '/say', { body: { text: '  ' } })).status, 400, 'blank words are a bad request');
assert.equal((await call('GET', '/nope')).status, 404, 'anything else is not found');
const ok = await (await call('POST', '/say', { body: { text: '  明日の天気は？  ' } })).json();
assert.deepEqual(ok, { ok: true });
assert.deepEqual(said, ['明日の天気は？'], '/say enqueues the trimmed words');

// --- /chat: the sent words, then the conversation as the ui() mirror reports it.
link.observe({ kind: 'agent', e: { type: 'start' } });
link.observe({ kind: 'agent', e: { type: 'text', text: '明日は' } });
link.observe({ kind: 'agent', e: { type: 'text', text: '晴れです。' } });
link.observe({ kind: 'agent', e: { type: 'done' } });
link.observe({ kind: 'say', text: 'おかえりなさい。', mood: 'happy' });
link.observe({ kind: 'agent', e: { type: 'error', message: 'モデルに繋がりませんでした' } });
link.noteUser('コンソールからの一言');
const events = (await (await call('GET', '/chat')).json()).events;
assert.deepEqual(events.map((e) => [e.role, e.text]), [
  ['user', '明日の天気は？'],
  ['assistant', '明日は晴れです。'],
  ['assistant', 'おかえりなさい。'],
  ['error', 'モデルに繋がりませんでした'],
  ['user', 'コンソールからの一言'],
], 'user and assistant lines, streamed text joined, in order');
assert.ok(events.every((e) => typeof e.id === 'number' && typeof e.at === 'number'), 'every line carries an id and a time');

// A regenerated token is in force at once: the old one stops working.
const fresh = link.regenerate();
assert.equal((await call('GET', '/state')).status, 401, 'the old token stops working');
assert.equal((await call('GET', '/state', { auth: fresh })).status, 200, 'the new token works');

await link.stop();
assert.equal(link.running, false);
await assert.rejects(call('GET', '/state', { auth: fresh }), 'a stopped link answers nothing');

console.log('phoneapi tests passed');
