// The hub watcher: a file Muse leaves in the hub's outbox/ or digest/ becomes news in the desk's shape, a
// file safety blocks never does, and what's been told stays told. Runs against a throwaway hub folder.
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { createHubWatch, hubItem, hubWaiting, hubWaitText, hubReqId, hubResId, WAIT_STALE_MS } = await import('../hubwatch.mjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-hubwatch-test-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const HUB = path.join(TMP, 'hub');
fs.mkdirSync(path.join(HUB, 'outbox'), { recursive: true });
fs.mkdirSync(path.join(HUB, 'digest'), { recursive: true });
const state = (n) => path.join(TMP, `state-${n}.json`);

// hubItem: the outcome is the file's first real line (a heading's #'s off), the report is capped like an
// agent's, and a capped report says where the whole file lives.
{
  const it = hubItem({ rel: 'outbox/res-1.md', name: 'res-1.md', text: '# サビの歌詞について\n\n本文です。', place: '/x/res-1.md', old: false });
  assert.equal(it.id, 'hub:outbox/res-1.md');
  assert.equal(it.title, 'res-1.md');
  assert.equal(it.kind, 'done');
  assert.equal(it.outcome, 'サビの歌詞について');
  assert.equal(it.old, false);
  const big = hubItem({ rel: 'digest/d.md', name: 'd.md', text: 'x'.repeat(5000), place: '/x/d.md', old: true });
  assert.ok(big.report.length < 1400, 'a long file is capped');
  assert.ok(big.report.includes('/x/d.md'), 'a capped report names the file');
  assert.equal(big.old, true);
}

// A file already in the hub at launch is old news (it rides along with the next message, never announced),
// and once told it goes quiet. Other people's ids are not the watcher's business.
fs.writeFileSync(path.join(HUB, 'digest', '2026-11-29-instagram.md'), '# 朝のダイジェスト\nフォロワーは95人です。');
const w = createHubWatch({ home: TMP, dir: HUB, stateFile: state('a'), launchAt: Date.now() + 60_000 });
w.scan();
{
  const items = w.news();
  assert.equal(items.length, 1, 'the digest is news');
  assert.equal(items[0].old, true, 'there before launch: old');
  assert.equal(items[0].outcome, '朝のダイジェスト');
  assert.match(items[0].report, /フォロワー/);
  w.markTold(['a1b2c3', 'hub:digest/2026-11-29-instagram.md']);
  assert.equal(w.news().length, 0, 'told news goes quiet');
}

// A file safety never reads (a .pem: a key by its name alone) is never passed on, and doesn't keep coming back.
fs.writeFileSync(path.join(HUB, 'outbox', 'key.pem'), 'not a key, but named like one');
w.scan();
assert.equal(w.news().length, 0, 'a blocked file is never news');
assert.equal(w.news().length, 0, 'and it stays that way');

// A changed file is news again, with its new words.
fs.writeFileSync(path.join(HUB, 'digest', '2026-11-29-instagram.md'), '# 朝のダイジェスト（更新）\nフォロワーは96人になりました。');
w.scan();
{
  const items = w.news();
  assert.equal(items.length, 1, 'a rewritten file is news again');
  assert.match(items[0].outcome, /更新/);
}

// A fresh watcher on the same hub, started for real: a file that lands after launch shows up on its own
// (the fs watcher, no scan by hand) and counts as fresh, not old.
const w2 = createHubWatch({ home: TMP, dir: HUB, stateFile: state('b'), launchAt: Date.now() - 1000 });
w2.start();
fs.writeFileSync(path.join(HUB, 'outbox', 'res-20261129-1200.md'), '# Chocolate の件\nサビはこの形でどうでしょう。');
let fresh = null;
for (let i = 0; i < 50 && !fresh; i++) {
  fresh = w2.news().find((x) => x.id === 'hub:outbox/res-20261129-1200.md') ?? null;
  if (!fresh) await new Promise((r) => setTimeout(r, 100));
}
assert.ok(fresh, 'a file landing after launch is picked up by watching');
assert.equal(fresh.old, false, 'after launch: fresh');
assert.match(fresh.report, /サビ/);
w2.stop();

// What's been told survives a restart (a new watcher on the same state file), still as old news.
const w3 = createHubWatch({ home: TMP, dir: HUB, stateFile: state('b'), launchAt: Date.now() + 60_000 });
w3.scan();
assert.ok(!w3.news().some((x) => x.id === 'hub:outbox/key.pem'), 'the blocked file stays buried over a restart');

// ---------- the waiting state ----------
// File names: only req-<id>.md / res-<id>.md carry an id; a status file is progress, not an answer.
assert.equal(hubReqId('req-20261129-143005.md'), '20261129-143005');
assert.equal(hubReqId('res-20261129-143005.md'), null);
assert.equal(hubReqId('req-.md'), null);
assert.equal(hubResId('res-20261129-143005.md'), '20261129-143005');
assert.equal(hubResId('status-20261129-143005.md'), null, 'a status file is not an answer');
assert.equal(hubResId('res-20261129-143005.txt'), null);

// hubWaiting: a request with no answer is outstanding and the state is active while it's young; answered
// ones drop out; the wait lasts until all are answered; all-old softens; ages come from the files, so a
// pre-existing old request (the first scan after a launch) is only ever soft.
{
  const now = 1_000_000_000_000;
  assert.deepEqual(hubWaiting([], new Set(), now), { on: false, soft: false, count: 0, since: null, ids: [] });
  const one = hubWaiting([{ id: 'a', at: now - 1000 }], new Set(), now);
  assert.deepEqual(one, { on: true, soft: false, count: 1, since: now - 1000, ids: ['a'] });
  assert.equal(hubWaiting([{ id: 'a', at: now - 1000 }], new Set(['a']), now).on, false, 'an answered request is not outstanding');
  const two = hubWaiting([{ id: 'a', at: now - 1000 }, { id: 'b', at: now - 2000 }], new Set(['a']), now);
  assert.deepEqual([two.on, two.count, two.since], [true, 1, now - 2000], 'one answered, one not: still waiting on the other');
  const stale = hubWaiting([{ id: 'a', at: now - WAIT_STALE_MS - 1 }], new Set(), now);
  assert.deepEqual([stale.on, stale.soft], [true, true], 'an old unanswered request only softens, never vanishes');
  const mixed = hubWaiting([{ id: 'a', at: now - WAIT_STALE_MS - 1 }, { id: 'b', at: now - 5 }], new Set(), now);
  assert.equal(mixed.soft, false, 'one young request keeps the state active');
  assert.equal(hubWaiting([{ id: 'a', at: now + 5000 }], new Set(), now).soft, false, 'a future mtime (clock skew) counts as just asked');
}

// The line itself, in both languages, active and softened, one and many.
assert.equal(hubWaitText({ soft: false, count: 1 }, 'ja'), 'Muse の返事を待っています');
assert.match(hubWaitText({ soft: false, count: 2 }, 'ja'), /2件/);
assert.equal(hubWaitText({ soft: true, count: 1 }, 'ja'), 'Muse の返事はまだ来ていません');
assert.equal(hubWaitText({ soft: false, count: 1 }, 'en'), "Waiting for Muse's reply");
assert.match(hubWaitText({ soft: false, count: 3 }, 'en'), /\(3\)/);
assert.equal(hubWaitText({ soft: true, count: 1 }, 'en'), 'Still no reply from Claude');

// The watcher on a hub with an inbox: a request landing turns the state on, its answer turns it off, and
// each change is reported once. State comes from the folders alone, so a fresh watcher (a restart) sees
// the same wait; an old request is soft from the very first scan.
const HUB2 = path.join(TMP, 'hub2');
fs.mkdirSync(path.join(HUB2, 'inbox'), { recursive: true });
fs.mkdirSync(path.join(HUB2, 'outbox'), { recursive: true });
const seen = [];
let clock = Date.now();
const w4 = createHubWatch({ home: TMP, dir: HUB2, stateFile: state('c'), onWaiting: (s) => seen.push(s), nowFn: () => clock });
w4.scan();
assert.equal(w4.waiting().on, false, 'no requests: no wait');
assert.equal(seen.length, 0, 'and nothing reported');
fs.writeFileSync(path.join(HUB2, 'inbox', 'req-20261129-150000.md'), '# テスト\nお願いします。');
w4.scan();
assert.deepEqual([w4.waiting().on, w4.waiting().soft, w4.waiting().count], [true, false, 1], 'a fresh request: actively waiting');
assert.equal(seen.length, 1, 'the change was reported');
assert.equal(seen[0].on, true);
w4.scan();
assert.equal(seen.length, 1, 'no change, no new report');
fs.writeFileSync(path.join(HUB2, 'outbox', 'status-20261129-150000.md'), '作業中');
w4.scan();
assert.equal(w4.waiting().on, true, 'a status file is progress, not an answer: still waiting');
clock += WAIT_STALE_MS + 1000;
w4.scan();
assert.deepEqual([w4.waiting().on, w4.waiting().soft], [true, true], 'past the threshold the wait softens');
assert.equal(seen.length, 2, 'the softening was reported');
assert.equal(seen[1].soft, true);
fs.writeFileSync(path.join(HUB2, 'outbox', 'res-20261129-150000.md'), '# 回答\nできました。');
w4.scan();
assert.equal(w4.waiting().on, false, 'the answer ends the wait');
assert.equal(seen.length, 3, 'and that was reported too');
// A restart mid-wait: a new watcher over the same folders (its own state file) recovers the wait as it
// stands — here an old unanswered request, soft from its first scan, never an active alarm.
fs.writeFileSync(path.join(HUB2, 'inbox', 'req-20261129-090000.md'), '# 朝の依頼\nまだ来ていません。');
const old = new Date(clock - WAIT_STALE_MS - 60_000);
fs.utimesSync(path.join(HUB2, 'inbox', 'req-20261129-090000.md'), old, old);
const w5 = createHubWatch({ home: TMP, dir: HUB2, stateFile: state('d'), nowFn: () => clock });
w5.scan();
assert.deepEqual([w5.waiting().on, w5.waiting().soft, w5.waiting().count], [true, true, 1], 'a restart recovers the wait from the folders, soft for an old request');

// ---------- the work board ----------
// board(): every answer and digest on file, newest first, told or not, with news()'s outcome line; a
// blocked file is left out; asking never marks anything told.
{
  const w6 = createHubWatch({ home: TMP, dir: HUB, stateFile: state('e'), launchAt: Date.now() + 60_000 });
  // Known mtimes, so the order is the files' and not the filesystem's mood.
  const older = new Date(Date.now() - 120_000), newer = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(HUB, 'digest', '2026-11-29-instagram.md'), older, older);
  fs.utimesSync(path.join(HUB, 'outbox', 'res-20261129-1200.md'), newer, newer);
  w6.scan();
  const b = w6.board();
  assert.deepEqual(b.map((x) => x.name), ['res-20261129-1200.md', '2026-11-29-instagram.md'], 'newest first, and the blocked key.pem is not on the board');
  assert.equal(b[0].outcome, 'Chocolate の件', "the board uses news()'s outcome line");
  assert.equal(b[0].sub, 'outbox');
  assert.equal(b[1].sub, 'digest');
  assert.equal(b[0].told, false);
  assert.equal(b[0].at, newer.getTime());
  assert.equal(w6.news().length, 2, 'asking for the board told nothing');
  w6.markTold(['hub:outbox/res-20261129-1200.md']);
  assert.equal(w6.board()[0].told, true, 'a told file stays on the board, marked told');
  assert.equal(w6.board(1).length, 1, 'the limit holds');
}

console.log('hubwatch tests: passed');
