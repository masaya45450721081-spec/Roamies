// Spoken replies through the Mac's own speech (the `say` command): no key, no network, nothing leaves the
// computer, and it renders far faster than VoiceStudio's engines, so a sentence is ready almost at once.
// One `say` can't do two languages: each built-in voice speaks one. So the voice is picked per sentence by
// its language (lang.mjs): Japanese in a Japanese voice, English in an English one — the same person as
// far as the picks allow (female in both, by default).
// - `say` renders a sentence to a WAVE file of 16-bit PCM at 24 kHz (--file-format=WAVE,
//   --data-format=LEI16@24000); the PCM is lifted out of the RIFF container (extractWavPcm) and handed
//   on in pieces, so the overlay plays it exactly like a streamed service's audio. `say` will not
//   write a file whose format it cannot infer: an early version rendered to a ".raw" temp file and
//   every render failed with "Opening output file failed: fmt?" (field-verified on Yasuhara's Mac,
//   2026-11-29), while the WAVE shape was confirmed there the same day — RIFF header, mono PCM at
//   24000 Hz, byte rate 48000.
// - The command layer is kept to two small functions (listVoices, renderSay), both replaceable, so the
//   rest is testable off a Mac.
// Voice names are never taken from the reply text: a sentence's language only ever chooses between the
// fixed picks below, and a pick is used only when `say -v ?` says the voice is really installed.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { speechLang } from './lang.mjs';
import { stripDirections } from './speech.mjs';

export const MAC_RATE = 24000;
// The picks the panel offers, per language. English is British first (Yasuhara's choice for the main
// voice): Serena, then Kate — both en-GB women. Japanese is Kyoko (female) or Otoya (male).
export const MAC_VOICES = {
  ja: [{ id: 'Kyoko', name: 'Kyoko · 女性' }, { id: 'Otoya', name: 'Otoya · 男性' }],
  en: [{ id: 'Serena', name: 'Serena · British English' }, { id: 'Kate', name: 'Kate · British English' }, { id: 'Samantha', name: 'Samantha · American English' }],
};
// The default picks: Kyoko for Japanese, Serena for English (Kate when there's no Serena).
export const MAC_DEFAULT_PICKS = { ja: 'Kyoko', en: 'Serena' };
// English fallbacks after the pick, in order: the other British woman, then any English voice will do.
const EN_FALLBACKS = ['Serena', 'Kate', 'Samantha'];
// Silence allowed while a sentence renders. `say` is quick; this only bites on a first-ever voice download.
export const SENTENCE_TIMEOUT = 30_000;

// What the user reads when it isn't working, by reason.
export const MAC_MESSAGES = {
  unavailable: "The Mac's speech isn't available on this computer",
  timeout: 'The Mac’s speech took too long to answer.',
  error: 'The Mac’s speech ran into a problem',
};

const fail = (reason, detail, heard) => {
  const msg = MAC_MESSAGES[reason] ?? MAC_MESSAGES.error;
  const e = new Error(reason === 'error' && detail ? `${msg}: ${String(detail).slice(0, 200)}` : /[.!?]$/.test(msg) ? msg : `${msg}.`);
  e.reason = reason; e.heard = heard;
  return e;
};

/** The voice for one language: the pick when it's installed, else the fallbacks, else null (say's own default). Pure. */
export function pickMacVoice(available, lang, pick) {
  const names = new Set(available ?? []);
  if (lang === 'ja') {
    for (const v of [pick, 'Kyoko', 'Otoya']) if (v && names.has(v)) return v;
    return null;
  }
  for (const v of [pick, ...EN_FALLBACKS]) if (v && names.has(v)) return v;
  return null;
}

/** `say -v ?` output → the voice names in it. Pure. Lines look like "Kyoko               ja_JP    # …". */
export const parseVoiceList = (out) => String(out ?? '').split('\n').map((l) => l.trim().match(/^(.+?)\s{2,}\S+/)?.[1]?.trim()).filter(Boolean);

/** The installed voices' names, asked once. Never throws (an empty list just means the default voice). */
export function listVoices({ run = runSay } = {}) {
  return run(['-v', '?']).then((out) => parseVoiceList(out)).catch(() => []);
}

/** Runs `say` and collects its stdout (for the voice list). The command layer: fixed program, no shell. */
export function runSay(args, { exec = execFile } = {}) {
  return new Promise((resolve, reject) => {
    exec('say', args, { maxBuffer: 1 << 20 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

/**
 * The PCM payload of a WAVE file: checks the RIFF/WAVE magic, walks the subchunks (an odd-sized
 * chunk is followed by one padding byte) and returns the `data` chunk's bytes. Anything else throws —
 * a container must never be handed on as if it were PCM. Pure.
 */
export function extractWavPcm(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? []);
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('say did not write a WAVE file');
  }
  for (let at = 12; at + 8 <= b.length;) {
    const size = b.readUInt32LE(at + 4);
    if (b.toString('latin1', at, at + 4) === 'data') return b.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error('the WAVE file has no audio data');
}

/**
 * Renders one sentence to raw PCM with `say`. Returns { promise, kill }: the promise settles with a Buffer
 * of 16-bit mono PCM at MAC_RATE; kill() stops the render. `say` writes a WAVE file — it refuses a file
 * whose format it cannot infer from the name (see the header note) — and the PCM is extracted from the
 * container on read-back.
 */
export function renderSay({ text, voice = null, exec = execFile, dir = os.tmpdir(), seq = 0 } = {}) {
  const file = path.join(dir, `roamies-say-${process.pid}-${seq}.wav`);
  const args = [...(voice ? ['-v', voice] : []), '--file-format=WAVE', '-o', file, `--data-format=LEI16@${MAC_RATE}`, '--', text];
  let child = null;
  const promise = (async () => {
    try {
      await new Promise((resolve, reject) => { child = exec('say', args, (err) => (err ? reject(err) : resolve())); });
      return extractWavPcm(await fs.promises.readFile(file));
    } finally {
      fs.promises.unlink(file).catch(() => {});
    }
  })();
  return { promise, kill: () => { try { child?.kill(); } catch { /* already gone */ } } };
}

// Voice cues ([warm], [laughing]) would be read out by `say`: they're taken out, as for VoiceStudio.
// Bracketed delivery directions in （）or () — （優しく）, (gently) — go too (speech.mjs stripDirections):
// `say` would read those aloud word for word.
export const plain = (text) => stripDirections(String(text ?? '')).replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * One reply's voice, the same shape as StudioVoice: say() as many times as needed, then end(); abort()
 * stops at once. Sentences render one at a time, in order. onAudio(Uint8Array, rate) gets whole 16-bit
 * samples; onEnd() after the last audio; onError(err) instead, with err.reason and err.heard.
 * picks: { ja, en } voice names; available: the installed names (asked with listVoices when not given);
 * render: renderSay's stand-in in tests.
 */
export class MacVoice {
  constructor({ picks = MAC_DEFAULT_PICKS, available = null, render = renderSay, onAudio, onEnd, onError, sentenceTimeout = SENTENCE_TIMEOUT, platform = process.platform }) {
    Object.assign(this, { picks, render, onAudio, onEnd, onError, sentenceTimeout, platform });
    this.available = available; // null: not asked yet
    this.queue = []; // { text, lang }
    this.state = 'open'; // open → ending → done
    this.busy = false;
    this.heard = false;
    this.lang = 'en'; // a sentence with no letters keeps the language of the one before it
    this.seq = 0;
    this.current = null; // the render in flight ({ kill })
    this.timer = null;
  }

  open() { return this; } // nothing to connect ahead of time

  say(text) {
    if (this.state !== 'open') return;
    const t = plain(text);
    if (!/[\p{L}\p{N}]/u.test(t)) return; // nothing to say ("…", a lone cue)
    this.queue.push({ text: t, lang: speechLang(t) ?? this.lang });
    if (this.queue.at(-1).lang) this.lang = this.queue.at(-1).lang;
    this.pump();
  }

  end() {
    if (this.state !== 'open') return;
    this.state = 'ending';
    this.pump();
  }

  abort() { this.close(); }

  async pump() {
    if (this.busy || this.state === 'done') return;
    const job = this.queue.shift();
    if (!job) { if (this.state === 'ending') { this.close(); this.onEnd?.(); } return; }
    this.busy = true;
    try {
      if (this.platform !== 'darwin') throw fail('unavailable', null, this.heard);
      if (!this.available) this.available = await listVoices();
      if (this.state === 'done') return;
      const voice = pickMacVoice(this.available, job.lang, job.lang === 'ja' ? this.picks.ja : this.picks.en);
      const r = this.render({ text: job.text, voice, seq: this.seq++ });
      this.current = r;
      const pcm = await Promise.race([
        r.promise,
        new Promise((_, reject) => { this.timer = setTimeout(() => { r.kill?.(); reject(fail('timeout', null, this.heard)); }, this.sentenceTimeout); }),
      ]);
      clearTimeout(this.timer);
      if (this.state === 'done') return;
      // Hand it on in pieces, whole samples only, like a stream arriving.
      for (let at = 0; at + 1 < pcm.length; at += 8192) {
        const chunk = pcm.subarray(at, Math.min(at + 8192, pcm.length - (pcm.length % 2)));
        if (chunk.length) { this.heard = true; this.onAudio?.(chunk, MAC_RATE); }
      }
    } catch (e) {
      clearTimeout(this.timer);
      if (this.state === 'done') return;
      this.close();
      this.onError?.(e?.reason ? e : fail('error', e?.message, this.heard));
      return;
    }
    this.busy = false;
    this.current = null;
    this.pump();
  }

  close() {
    if (this.state === 'done') return;
    this.state = 'done';
    clearTimeout(this.timer);
    this.queue.length = 0;
    this.current?.kill?.();
  }
}
