import assert from 'node:assert/strict';
import { QwenVoice, qwenAccount, plain, speechRequest, setQwenUsageSink, QWEN_API, QWEN_TTS_URL, QWEN_DEFAULT_VOICE, QWEN_LOOK_VOICES, QWEN_MODEL, QWEN_VOICES } from '../qwen.mjs';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
// One audio frame, as Model Studio sends it (checked against the HTTP API docs).
const audio = (bytes) => `data: ${JSON.stringify({ output: { audio: { data: b64(bytes) }, type: 'sentence-synthesis' } })}\n\n`;
const DONE = `data: ${JSON.stringify({ output: { audio: {}, finish_reason: 'stop', type: 'sentence-end' } })}\n\n`;

// A streamed response body the test feeds by hand.
class Body {
  constructor() { this.parts = []; this.over = false; this.wake = null; }
  push(s) { this.parts.push(Buffer.from(s)); this.wake?.(); }
  close() { this.over = true; this.wake?.(); }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.parts.length) yield this.parts.shift();
      if (this.over) return;
      await new Promise((r) => { this.wake = r; });
    }
  }
}
// A fake fetch: every call gets its own Body (or the response `answer` gives), and is kept for the test to read.
const run = (opts = {}, answer = null) => {
  const got = { audio: [], ended: 0, errors: [] }, calls = [];
  const fetchImpl = async (url, init) => {
    const call = { url, init, sent: JSON.parse(init.body), body: new Body() };
    calls.push(call);
    return answer?.(call) ?? { ok: true, status: 200, body: call.body };
  };
  const v = new QwenVoice({ key: 'sk-test', voice: 'longanhuan_v3.1', fetchImpl, onAudio: (a) => got.audio.push([...a]), onEnd: () => got.ended++, onError: (e) => got.errors.push(e), ...opts });
  return { v, got, calls };
};

// The voices: four of them, no doubles, the default among them.
assert.equal(QWEN_VOICES.length, 4);
assert.equal(new Set(QWEN_VOICES.map((x) => x.id)).size, 4);
assert.ok(QWEN_VOICES.some((x) => x.id === QWEN_DEFAULT_VOICE));
assert.ok(QWEN_VOICES.every((x) => x.id && x.style));

// Each look starts on the flagship female voice (the main voice is the same whichever look is on), one of
// Qwen's, until the user picks another for it.
assert.deepEqual(Object.keys(QWEN_LOOK_VOICES), ['classic', 'jarvis', 'glayos', 'ultren', 'anime', 'sarah', 'adrian', 'rita', 'capri', 'nou'], 'the same looks as sidekick.mjs LOOKS');
for (const v of Object.values(QWEN_LOOK_VOICES)) assert.equal(v, QWEN_DEFAULT_VOICE);

// Fish voice cues never reach Qwen; the first mood becomes the instruction, sounds are dropped.
assert.deepEqual(plain('[warm] Hello there.'), { text: 'Hello there.', style: 'warm' });
assert.deepEqual(plain('[quietly proud] Done.'), { text: 'Done.', style: 'quietly proud' });
assert.deepEqual(plain('[chuckling] Ha, [emphasis] yes.'), { text: 'Ha, yes.', style: null }, 'a sound is not a style');
assert.deepEqual(plain('Dear [Landlord Name], hello.'), { text: 'Dear [Landlord Name], hello.', style: null }, "a draft's brackets stay");
assert.deepEqual(plain('[warm]'), { text: '', style: 'warm' });

// The request: the documented shape, PCM at 24 kHz, the sentence's language as a hint.
assert.deepEqual(speechRequest('Hi.', { voice: 'longanhuan_v3.1', style: 'warm', lang: 'en' }), {
  model: QWEN_MODEL,
  input: { text: 'Hi.', voice: 'longanhuan_v3.1', instruction: 'warm', language_hints: ['en'] },
  parameters: { format: 'pcm', sample_rate: 24000 },
});
assert.deepEqual(speechRequest('Hi.'), {
  model: QWEN_MODEL,
  input: { text: 'Hi.', voice: QWEN_DEFAULT_VOICE },
  parameters: { format: 'pcm', sample_rate: 24000 },
}, 'no instruction and no hint when there is neither a cue nor a language');

{ // Each sentence is its own request, started at once; audio comes out in the order said. Characters sent
  // are counted through the usage sink, and each sentence carries its own language hint.
  let counted = 0;
  setQwenUsageSink((n) => { counted += n; });
  const { v, got, calls } = run();
  assert.equal(v.open(), v);
  v.say('[warm] One.'); v.say('二つ目です。');
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, QWEN_TTS_URL);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-test');
  assert.equal(calls[0].init.headers['X-DashScope-SSE'], 'enable');
  assert.equal(calls[0].sent.input.text, 'One.');
  assert.equal(calls[0].sent.input.instruction, 'warm, speaking quickly');
  assert.deepEqual(calls[0].sent.input.language_hints, ['en']);
  assert.equal(calls[1].sent.input.text, '二つ目です。');
  assert.deepEqual(calls[1].sent.input.language_hints, ['ja'], 'a Japanese sentence is hinted as Japanese');
  assert.equal(counted, [...'One.'].length + [...'二つ目です。'].length, 'every character sent is counted');
  calls[1].body.push(audio([7, 8])); await tick();
  assert.deepEqual(got.audio, [], 'the second sentence waits for the first');
  calls[0].body.push(audio([1, 2])); await tick();
  assert.deepEqual(got.audio, [[1, 2]], 'the first one plays as it streams');
  calls[0].body.push(audio([3, 4]) + DONE); calls[0].body.close(); await tick();
  assert.deepEqual(got.audio, [[1, 2], [3, 4], [7, 8]]);
  v.end(); await tick();
  assert.equal(got.ended, 0, 'not over until the last sentence is');
  calls[1].body.push(audio([9, 10])); calls[1].body.close(); await tick();
  assert.deepEqual(got.audio, [[1, 2], [3, 4], [7, 8], [9, 10]]);
  assert.equal(got.ended, 1); assert.equal(got.errors.length, 0);
  setQwenUsageSink(null);
}
{ // Samples split across frames (odd lengths) are carried over.
  const { v, got, calls } = run();
  v.say('Hi.'); await tick();
  calls[0].body.push(audio([1, 2, 3]) + audio([4, 5, 6]));
  calls[0].body.close(); v.end(); await tick();
  assert.deepEqual(got.audio, [[1, 2], [3, 4, 5, 6]]);
  assert.equal(got.ended, 1);
}
{ // Nothing said (or only a cue, or only punctuation): end() reports done without asking Qwen for anything.
  const { v, got, calls } = run();
  v.say(''); v.say('[warm]'); v.say('…'); v.end(); await tick();
  assert.equal(calls.length, 0); assert.equal(got.ended, 1);
}
{ // abort(): silent, and the requests are cancelled.
  const { v, got, calls } = run();
  v.say('Hi.'); await tick();
  calls[0].body.push(audio([1, 2])); await tick();
  v.abort();
  assert.equal(calls[0].init.signal.aborted, true);
  calls[0].body.push(audio([3, 4])); calls[0].body.close(); await tick();
  assert.deepEqual(got.audio, [[1, 2]]); assert.equal(got.ended, 0); assert.equal(got.errors.length, 0);
}
{ // Refused: the reason and the status are carried through.
  const { v, got } = run({}, () => ({ ok: false, status: 401, text: async () => '{"code":"InvalidApiKey","message":"Invalid API-key provided."}' }));
  v.say('Hi.'); await tick();
  assert.equal(got.errors.length, 1);
  assert.match(got.errors[0].message, /Invalid API-key/);
  assert.equal(got.errors[0].status, 401); assert.equal(got.errors[0].heard, false);
}
{ // An error frame in the middle of the stream, after some audio: heard says so.
  const { v, got, calls } = run();
  v.say('Hi.'); await tick();
  calls[0].body.push(audio([1, 2]) + 'data: {"code":"Throttling","message":"Requests rate limit exceeded"}\n\n'); await tick();
  assert.match(got.errors[0].message, /rate limit/); assert.equal(got.errors[0].heard, true);
}
{ // A reply that ends without any audio is a failure, not a silent success.
  const { v, got, calls } = run();
  v.say('Hi.'); v.end(); await tick();
  calls[0].body.push(DONE); calls[0].body.close(); await tick();
  assert.match(got.errors[0].message, /no audio/); assert.equal(got.ended, 0);
}
{ // Nothing arriving: gives up after the timeout.
  const { v, got } = run({ audioTimeout: 20 });
  v.say('Hi.'); await tick(60);
  assert.match(got.errors[0].message, /stopped sending audio/); assert.equal(got.errors[0].heard, false);
}
{ // The network failing.
  const { v, got } = run({}, () => { throw new Error('offline'); });
  v.say('Hi.'); await tick();
  assert.equal(got.errors[0].message, 'offline');
}

// The key check: an auth refusal is the key; anything else that answers counts as good (there's no balance
// to read, and the first reply is the real test); a dead network is the network. Never throws.
const fake = (status) => async (url, init) => { fake.last = { url, init }; return { status, ok: status >= 200 && status < 300 }; };
assert.deepEqual(await qwenAccount('k', { fetchImpl: fake(200) }), { ok: true, credit: null });
assert.equal(fake.last.url, `${QWEN_API}/models`);
assert.equal(fake.last.init.headers.Authorization, 'Bearer k');
for (const s of [401, 403]) assert.deepEqual(await qwenAccount('k', { fetchImpl: fake(s) }), { ok: false, reason: 'key' });
assert.deepEqual(await qwenAccount('k', { fetchImpl: fake(404) }), { ok: true, credit: null }, 'an endpoint that answers at all is not a key problem');
assert.deepEqual(await qwenAccount('k', { fetchImpl: async () => { throw new Error('offline'); } }), { ok: false, reason: 'network' });
console.log('qwen tests passed');
