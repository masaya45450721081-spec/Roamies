import assert from 'node:assert/strict';
import { createCardWatch, findCard, windowLines } from '../cardwatch.mjs';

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

console.log('cardwatch.test.mjs: all assertions passed');
