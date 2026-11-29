// The wake word's name, chosen by the user ("Hey Jarvis"). The voice helper (voice/main.swift, WakeWord.setName) applies
// the same rule; this one turns a typed name into one to save, or says why not, before it gets that far.
export const DEFAULT_WAKE_NAME = 'Roamies';
// Words people say all the time: as a wake name, "Hey there"-style chatter would wake Roamies.
const COMMON = new Set(['hello', 'there', 'okay', 'yeah', 'thanks', 'sorry', 'right', 'what', 'this', 'that', 'with', 'have',
  'just', 'like', 'about', 'would', 'could', 'really', 'maybe', 'guys', 'everyone', 'everybody', 'buddy', 'listen', 'look',
  'siri', 'alexa', 'google']);

// Looks whose character answers to its own name after "Hey" when the user hasn't picked a wake name of
// their own: Nou is a name of its own, not a Roamie. (Look id → the name, as it's saved and shown.)
export const LOOK_WAKE_NAMES = { nou: 'Nou' };

// How the recogniser writes a name when it hears it. "Nou" is pronounced almost exactly like the English
// "new", so a transcript comes back "new" (or "noo" / "nu"), and a Japanese transcript writes ヌー (or
// ニュー, the "new" reading). Those spellings count as the name itself, here and in the voice helpers
// (voice/main.swift WakeWord.aliases, voice-win/src/wake.rs ALIASES — keep the three in step).
export const WAKE_ALIASES = { nou: ['new', 'noo', 'nu', 'ヌー', 'ニュー'] };
export const wakeAliases = (name) => WAKE_ALIASES[String(name ?? '').toLowerCase()] ?? [];
// The canonical name a spelling belongs to ("ヌー" typed in the panel means Nou), or null.
const aliasOf = (word) => {
  const w = String(word ?? '').toLowerCase();
  if (WAKE_ALIASES[w]) return w;
  return Object.keys(WAKE_ALIASES).find((k) => WAKE_ALIASES[k].includes(w)) ?? null;
};

// The greetings that can open the phrase. The Japanese two are for a Japanese transcript ("ヘイ ヌー",
// "ねえ ヌー"); they never open an English sentence, so they cost nothing there. The helpers have the same set.
export const WAKE_GREETINGS = ['hey', 'hi', 'hay', 'heya', 'hiya', 'ヘイ', 'ねえ'];
const GREETINGS_JA = ['ヘイ', 'ねえ'];

/** Typed text → { ok: true, name } (name '' means back to Roamies) or { ok: false, why }. */
export function cleanWakeName(raw) {
  const t = String(raw ?? '').trim().replace(/^(hey|hi)[\s,]+/i, '');
  if (!t || /^roamies?$/i.test(t)) return { ok: true, name: '' };
  if (/\s/.test(t)) return { ok: false, why: 'Just one word, please, like Jarvis.' };
  const w = t.replace(/[^\p{L}]/gu, '');
  if (w.length !== t.length) return { ok: false, why: 'Letters only, please.' };
  // A name with known recogniser spellings is taken even when it's short ("Nou" is three letters, but
  // it's never confused with chatter the way "Bob" would be: only its own spellings wake it).
  const canon = aliasOf(w);
  if (canon) return { ok: true, name: canon[0].toUpperCase() + canon.slice(1) };
  if (w.length < 4) return { ok: false, why: 'At least 4 letters, so it isn\'t heard by mistake.' };
  if (w.length > 20) return { ok: false, why: 'That\'s a bit long. 20 letters at most.' };
  if (COMMON.has(w.toLowerCase())) return { ok: false, why: `"${w}" comes up in everyday talk (or wakes another assistant), so I'd wake by mistake. Pick a name.` };
  return { ok: true, name: w[0].toUpperCase() + w.slice(1).toLowerCase() };
}

/** The name after "Hey", as shown: the user's own, else the look's own, else Roamies. */
export const wakeName = (config) => config?.wakeName || LOOK_WAKE_NAMES[config?.look] || DEFAULT_WAKE_NAME;
/** What the voice helper is told ('' keeps its built-in Roamies): the user's own name, else the look's. */
export const wakeNameSent = (config) => config?.wakeName || LOOK_WAKE_NAMES[config?.look] || '';

// ---------- the phrase itself ----------
// The rule the voice helpers apply to a transcript (voice/main.swift WakeWord.scan, voice-win/src/wake.rs
// WakeWord::scan — this is the same matcher in JavaScript, so the rule is testable here): a greeting, then
// the name, at the start of something said (the text's start, up to two stray words in, or after a sentence
// end). The greeting is what keeps the name alone — and ordinary sentences that merely contain a spelling
// like "new" — from ever waking it.

const edits = (a, b) => {
  const x = [...a], y = [...b];
  if (!x.length || !y.length) return Math.max(x.length, y.length);
  let prev = [...Array(y.length + 1).keys()], cur = [...prev];
  for (let i = 1; i <= x.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[y.length];
};

/** Lowercased words without apostrophes ("Roamie's" → "roamies"), with where each sits in the text. */
export function wakeTokens(text) {
  const s = String(text ?? ''), out = [];
  let start = -1;
  const push = (a, b) => { const w = s.slice(a, b).toLowerCase().replace(/['’]/g, ''); if (w) out.push({ word: w, start: a, end: b }); };
  for (let i = 0; i <= s.length; i++) {
    const c = i < s.length ? s[i] : '';
    const inWord = /[\p{L}\p{N}]/u.test(c) || ((c === "'" || c === '’') && start >= 0);
    if (inWord) { if (start < 0) start = i; }
    else if (start >= 0) { push(start, i); start = -1; }
  }
  return out;
}

/**
 * What was said after the wake phrase ("" if nothing yet), or null when the phrase isn't there.
 * `name` is the wake name as saved ("Nou", "Jarvis"); '' or Roamies gets the default's own tuned rule.
 */
export function matchWakePhrase(text, name = '') {
  const s = String(text ?? '');
  const custom = String(name ?? '').toLowerCase().replace(/[^\p{L}]/gu, '');
  const isDefault = !custom || custom === 'roamies' || custom === 'roamie';
  const names = isDefault ? ['roamies', 'roamie'] : [custom, ...wakeAliases(custom)];
  // Edits allowed for the word after the greeting (one fewer for two words joined). A short name of the
  // user's own must be heard exactly ("Nova" mustn't take "Nora"); its known spellings are in `names`,
  // so they still match at zero edits.
  const allowed = isDefault ? 2 : custom.length >= 8 ? 2 : custom.length >= 6 ? 1 : 0;
  const plausible = (heard) => names.includes(heard) || (isDefault
    ? heard.startsWith('r') && heard.includes('m') && heard.length >= 5
    : heard[0] === names[0][0] && heard.length >= names[0].length - 1);
  const distance = (word) => Math.min(...names.map((n) => edits(word, n)));
  const words = wakeTokens(s);
  const rest = (end) => s.slice(end).replace(/^[^\p{L}\p{N}]+/u, '').trim();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const before = s.slice(i === 0 ? 0 : words[i - 1].end, w.start);
    // Up to two stray words may come first ("um", "okay", a cough heard as "the"); live text rarely has a full stop.
    const atStart = i <= 2 || /[.?!。]/.test(before);
    // A Japanese transcript writes the phrase as one word ("ヘイヌー", "ねえヌー"): no spaces to split on.
    for (const g of GREETINGS_JA) {
      if (w.word.startsWith(g) && names.includes(w.word.slice(g.length))) {
        if (atStart) return rest(w.end);
      }
    }
    if (!WAKE_GREETINGS.includes(w.word) || i + 1 >= words.length) continue;
    // Only spaces or a comma between greeting and name ("Hey, Roamies"; "ヘイ、ヌー").
    if (![...s.slice(w.end, words[i + 1].start)].every((c) => c === ' ' || c === ',' || c === '、' || c === '，')) continue;
    const candidates = [[words[i + 1].word, words[i + 1].end, allowed]];
    // Split in two ("Roam ies"): joined, it must be a closer match.
    if (i + 2 < words.length) candidates.push([words[i + 1].word + words[i + 2].word, words[i + 2].end, allowed - 1]);
    for (const [heard, end, ok] of candidates) {
      if (distance(heard) <= ok && plausible(heard) && atStart) return rest(end);
    }
  }
  return null;
}
