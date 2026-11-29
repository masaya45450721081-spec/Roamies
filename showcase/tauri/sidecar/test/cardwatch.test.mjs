import assert from 'node:assert/strict';
import { createCardWatch, findCard, windowLines, windowParts } from '../cardwatch.mjs';

// --- Flattening a window read: control labels one per line, buttons marked, values and loose text kept.
assert.deepEqual(
  windowLines({ controls: [{ role: 'AXButton', label: 'Allow' }, { role: 'AXStaticText', label: 'Muse wants to write a file' }, { role: 'AXCheckBox', label: 'Remember', value: '0' }], texts: ['Some page text'] }),
  ['button: Allow', 'Muse wants to write a file', 'Remember', '0', 'Some page text'],
);
assert.deepEqual(windowLines(null), []);
assert.deepEqual(windowLines({}), []);

// --- Finding a card: an allow button and a deny button near each other in the control list.
const cardLines = [
  'Muse', 'New conversation', 'Muse wants to publish two answer files to the Roamies_hub repository.',
  'Perform this action on your GitHub account', 'button: Don’t allow', 'button: Allow', 'Settings',
];
const found = findCard(cardLines);
assert.ok(found, 'a card is found');
assert.match(found.text, /Roamies_hub/);
assert.match(found.summary, /Roamies_hub/);
assert.ok(!/^(Allow|Don’t allow)$/m.test(found.summary), 'the summary is the card’s words, not its buttons');
assert.equal(findCard(cardLines).fp, found.fp, 'the fingerprint is stable for the same card');
assert.notEqual(findCard([...cardLines.slice(0, 2), 'A different request entirely.', ...cardLines.slice(3)]).fp, found.fp, 'a different card fingerprints differently');

assert.equal(findCard(['button: Allow', 'some text']), null, 'an allow button alone is not a card');
assert.equal(findCard(['button: Don’t allow', 'some text']), null, 'a deny button alone is not a card');
assert.equal(findCard(['You may Allow this, or Don’t allow it, in prose', 'button: OK']), null, 'prose about allowing is not a card');
assert.equal(findCard(['button: Allow', ...Array(20).fill('filler'), 'button: Deny']), null, 'buttons far apart are not one card');
assert.equal(findCard([]), null);
assert.equal(findCard(null), null);
assert.ok(findCard(['Do it?', 'button: Approve', 'button: Reject']), 'Approve/Reject is a card too');
assert.ok(findCard(['Do it?', "button: Don't allow", 'button: Allow once']), 'straight apostrophes and Allow once count');

// --- The watcher: a card announces once, a gone card resets, a failed read keeps the state.
let script = [];
const watch = createCardWatch({ read: async () => script.shift(), intervalMs: 60_000 });
await watch.poll(); // undefined script entry → treated as a failed read by the shift? no: shift gives undefined
assert.deepEqual(watch.news(), [], 'nothing read, nothing announced');

script = [cardLines];
await watch.poll();
assert.equal(watch.news().length, 1, 'a card on screen becomes news');
assert.equal(watch.news()[0].id, `card:${found.fp}`);
assert.match(watch.news()[0].report, /approval-B/);
watch.markTold([`card:${found.fp}`]);
assert.deepEqual(watch.news(), [], 'a told card does not announce again');

script = [cardLines];
await watch.poll();
assert.deepEqual(watch.news(), [], 'the same card still on screen stays told');

script = [[]];
await watch.poll();
assert.equal(watch.current(), null, 'an empty window means the card is gone');

script = [cardLines];
await watch.poll();
assert.equal(watch.news().length, 1, 'the same card back again announces again');

script = [undefined];
await watch.poll();
assert.equal(watch.current()?.fp, found.fp, 'a failed read keeps the state');

script = [null];
await watch.poll();
assert.equal(watch.current(), null, 'the app being closed clears the card');

// --- A realistic read: the card's prose is loose text AFTER all the controls, not a line near the
// buttons. The summary and fingerprint must come from that text, and survive sidebar/digit churn.
const realRead = {
  controls: [
    { role: 'AXButton', label: 'New conversation' }, { role: 'AXButton', label: 'Search' },
    { role: 'AXStaticText', label: 'Roamies hub work' }, { role: 'AXTextField', label: 'Message Muse' },
    { role: 'AXButton', label: 'Don’t allow' }, { role: 'AXButton', label: 'Allow' },
  ],
  texts: ['Yesterday', 'You asked about the weather.', 'Muse wants to publish 2 answer files to the Roamies_hub repository.', 'Perform this action on your GitHub account'],
  elsewhere: ['An older message, scrolled away'],
};
const parts = windowParts(realRead);
assert.ok(parts.texts.includes('An older message, scrolled away'), 'scrolled-out text is kept as text');
const realCard = findCard(parts.lines, parts.texts);
assert.ok(realCard, 'a card is found in a realistic read');
assert.match(realCard.summary, /publish 2 answer files/, 'the summary is the card’s own words, not neighbouring controls');
const churned = windowParts({ ...realRead, controls: [{ role: 'AXButton', label: 'New conversation (2)' }, ...realRead.controls.slice(1)], texts: realRead.texts.map((t) => t.replace('2 answer', '3 answer')) });
assert.equal(findCard(churned.lines, churned.texts).fp, realCard.fp, 'sidebar churn and digit changes keep the fingerprint');
const otherCard = windowParts({ ...realRead, texts: [...realRead.texts.slice(0, 2), 'Muse wants to delete a file from the Roamies_hub repository.', realRead.texts[3]] });
assert.notEqual(findCard(otherCard.lines, otherCard.texts).fp, realCard.fp, 'a different request fingerprints differently');

// --- Pairing: the closest allow/deny pair wins, so a stray Yes/Cancel elsewhere can't hide a card.
const stray = ['button: Yes', ...Array(20).fill('filler'), 'button: Cancel', 'Muse wants to write a file', 'button: Don’t allow', 'button: Allow'];
assert.ok(findCard(stray), 'the real pair is found past a stray far-apart pair');
assert.ok(findCard(['Run this command?', 'button: Yes', 'button: Cancel']), 'Yes/Cancel is a card too');
assert.ok(findCard(['Do it?', 'button: Don’t allow', 'button: Allow (⌘↩)']), 'a shortcut hint in the label still counts');
assert.ok(findCard(['Do it?', 'button: Don’t allow', 'button: Allow always']), 'an always-allow card is still detected');

// --- The reminder: a told card still on screen is offered again after remindMs, and an unseen card
// is let go after unseenDropMs (fake clock).
let t = 1_000_000;
let script2 = [];
const watch2 = createCardWatch({ read: async () => script2.shift(), intervalMs: 60_000, remindMs: 1_000, unseenDropMs: 5_000, now: () => t });
script2 = [cardLines];
await watch2.poll();
assert.equal(watch2.news().length, 1, 'a fresh card is news');
watch2.markTold([watch2.news()[0].id]);
assert.deepEqual(watch2.news(), [], 'just told, not offered again');
t += 1_001;
assert.equal(watch2.news().length, 1, 'still on screen after the reminder gap: offered again');
watch2.markTold([watch2.news()[0].id]);
script2 = [undefined];
await watch2.poll();
assert.ok(watch2.current(), 'a brief unseen spell keeps the card');
t += 5_001;
script2 = [undefined];
await watch2.poll();
assert.equal(watch2.current(), null, 'unseen past the drop window: the card is let go');
script2 = [{ lines: cardLines, texts: [] }];
await watch2.poll();
assert.equal(watch2.news().length, 1, 'a {lines, texts} read works, and the returned card announces afresh');

console.log('cardwatch.test.mjs: all assertions passed');
