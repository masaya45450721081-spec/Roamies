import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MacVoice, MAC_RATE, extractWavPcm, parseVoiceList, pickMacVoice, plain, renderSay } from '../macvoice.mjs';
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

// --- The WAVE `say` writes, and the PCM lifted out of it. `say` refuses a file whose format it
// cannot infer ("Opening output file failed: fmt?" for a ".raw" name, field-verified 2026-11-29), so
// renderSay names the format and the extension, and extractWavPcm unwraps the container.
const wavChunk = (id, payload) => {
  const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(payload.length, 4);
  return Buffer.concat(payload.length % 2 ? [h, payload, Buffer.alloc(1)] : [h, payload]); // odd sizes are padded
};
const wavFile = (...chunks) => {
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), ...chunks]);
  const h = Buffer.alloc(8); h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(body.length, 4);
  return Buffer.concat([h, body]);
};
const fmtChunk = wavChunk('fmt ', Buffer.alloc(16));
{ // A minimal WAV: only the data chunk's bytes come back.
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0]);
  assert.deepEqual([...extractWavPcm(wavFile(fmtChunk, wavChunk('data', pcm)))], [...pcm]);
}
{ // An odd-sized chunk before `data`: its padding byte is skipped, not read as a chunk header.
  const pcm = Buffer.from([9, 0, 8, 0]);
  const list = wavChunk('LIST', Buffer.from([7, 7, 7]));
  assert.deepEqual([...extractWavPcm(wavFile(fmtChunk, list, wavChunk('data', pcm)))], [...pcm]);
}
{ // Not a WAVE file at all: it throws, so the failure is reported instead of played as noise.
  assert.throws(() => extractWavPcm(Buffer.from('NOPE........')), /WAVE/);
  assert.throws(() => extractWavPcm(Buffer.alloc(0)), /WAVE/);
  assert.throws(() => extractWavPcm(wavFile(fmtChunk)), /no audio data/, 'a RIFF with no data chunk throws too');
}
{ // An empty data chunk is valid: silence, not an error.
  assert.equal(extractWavPcm(wavFile(fmtChunk, wavChunk('data', Buffer.alloc(0)))).length, 0);
}
{ // renderSay itself, with a fake `say` that writes a WAVE file where it was told to: the promise
  // settles with the PCM payload only, the format is named in the arguments, and the file is cleaned up.
  const pcm = Buffer.from([5, 0, 6, 0]);
  let seen = null;
  const exec = (cmd, args, cb) => {
    seen = { cmd, args };
    fs.writeFileSync(args[args.indexOf('-o') + 1], wavFile(fmtChunk, wavChunk('data', pcm)));
    cb(null);
    return { kill: () => {} };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macvoice-test-'));
  const r = renderSay({ text: 'Hello.', voice: 'Serena', exec, dir, seq: 7 });
  assert.deepEqual([...await r.promise], [...pcm]);
  assert.equal(seen.cmd, 'say');
  assert.ok(seen.args.includes('--file-format=WAVE'), 'the file format is named, never inferred');
  assert.ok(seen.args.includes(`--data-format=LEI16@${MAC_RATE}`));
  assert.ok(seen.args.includes('-v') && seen.args.includes('Serena'));
  const out = seen.args[seen.args.indexOf('-o') + 1];
  assert.ok(out.endsWith('.wav'), 'the temp file is a .wav');
  assert.equal(fs.existsSync(out), false, 'the temp file is cleaned up');
  fs.rmdirSync(dir);
}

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
