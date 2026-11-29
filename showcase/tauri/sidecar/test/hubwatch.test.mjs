// The hub watcher: a file Muse leaves in the hub's outbox/ or digest/ becomes news in the desk's shape, a
// file safety blocks never does, and what's been told stays told. Runs against a throwaway hub folder.
// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { createHubWatch, hubItem } = await import('../hubwatch.mjs');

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

console.log('hubwatch tests: passed');
