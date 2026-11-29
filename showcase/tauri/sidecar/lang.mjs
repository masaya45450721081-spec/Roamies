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

// The note that rides on one of their messages so the reply comes back in the language they just used.
// The persona prompt is written in English, so without this the model drifts into English even when they
// spoke Japanese. A message with no letters in it says nothing either way — no note, and the conversation
// keeps whatever language it was already in.
export function replyLangNote(text) {
  const lang = speechLang(text);
  if (lang === 'ja') return '(This message is in Japanese — reply in Japanese.)';
  if (lang === 'en') return '(This message is in English — reply in English.)';
  return '';
}
