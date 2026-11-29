// Which language a spoken sentence is in, so a voice that can't do both (the Mac's built-in voices) can be
// swapped per sentence, and one that can (Qwen) can be told. Sentence by sentence is enough: a sentence with
// kana or kanji in it is Japanese, a sentence of Latin letters is English, a mixed one leans Japanese (the
// English in it is usually a name or a loanword), and one with no letters at all (numbers, "…") says nothing
// either way — null, so the caller keeps the language it was already using.
export function speechLang(text) {
  const s = String(text ?? '').replace(/\[[^\]]*\]/g, ' '); // voice cues aren't spoken
  if (/[぀-ヿ]/.test(s)) return 'ja'; // hiragana or katakana
  if (/[一-鿿]/.test(s)) return 'ja'; // kanji
  if (/[A-Za-z]/.test(s)) return 'en';
  return null;
}
