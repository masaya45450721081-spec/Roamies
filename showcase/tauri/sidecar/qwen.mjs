// Spoken replies through Qwen-Audio TTS (Alibaba Cloud Model Studio, the user's own DashScope key).
// There's no live socket: each sentence is its own streaming request (HTTP with server-sent events), a few
// at a time, and audio is handed on strictly in the order the sentences were said — the same shape as
// GeminiVoice (gemini.mjs), so the speaker can use either. Raw 16-bit mono PCM at 24 kHz comes back as
// base64 in the events when format "pcm" is asked for. The older dashscope-intl domain is used on purpose:
// it needs only the key (a workspace domain would need a workspace id saved too), and Alibaba's docs say
// it stays fully functional.
// Billing is per input character on Plus (output is free), so every request's text is counted through a
// sink the sidekick sets (setQwenUsageSink): replies, probes and the made-up filler lines all count, which
// is what the monthly cap in the speaker is measured against.
import { CUE, VOICE_CUES, stripParenDirections } from './speech.mjs';
import { speechLang } from './lang.mjs';

export const QWEN_API = 'https://dashscope-intl.aliyuncs.com/api/v1';
export const QWEN_TTS_URL = `${QWEN_API}/services/audio/tts/SpeechSynthesizer`;
// Priciest first, like the others: a reply that fails on Plus before any audio is tried again on Flash.
export const QWEN_MODELS = ['qwen-audio-3.1-tts-plus', 'qwen-audio-3.1-tts-flash'];
// The one used unless the user picks the other: Plus, the top of the blind-test rankings (Nov 2026).
export const QWEN_MODEL = 'qwen-audio-3.1-tts-plus';
// The two the user picks between (Settings > Speaking in the panel). Plus is billed per input character
// (USD per 10,000 characters, Singapore list price, Nov 2026); Flash is billed per token instead, so it
// has no per10k — its price line in the panel says so.
export const QWEN_CHOICES = [
  { id: 'qwen-audio-3.1-tts-plus', name: 'Plus', per10k: 0.3 },
  { id: 'qwen-audio-3.1-tts-flash', name: 'Flash', per10k: null },
];
export const QWEN_PER_10K = 0.3; // Plus's price, for the cap's cost hint
export const QWEN_RATE = 24000;
// Left alone it talks slowly; this instruction goes on every sentence, after its mood (Gemini's pace does the same).
export const QWEN_PACE = 'speaking quickly';
// The voices. Plus has only four system voices, all of them Alibaba's Chinese flagship voices but all
// multilingual (Japanese and English included), so one voice covers both languages and a look sounds like
// the same person in either. None of them is a native British English voice: longanhuan is the flagship
// female and the closest there is, so she is every look's default until the user picks another (or a voice
// is cloned for the look). Flash's wider catalogue (with Japanese voices of its own) couldn't be verified
// without a key, so both models offer these four for now.
export const QWEN_VOICES = [
  ['longanhuan_v3.1', 'Female · the flagship multilingual voice'],
  ['longanlingxin_v3.1', 'Female · multilingual'],
  ['longanfengyue_v3.1', 'Female · multilingual'],
  ['xunanchuan_v3.1', 'Male · multilingual'],
].map(([id, style]) => ({ id, style }));
export const QWEN_DEFAULT_VOICE = 'longanhuan_v3.1';
// Each look's own Qwen voice until the user picks another for it: the flagship female for all of them, so
// the main voice is the same whichever look is on (per-look picks are saved over it, as with Gemini).
export const QWEN_LOOK_VOICES = { classic: 'longanhuan_v3.1', jarvis: 'longanhuan_v3.1', glayos: 'longanhuan_v3.1', ultren: 'longanhuan_v3.1', anime: 'longanhuan_v3.1', sarah: 'longanhuan_v3.1', adrian: 'longanhuan_v3.1', rita: 'longanhuan_v3.1', capri: 'longanhuan_v3.1', nou: 'longanhuan_v3.1' };
// Sentences being made at once (Qwen's limit is 180 requests a minute; three at a time is well under it).
const MAX_IN_FLIGHT = 3;

// Every character sent is billed, so what was sent is counted here: the sidekick points this at the monthly
// budget (qwenbudget.mjs). Null in tests that don't care.
let usageSink = null;
export const setQwenUsageSink = (fn) => { usageSink = typeof fn === 'function' ? fn : null; };

// The Fish voice cues ("[warm] Hello") aren't Qwen's syntax: they're taken out, and the first one that's a
// mood or a tone becomes the sentence's instruction (Qwen takes its direction in plain words). Sounds and
// pauses are dropped — Qwen has inline tags of its own, but mapping Fish's onto them is untested, so v1
// leaves them out rather than risk them being read aloud.
const LEAD = /^\s*\[([a-z]+(?:[ ,-]+[a-z]+){0,3})\]\s*/; // a free description at the start ("[quietly proud]")
const NOT_STYLE = new Set([...VOICE_CUES.sounds, ...VOICE_CUES.effects, 'emphasis']);
export function plain(text) {
  let s = stripParenDirections(String(text ?? '')), style = null; // （優しく）-style directions would be read word for word: out
  const cue = (c) => { if (!style && !NOT_STYLE.has(c.toLowerCase())) style = c; return ''; };
  const lead = s.match(LEAD);
  if (lead) { cue(lead[1]); s = s.slice(lead[0].length); }
  s = s.replace(CUE, (m) => cue(m.slice(1, -1))).replace(/\s{2,}/g, ' ').trim();
  return { text: s, style };
}

export const speechRequest = (text, { voice = QWEN_DEFAULT_VOICE, model = QWEN_MODEL, style = null, lang = null } = {}) => ({
  model,
  input: {
    text, voice,
    ...(style ? { instruction: style } : {}),
    ...(lang ? { language_hints: [lang] } : {}),
  },
  parameters: { format: 'pcm', sample_rate: QWEN_RATE },
});

/** Is the key good? Never throws. Same answer shape as fishAccount; Qwen has no balance to read, so any
 *  answer that isn't an auth refusal counts as good (the speaker's first reply is the real test). */
export async function qwenAccount(key, { fetchImpl = fetch, timeout = 6000 } = {}) {
  try {
    const r = await fetchImpl(`${QWEN_API}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeout) });
    if (r.status === 401 || r.status === 403) return { ok: false, reason: 'key' };
    return { ok: true, credit: null };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/**
 * One reply's voice. say() as many times as needed, then end(). abort() stops at once, silently.
 * onAudio(Uint8Array) gets PCM (whole 16-bit samples); onEnd() once after the last audio; onError(err) instead
 * of onEnd when it fails (heard = whether any audio had arrived; status = the HTTP status, if there was one).
 */
export class QwenVoice {
  constructor({ key, voice = QWEN_DEFAULT_VOICE, model = QWEN_MODEL, fetchImpl = fetch, onAudio, onEnd, onError, audioTimeout = 10000, maxInFlight = MAX_IN_FLIGHT }) {
    Object.assign(this, { key, voice, model, fetchImpl, onAudio, onEnd, onError, audioTimeout, maxInFlight });
    this.jobs = []; // one per sentence, in the order said: { text, style, lang, chunks, state: waiting → running → done }
    this.head = 0; // the sentence whose audio is being handed on now
    this.state = 'open'; // open → ending → done
    this.heard = false;
    this.stopper = new AbortController();
  }

  open() { return this; } // nothing to connect ahead of time

  say(text) {
    if (this.state !== 'open') return;
    const p = plain(text);
    if (!/[\p{L}\p{N}]/u.test(p.text)) return; // nothing to say ("…", a lone cue): asking would get no audio and fail the reply
    this.jobs.push({ ...p, lang: speechLang(p.text), chunks: [], state: 'waiting', odd: null, timer: null });
    this.pump();
  }

  end() {
    if (this.state !== 'open') return;
    this.state = 'ending';
    this.drain();
  }

  abort() { this.close(); }

  // Start the sentences that are waiting, up to the limit.
  pump() {
    let running = this.jobs.filter((j) => j.state === 'running').length;
    for (const j of this.jobs) {
      if (running >= this.maxInFlight) break;
      if (j.state === 'waiting') { running++; this.run(j); }
    }
  }

  async run(job) {
    job.state = 'running';
    const arm = () => { clearTimeout(job.timer); job.timer = setTimeout(() => this.fail(new Error('Qwen stopped sending audio')), this.audioTimeout); };
    arm();
    try {
      const req = speechRequest(job.text, { voice: this.voice, model: this.model, style: [job.style, QWEN_PACE].filter(Boolean).join(', '), lang: job.lang });
      usageSink?.([...req.input.text].length); // billed per character sent, this sentence included
      const r = await this.fetchImpl(QWEN_TTS_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', 'X-DashScope-SSE': 'enable' },
        body: JSON.stringify(req), signal: this.stopper.signal,
      });
      if (!r.ok) {
        const said = (await r.text().catch(() => '')).match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1];
        throw Object.assign(new Error(r.status === 429 ? 'Qwen is rate limiting (too many requests just now)' : `Qwen: ${said ?? `error ${r.status}`}`), { status: r.status });
      }
      const text = new TextDecoder();
      let rest = '', got = false;
      const line = (l) => {
        // Server-sent events: only the "data:" lines matter; each carries one JSON frame whose
        // output.audio.data is a base64 PCM chunk, and the last one says finish_reason "stop".
        const s = l.replace(/^data:\s*/, '').trim();
        if (s[0] !== '{') return;
        let m;
        try { m = JSON.parse(s); } catch { return; }
        if (m.code) throw new Error(`Qwen: ${m.message ?? m.code}`);
        const data = m.output?.audio?.data;
        if (!data) return;
        const pcm = this.whole(job, Buffer.from(data, 'base64'));
        if (!pcm.length) return;
        got = true; arm();
        job.chunks.push(pcm);
        this.drain();
      };
      for await (const part of r.body) {
        if (this.state === 'done') return;
        const lines = (rest + text.decode(part, { stream: true })).split('\n');
        rest = lines.pop();
        for (const l of lines) line(l);
      }
      line(rest);
      if (!got) throw new Error('Qwen sent no audio');
    } catch (e) {
      return this.fail(e);
    }
    if (this.state === 'done') return;
    clearTimeout(job.timer);
    job.state = 'done';
    this.pump();
    this.drain();
  }

  // Hand on what's ready, in the order said; a sentence still streaming holds back the ones after it.
  drain() {
    while (this.state !== 'done' && this.head < this.jobs.length) {
      const j = this.jobs[this.head];
      for (const pcm of j.chunks.splice(0)) { this.heard = true; this.onAudio?.(pcm); }
      if (j.state !== 'done') return;
      this.head++;
    }
    if (this.state === 'ending') { this.close(); this.onEnd?.(); }
  }

  // PCM samples are 2 bytes; a chunk can end mid-sample, so carry the odd byte into the sentence's next one.
  whole(job, b) {
    if (job.odd != null) { b = Buffer.concat([Buffer.from([job.odd]), b]); job.odd = null; }
    if (b.length % 2) { job.odd = b[b.length - 1]; b = b.subarray(0, b.length - 1); }
    return b;
  }

  close() {
    if (this.state === 'done') return;
    this.state = 'done';
    for (const j of this.jobs) clearTimeout(j.timer);
    this.stopper.abort();
  }

  fail(err) {
    if (this.state === 'done') return;
    this.close();
    err.heard = this.heard;
    this.onError?.(err);
  }
}
