import assert from 'node:assert/strict';
import { replyLangNote, speechLang } from '../lang.mjs';

// --- The reply-language note (lang.mjs): one of their messages carries a note so the answer comes back in
// the language they just used. Japanese (kana or kanji) asks for Japanese, Latin letters for English, a
// mixed message leans Japanese, and one with no letters gets no note at all.
assert.equal(replyLangNote('明日の天気を教えて'), '(This message is in Japanese — reply in Japanese.)');
assert.equal(replyLangNote('今日はいい天気ですね。'), '(This message is in Japanese — reply in Japanese.)');
assert.equal(replyLangNote('日本'), '(This message is in Japanese — reply in Japanese.)', 'kanji alone is Japanese');
assert.equal(replyLangNote('このアプリはRoamiesです。'), '(This message is in Japanese — reply in Japanese.)', 'mixed leans Japanese');
assert.equal(replyLangNote('What is the weather tomorrow?'), '(This message is in English — reply in English.)');
assert.equal(replyLangNote('Okay.'), '(This message is in English — reply in English.)');
assert.equal(replyLangNote('…'), '', 'punctuation alone has no language, so no note');
assert.equal(replyLangNote('123'), '');
assert.equal(replyLangNote(''), '');
assert.equal(replyLangNote(null), '');
assert.equal(replyLangNote(undefined), '');

// speechLang itself is covered in macvoice.test.mjs; one cross-check that the note follows it.
assert.equal(speechLang('うん。'), 'ja');
assert.equal(replyLangNote('うん。'), '(This message is in Japanese — reply in Japanese.)');

console.log('lang.test.mjs: all assertions passed');
