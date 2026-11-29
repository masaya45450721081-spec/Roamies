import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createQwenBudget, monthKey } from '../qwenbudget.mjs';
import { flushWrites } from '../store.mjs';
import { createSpeaker } from '../speaker.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-qwenbudget-'));
const file = path.join(tmp, 'qwen-usage.json');

// --- The budget itself: counting, the cap, persistence, the month's rollover, the once-a-month notice.
assert.equal(monthKey(new Date(2026, 10, 29)), '2026-11');
assert.equal(monthKey(new Date(2026, 0, 5)), '2026-01');
{
  let now = new Date(2026, 10, 29, 12, 0);
  const b = createQwenBudget({ file, now: () => now });
  assert.equal(b.used(), 0);
  assert.equal(b.month(), '2026-11');
  b.add(120); b.add(30); b.add(0); b.add(-5);
  assert.equal(b.used(), 150, 'only what was really sent is counted');
  assert.equal(b.over(0), false, 'a cap of 0 is no cap');
  assert.equal(b.over(200), false);
  assert.equal(b.over(150), true, 'reaching the cap is reaching it');
  assert.equal(b.notified(), false);
  b.markNotified();
  assert.equal(b.notified(), true);
  // A new budget over the same file (an app restart) sees the same month. Writes land in order
  // (store.mjs), so they're flushed first, as the app does when it quits.
  await flushWrites();
  const again = createQwenBudget({ file, now: () => now });
  assert.equal(again.used(), 150);
  assert.equal(again.notified(), true, 'the notice is remembered across restarts');
  // The month turns: the count and the notice start over, on their own.
  now = new Date(2026, 11, 1, 0, 1);
  assert.equal(again.month(), '2026-12');
  assert.equal(again.used(), 0, 'a new month starts from zero — which is what lifts the fallback');
  assert.equal(again.notified(), false);
  again.add(7);
  assert.equal(again.used(), 7);
}
{ // A corrupt state file just starts again.
  const bad = path.join(tmp, 'bad.json');
  fs.writeFileSync(bad, '{not json');
  const b = createQwenBudget({ file: bad, now: () => new Date(2026, 10, 29) });
  assert.equal(b.used(), 0);
  b.add(3);
  await flushWrites();
  assert.equal(createQwenBudget({ file: bad, now: () => new Date(2026, 10, 29) }).used(), 3);
}

// --- The speaker's routing: Qwen until the cap, the Mac's voice after it, in auto and in qwen alike.
class FakeQwenVoice {
  constructor(o) { Object.assign(this, o); this.said = []; FakeQwenVoice.made.push(this); }
  open() { return this; }
  say(s) { this.said.push(s); }
  end() {}
  abort() {}
}
FakeQwenVoice.made = [];
class FakeMacVoice {
  constructor(o) { Object.assign(this, o); this.said = []; FakeMacVoice.made.push(this); }
  open() { return this; }
  say(s) { this.said.push(s); }
  end() {}
  abort() {}
}
FakeMacVoice.made = [];
const QWEN_PROVIDER = { id: 'qwen', name: 'Qwen', Voice: FakeQwenVoice, account: async () => ({ ok: true, credit: null }), models: ['qwen-audio-3.1-tts-plus', 'qwen-audio-3.1-tts-flash'], pick: 'qwen-audio-3.1-tts-plus', freeModel: null, rate: 24000, defaultVoice: 'longanhuan_v3.1' };
const setup = (budget, notices) => {
  FakeQwenVoice.made = []; FakeMacVoice.made = [];
  const sp = createSpeaker({ emit: () => {}, providers: { qwen: QWEN_PROVIDER }, MacVoiceImpl: FakeMacVoice, qwenBudget: budget, onCapFallback: () => notices.push(1), beatPhrases: [], bundled: () => null });
  return sp;
};
{
  const budget = createQwenBudget({ file: path.join(tmp, 'route.json'), now: () => new Date(2026, 10, 29) });
  const notices = [];
  const sp = setup(budget, notices);
  // Automatic with no key yet: the Mac's voice speaks (it never needs one).
  sp.setProvider('auto');
  assert.equal(sp.provider, 'auto');
  assert.equal(sp.on, true, 'automatic can always speak');
  let r = sp.start();
  assert.ok(r, 'a reply starts');
  assert.equal(FakeMacVoice.made.length, 1);
  assert.equal(FakeQwenVoice.made.length, 0);
  r.abort();
  // With a key and room under the cap: Qwen speaks.
  sp.setKey('sk-test'); await tick();
  sp.setQwenCap(1000);
  r = sp.start();
  assert.equal(FakeQwenVoice.made.length, 1);
  assert.equal(FakeMacVoice.made.length, 1, 'no Mac voice this time');
  r.abort();
  // The cap is reached: the Mac's voice takes over, and the switch is announced once, not per reply.
  budget.add(1000);
  assert.equal(sp.capHit, true);
  r = sp.start();
  assert.equal(FakeMacVoice.made.length, 2);
  assert.equal(notices.length, 1, 'the switch is said out loud');
  r.abort();
  r = sp.start();
  assert.equal(FakeMacVoice.made.length, 3);
  assert.equal(notices.length, 1, '…but only once a month');
  r.abort();
}
{
  // The plain qwen mode at its cap also falls back to the Mac's voice rather than going silent.
  const budget = createQwenBudget({ file: path.join(tmp, 'route2.json'), now: () => new Date(2026, 10, 29) });
  const notices = [];
  const sp = setup(budget, notices);
  sp.setProvider('qwen');
  sp.setKey('sk-test'); await tick();
  sp.setQwenCap(10);
  budget.add(50);
  const r = sp.start();
  assert.ok(r);
  assert.equal(FakeMacVoice.made.length, 1);
  assert.equal(FakeQwenVoice.made.length, 0);
  assert.equal(notices.length, 1);
  r.abort();
  // And with no cap set, any amount of use still speaks on Qwen.
  sp.setQwenCap(0);
  const r2 = sp.start();
  assert.equal(FakeQwenVoice.made.length, 1);
  r2.abort();
}
{
  // The Mac's voice picked outright: it speaks, and a Qwen key is neither needed nor used.
  const budget = createQwenBudget({ file: path.join(tmp, 'route3.json'), now: () => new Date(2026, 10, 29) });
  const sp = setup(budget, []);
  sp.setProvider('macos');
  assert.equal(sp.provider, 'macos');
  assert.equal(sp.on, true);
  const r = sp.start();
  assert.ok(r);
  assert.equal(FakeMacVoice.made.length, 1);
  assert.equal(FakeMacVoice.made[0].picks.ja, 'Kyoko');
  assert.equal(FakeMacVoice.made[0].picks.en, 'Serena', 'English defaults to the British voice');
  sp.setMacVoices({ ja: 'Otoya', en: 'Kate' });
  const r2 = sp.start();
  assert.equal(FakeMacVoice.made[1].picks.ja, 'Otoya');
  assert.equal(FakeMacVoice.made[1].picks.en, 'Kate');
  r.abort(); r2.abort();
}
await flushWrites(); // the budgets' last writes land before their folder goes away
fs.rmSync(tmp, { recursive: true, force: true });
console.log('qwenbudget tests passed');
