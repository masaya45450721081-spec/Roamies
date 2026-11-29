// The wake word's name: what can be saved, and why not. Plus the phrase itself: which transcripts wake it.
// Run: npm test
import assert from 'node:assert/strict';
import { cleanWakeName, matchWakePhrase, wakeName, wakeNameSent } from '../wakename.mjs';

assert.deepEqual(cleanWakeName('Jarvis'), { ok: true, name: 'Jarvis' });
assert.deepEqual(cleanWakeName('  jarvis '), { ok: true, name: 'Jarvis' });
assert.deepEqual(cleanWakeName('Hey Jarvis'), { ok: true, name: 'Jarvis' }, 'the greeting is dropped');
assert.deepEqual(cleanWakeName('hi, NOVA'), { ok: true, name: 'Nova' });
assert.equal(cleanWakeName('Zoë').ok, false, 'under 4 letters');
assert.deepEqual(cleanWakeName('Chloë'), { ok: true, name: 'Chloë' }, 'letters beyond English');
assert.deepEqual(cleanWakeName(''), { ok: true, name: '' }, 'empty: back to Roamies');
assert.deepEqual(cleanWakeName('Roamies'), { ok: true, name: '' });
assert.deepEqual(cleanWakeName('roamie'), { ok: true, name: '' });
for (const bad of ['Bob', 'Mr Jarvis', 'R2D2', 'Jar-vis', 'okay', 'Alexa', 'x'.repeat(21)]) {
  const r = cleanWakeName(bad);
  assert.equal(r.ok, false, `${bad} is refused`);
  assert.ok(r.why.length > 5, 'with a reason');
}
assert.equal(wakeName({}), 'Roamies');
assert.equal(wakeName({ wakeName: 'Jarvis' }), 'Jarvis');

// Nou: the look's own name wakes it when no name of the user's own is set; theirs wins when set.
assert.equal(wakeName({ look: 'nou' }), 'Nou');
assert.equal(wakeName({ look: 'nou', wakeName: 'Jarvis' }), 'Jarvis');
assert.equal(wakeName({ look: 'capri' }), 'Roamies', 'other looks keep the default');
assert.equal(wakeNameSent({}), '');
assert.equal(wakeNameSent({ look: 'nou' }), 'Nou');
assert.equal(wakeNameSent({ look: 'nou', wakeName: 'Jarvis' }), 'Jarvis');
// "Nou" is only three letters, but it has known recogniser spellings, so it can be picked; so can ヌー.
assert.deepEqual(cleanWakeName('Nou'), { ok: true, name: 'Nou' });
assert.deepEqual(cleanWakeName('ヌー'), { ok: true, name: 'Nou' });
assert.deepEqual(cleanWakeName('Hey Nou'), { ok: true, name: 'Nou' });

// The phrase with Nou: what the recogniser really writes for "Hey ヌー" must wake it. ヌー sounds like the
// English "new", so the spellings are the name; the greeting + opening position is what keeps ordinary
// sentences containing "new" from waking it.
const nou = (t) => matchWakePhrase(t, 'Nou');
assert.equal(nou('Hey Nou'), '');
assert.equal(nou('Hey Nou, what time is it?'), 'what time is it?');
assert.equal(nou('Hey new, what time is it?'), 'what time is it?', 'the recogniser writes "new"');
assert.equal(nou('hey new open Mail'), 'open Mail');
assert.equal(nou('Hey noo, play some music'), 'play some music');
assert.equal(nou('Hey nu'), '');
assert.equal(nou('ヘイ ヌー'), '');
assert.equal(nou('ヘイ、ヌー、おはよう'), 'おはよう');
assert.equal(nou('ねえ ヌー、音楽をかけて'), '音楽をかけて');
assert.equal(nou('ヘイヌー'), '', 'a Japanese transcript writes it as one word');
assert.equal(nou('ねえヌー、聞いて'), '聞いて');
assert.equal(nou('ヘイ ニュー'), '', 'the "new" reading in katakana');
for (const t of [
  'I bought a new phone', // "new" in a sentence, no greeting: never a wake
  'This new one is better',
  'New York is big',
  'Tell me the news',
  'Hey news', // a longer word that starts like a spelling isn't one
  'Hey newt',
  'Hey Noah', // close, but not a spelling and not within the edits a short name allows
  'Hey Nora',
  'Nou is great', // the name alone, no greeting
  'Hey Roamies', // another name's phrase isn't Nou's
  'Hey there',
  'Hey',
  '',
]) assert.equal(nou(t), null, `doesn't wake: ${t}`);

// The default and a longer name of the user's own keep their tuned rules (mirrors the helpers' cases).
assert.equal(matchWakePhrase('Hey Roamies, open Safari.'), 'open Safari.');
assert.equal(matchWakePhrase('Hey Romies'), '', 'near-misses of Roamies count');
assert.equal(matchWakePhrase('Hey Roamies'), '');
assert.equal(matchWakePhrase('I told him hey Roamies'), null, 'not at the start of something said');
assert.equal(matchWakePhrase('Hey Jarvis, open Safari.', 'Jarvis'), 'open Safari.');
assert.equal(matchWakePhrase('Hey Jervis, open Notes', 'Jarvis'), 'open Notes', 'six letters allow one edit');
assert.equal(matchWakePhrase('Hey Travis', 'Jarvis'), null);
assert.equal(matchWakePhrase('Hey Nora', 'Nova'), null, 'a short name must be heard exactly');
console.log('wake name tests: passed');
