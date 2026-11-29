import assert from 'node:assert/strict';
import { MacVoice, MAC_RATE, parseVoiceList, pickMacVoice, plain } from '../macvoice.mjs';
import { speechLang } from '../lang.mjs';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

// --- The language of a sentence (lang.mjs): kana or kanji makes it Japanese, Latin letters English, a
// mixed sentence leans Japanese, and one with no letters says nothing either way.
assert.equal(speechLang('こんにちは、元気ですか？'), 'ja');
assert.equal(speechLang('今日はいい天気ですね。'), 'ja');
assert.equal(speechLang('日本'), 'ja', 'kanji alone is Japanese');
assert.equal(speechLang('Hello there.'), 'en');
assert.equal(speechLang('This app is Roamies.'), 'en');
assert.equal(speechLang('このアプリはRoamiesです。'), 'ja', 'mixed leans Japanese');
assert.equal(speechLang('OK、わかった。'), 'ja', 'an English word inside a Japanese sentence stays Japanese');
assert.equal(speechLang('Okay.'), 'en', 'a short English filler is English');
assert.equal(speechLang('うん。'), 'ja', 'a short Japanese filler is Japanese');
assert.equal(speechLang('はい'), 'ja');
assert.equal(speechLang('…'), null, 'punctuation alone has no language');
assert.equal(speechLang('123'), null);
assert.equal(speechLang(''), null);
assert.equal(speechLang('[warm] Hello.'), 'en', 'voice cues are not spoken, so they do not count');
assert.equal(speechLang('[warm] こんにちは。'), 'ja');

// --- The Mac's voice list and the pick for a language.
assert.deepEqual(parseVoiceList('Kyoko               ja_JP    # こんにちは\nOtoya               ja_JP    # こんにちは\nSerena              en-GB    # Hello\n'), ['Kyoko', 'Otoya', 'Serena']);
assert.deepEqual(parseVoiceList(''), []);
assert.equal(pickMacVoice(['Kyoko', 'Otoya', 'Serena', 'Kate'], 'en', 'Serena'), 'Serena');
assert.equal(pickMacVoice(['Kyoko', 'Otoya', 'Kate'], 'en', 'Serena'), 'Kate', 'no Serena: the other British woman');
assert.equal(pickMacVoice(['Kyoko', 'Samantha'], 'en', 'Serena'), 'Samantha', 'no British voice: any English voice');
assert.equal(pickMacVoice([], 'en', 'Serena'), null, 'nothing known: say uses its own default');
assert.equal(pickMacVoice(['Kyoko', 'Otoya'], 'ja', 'Kyoko'), 'Kyoko');
assert.equal(pickMacVoice(['Otoya'], 'ja', 'Kyoko'), 'Otoya', 'the pick missing: the other Japanese voice');
assert.equal(pickMacVoice(['Serena'], 'ja', 'Kyoko'), null, 'no Japanese voice installed: the default reads it');

// Voice cues would be read out by `say`: they're taken out.
assert.equal(plain('[warm] Hello [laughing] there.'), 'Hello there.');

// --- MacVoice with a stub renderer: each sentence is rendered in the voice for its language, in order.
const runMac = (opts = {}) => {
  const got = { audio: [], ended: 0, errors: [] }, renders = [];
  const render = ({ text, voice }) => {
    renders.push({ text, voice });
    return { promise: Promise.resolve(Buffer.from([1, 0, 2, 0])), kill: () => { renders.at(-1).killed = true; } };
  };
  const v = new MacVoice({ picks: { ja: 'Kyoko', en: 'Serena' }, available: ['Kyoko', 'Otoya', 'Serena', 'Kate', 'Samantha'], render, platform: 'darwin',
    onAudio: (pcm, rate) => got.audio.push({ pcm: [...pcm], rate }), onEnd: () => got.ended++, onError: (e) => got.errors.push(e), ...opts });
  return { v, got, renders };
};
{ // Japanese in Kyoko, English in Serena (British), in the order said; a letterless sentence keeps the language.
  const { v, got, renders } = runMac();
  v.say('こんにちは。'); v.say('Hello there.'); v.say('123'); v.say('またね。');
  v.end(); await tick(30);
  assert.deepEqual(renders.map((r) => [r.text, r.voice]), [['こんにちは。', 'Kyoko'], ['Hello there.', 'Serena'], ['123', 'Serena'], ['またね。', 'Kyoko']], 'a numbers-only sentence keeps the language of the one before it');
  assert.equal(got.audio.length, 4);
  assert.ok(got.audio.every((a) => a.rate === MAC_RATE && a.pcm.length === 4));
  assert.equal(got.ended, 1); assert.equal(got.errors.length, 0);
}
{ // No Serena on this Mac: Kate reads the English.
  const { v, renders } = runMac({ available: ['Kyoko', 'Kate'] });
  v.say('Hello.'); v.end(); await tick(30);
  assert.deepEqual(renders.map((r) => r.voice), ['Kate']);
}
{ // A male Japanese pick is honoured (a look can be given Otoya).
  const { v, renders } = runMac({ picks: { ja: 'Otoya', en: 'Serena' } });
  v.say('こんにちは。'); v.end(); await tick(30);
  assert.deepEqual(renders.map((r) => r.voice), ['Otoya']);
}
{ // Nothing said: end() reports done without rendering anything.
  const { v, got, renders } = runMac();
  v.say(''); v.say('[warm]'); v.say('…'); v.end(); await tick(30);
  assert.equal(renders.length, 0); assert.equal(got.ended, 1);
}
{ // Off a Mac it can't speak at all: one clear failure, nothing rendered.
  const { v, got, renders } = runMac({ platform: 'linux' });
  v.say('Hello.'); v.end(); await tick(30);
  assert.equal(renders.length, 0);
  assert.equal(got.errors.length, 1); assert.equal(got.errors[0].reason, 'unavailable'); assert.equal(got.errors[0].heard, false);
  assert.equal(got.ended, 0);
}
{ // A render that fails: reported once, with what went wrong.
  const render = () => ({ promise: Promise.reject(new Error('say died')), kill: () => {} });
  const { v, got } = runMac({ render });
  v.say('Hello.'); v.end(); await tick(30);
  assert.equal(got.errors.length, 1); assert.equal(got.errors[0].reason, 'error'); assert.match(got.errors[0].message, /say died/);
}
{ // abort() mid-render: silent — no end, no error, and the render is killed.
  let killed = false;
  const render = () => ({ promise: new Promise(() => {}), kill: () => { killed = true; } });
  const { v, got } = runMac({ render });
  v.say('Hello.'); await tick(20);
  v.abort(); await tick(20);
  assert.equal(killed, true);
  assert.equal(got.ended, 0); assert.equal(got.errors.length, 0);
}
{ // A render that never finishes: the sentence timeout stops it.
  const render = () => ({ promise: new Promise(() => {}), kill: () => {} });
  const { v, got } = runMac({ render, sentenceTimeout: 20 });
  v.say('Hello.'); await tick(80);
  assert.equal(got.errors.length, 1); assert.equal(got.errors[0].reason, 'timeout');
}
console.log('macvoice tests passed');
