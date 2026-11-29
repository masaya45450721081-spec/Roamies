// The console window: chat, memory and the work board. It talks to the sidecar exactly as the panel
// and the overlay do — sidecar_send in, and the shell calls window.__console with what the sidecar
// sends ({kind:'state'} for the views' data, {kind:'ui'} with the conversation's own messages: agent
// events, say and ask, mirrored by sidekick's ui()). Typed words go back as a console_say (a request,
// through enqueue) or, while the agent is asking something, as {type:'answer'} — the overlay's path.
// Memory edits are the panel's menu actions ({type:'menu', id}). The work board is read-only.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TAURI = window.__TAURI__?.core?.invoke;
  const invoke = TAURI ?? preview();
  const send = (msg) => invoke('sidecar_send', { msg }).catch(() => {});
  const act = (id) => send({ type: 'menu', id });

  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'on') for (const [ev, f] of Object.entries(v)) n.addEventListener(ev, f);
      else if (k.startsWith('aria-') || k === 'role' || k.startsWith('data-')) n.setAttribute(k, String(v));
      else n[k] = v;
    }
    n.append(...kids.flat().filter((c) => c != null && c !== false));
    return n;
  };
  const ago = (at) => {
    if (!at) return '';
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 45) return 'たった今';
    if (s < 3600) return `${Math.round(s / 60)}分前`;
    if (s < 86400) return `${Math.round(s / 3600)}時間前`;
    return new Date(at).toLocaleDateString('ja-JP', { day: 'numeric', month: 'short' });
  };
  // A destructive row action asks first in place: the first press arms it (for 4 s), the second does it.
  const armed = (label, action, aria) => {
    const b = el('button', { className: 'danger', type: 'button', textContent: label, 'aria-label': aria });
    let on = false, t = 0;
    b.addEventListener('click', () => {
      if (!on) {
        on = true; b.textContent = '確認'; b.classList.add('armed'); b.setAttribute('aria-label', `確認: ${aria}`);
        t = setTimeout(() => { on = false; b.textContent = label; b.classList.remove('armed'); b.setAttribute('aria-label', aria); }, 4000);
        return;
      }
      clearTimeout(t); action();
    });
    return b;
  };

  let state = null, view = 'chat';

  // ---------------------------------------------------------------- views
  function show(name) {
    view = name;
    for (const v of ['chat', 'memory', 'work']) {
      $(`view-${v}`).hidden = v !== name;
      const t = $(`tab-${v}`);
      if (v === name) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    }
    // The board is freshest when it's looked at: opening the view asks for the state again.
    if (name === 'work') send({ type: 'console_open' });
    if (name === 'chat') $('input').focus();
  }
  for (const v of ['chat', 'memory', 'work']) $(`tab-${v}`).addEventListener('click', () => show(v));

  function render() {
    if (!state) return;
    $('title').textContent = state.name;
    $('ver').textContent = `v${state.version}`;
    const s = state.status;
    $('led').className = `led${s.state === 'ready' ? ' on' : s.state === 'busy' ? ' busy' : ''}`;
    $('status').textContent = s.text;
    document.title = state.name;
    memory();
    work();
  }

  // ---------------------------------------------------------------- memory （頭の中）
  function memory() {
    const f = state.facts ?? [];
    $('facts').replaceChildren(...f.map((x) => el('li', {},
      el('span', { className: 'text', dir: 'auto', textContent: x.text }),
      el('span', { className: 'row-btns' }, armed('忘れる', () => act(`forget:${x.id}`), `忘れる: ${x.text}`)))));
    $('facts-empty').hidden = f.length > 0;
    $('facts-foot').replaceChildren(...(f.length
      ? [armed(`全部忘れる（${f.length}件）`, () => act('forgetall:yes'), '覚えていることを全部忘れる')]
      : []));
    const c = state.commitments ?? [];
    $('commits').replaceChildren(...c.map((x) => el('li', {},
      el('span', { className: 'text', dir: 'auto' }, x.text,
        x.when ? el('small', { className: x.overdue ? 'late' : '', textContent: x.overdue ? `期限切れ · ${x.when}` : x.when }) : null),
      el('span', { className: 'row-btns' },
        el('button', { type: 'button', textContent: '完了', 'aria-label': `完了: ${x.text}`, on: { click: () => act(`done:${x.id}`) } }),
        armed('やめる', () => act(`drop:${x.id}`), `やめる: ${x.text}`)))));
    $('commits-empty').hidden = c.length > 0;
  }

  // ---------------------------------------------------------------- work （仕事）
  function work() {
    const w = state.work ?? { waiting: { on: false, ids: [] }, items: [], card: null };
    $('work-dot').hidden = !(w.waiting?.on || w.card);
    const banner = $('card-banner');
    banner.hidden = !w.card;
    if (w.card) $('card-summary').textContent = w.card.summary ?? '';
    const wait = $('waiting');
    if (w.waiting?.on) {
      wait.hidden = false;
      wait.textContent = w.waiting.soft
        ? `Muse の返事はまだ来ていません（${w.waiting.count}件）`
        : `Muse の返事を待っています（${w.waiting.count}件）`;
    } else wait.hidden = true;
    const ids = w.waiting?.ids ?? [];
    $('requests').replaceChildren(...ids.map((id) => el('li', {},
      el('span', { className: 'text', textContent: `req-${id}.md` }),
      el('span', { className: 'when', textContent: w.waiting.since ? `${ago(w.waiting.since)}から` : '' }))));
    $('requests-empty').hidden = ids.length > 0;
    const items = w.items ?? [];
    $('items').replaceChildren(...items.map((x) => el('li', {},
      el('span', { className: 'badge', textContent: x.sub === 'digest' ? 'ダイジェスト' : '回答' }),
      el('span', { className: 'text', dir: 'auto' }, x.outcome || x.name, el('small', { textContent: x.name })),
      x.told ? el('span', { className: 'told', textContent: '伝達済み' }) : null,
      el('span', { className: 'when', textContent: ago(x.at) }))));
    $('items-empty').hidden = items.length > 0;
    $('hub-dir').textContent = w.hubDir ? `ハブ: ${w.hubDir}` : '';
  }
  $('refresh').addEventListener('click', () => send({ type: 'console_open' }));

  // ---------------------------------------------------------------- chat （会話）
  const log = $('log'), input = $('input');
  let bubble = null; // the assistant's message being streamed into
  let askId = null; // the agent is asking: the next send answers it (the overlay's answer path)
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const addMsg = (who, text = '') => {
    const n = el('div', { className: `msg ${who}`, dir: 'auto', textContent: text });
    log.append(n); scroll();
    return n;
  };
  // The streamed words live in their own text node, so a tool line added to the same bubble (a span
  // after it) never swallows them.
  const agentBubble = () => {
    if (bubble) return bubble;
    bubble = addMsg('agent');
    bubble._t = document.createTextNode('');
    bubble.append(bubble._t);
    return bubble;
  };
  const endBubble = () => { bubble = null; };

  function onUi(m) {
    if (m.kind === 'say') {
      // Said outside a turn (a greeting, a reminder, a result): its own line, unless a turn is showing it.
      if (!bubble) addMsg('agent', m.text);
      return;
    }
    if (m.kind === 'ask') return onAsk(m);
    if (m.kind === 'cancel_ask') {
      if (askId === m.id) { askId = null; input.type = 'text'; input.placeholder = 'メッセージを書く…'; }
      return;
    }
    if (m.kind !== 'agent') return;
    const e = m.e ?? {};
    if (e.type === 'start') { endBubble(); agentBubble().classList.add('thinking'); }
    else if (e.type === 'text') {
      const b = agentBubble();
      b.classList.remove('thinking');
      b._t.textContent += e.text;
      scroll();
    } else if (e.type === 'tool') {
      const b = agentBubble();
      let t = b.querySelector('.tool');
      if (!t) { t = el('span', { className: 'tool' }); b.append(t); }
      t.textContent = [e.anim?.label, e.anim?.detail].filter(Boolean).join(' ') || '作業中…';
      scroll();
    } else if (e.type === 'done') endBubble();
    else if (e.type === 'error') {
      endBubble();
      addMsg('error', e.message ?? 'エラーが起きました。');
    }
  }

  // The agent's question: with choices it's buttons (the first is yes, like the overlay's bubble);
  // without, the next thing sent is the answer. A masked question hides what's typed.
  function onAsk(m) {
    const q = m.prompt || m.placeholder || '';
    if (Array.isArray(m.choices) && m.choices.length) {
      const b = addMsg('agent', q);
      const row = el('span', { className: 'choices' },
        el('button', { type: 'button', textContent: String(m.choices[0]), on: { click: () => { row.remove(); send({ type: 'answer', id: m.id, text: 'yes' }); } } }),
        el('button', { type: 'button', textContent: String(m.choices[1] ?? 'キャンセル'), on: { click: () => { row.remove(); send({ type: 'answer', id: m.id, text: null }); } } }));
      b.append(row); scroll();
      return;
    }
    if (q) addMsg('agent', q);
    askId = m.id;
    input.type = m.mask ? 'password' : 'text';
    input.placeholder = m.placeholder || '答えを書く…';
    input.focus();
  }

  $('composer').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    if (askId) {
      const id = askId; askId = null; input.type = 'text'; input.placeholder = 'メッセージを書く…';
      addMsg('user', '（入力しました）');
      send({ type: 'answer', id, text });
      return;
    }
    addMsg('user', text);
    send({ type: 'console_say', text });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
    else if (e.key === 'Escape' && askId) {
      const id = askId; askId = null; input.type = 'text'; input.placeholder = 'メッセージを書く…'; input.value = '';
      send({ type: 'answer', id, text: null });
    }
  });

  window.__console = (m) => {
    if (m.kind === 'state') { state = m.state; render(); }
    else if (m.kind === 'ui') onUi(m.msg);
  };
  send({ type: 'console_open' });

  // ---------------------------------------------------------------- browser preview
  function preview() {
    document.title = 'Roamies console (preview with sample data)';
    const at = Date.now();
    setTimeout(() => window.__console({
      kind: 'state',
      state: {
        version: '0.1.53', name: 'Nou', look: 'nou',
        status: { state: 'ready', text: 'Ready' }, busy: false,
        facts: [{ id: 'f1', text: '大阪に住んでいる' }, { id: 'f2', text: 'バンド Wonky Tails のボーカル' }],
        commitments: [{ id: 'c1', text: '美容院（ナナミ）', when: '12月2日 18:00', overdue: false }, { id: 'c2', text: 'クリニック再診', when: '12月17日 18:30', overdue: false }],
        work: {
          hubDir: '~/RoamiesHub',
          waiting: { on: true, soft: false, count: 1, since: at - 3 * 60_000, ids: ['20261130-030500'] },
          items: [
            { rel: 'digest/2026-11-30-soft-bleach.md', sub: 'digest', name: '2026-11-30-soft-bleach.md', outcome: 'Soft Bleach の調査結果', told: true, old: false, at: at - 20 * 60_000 },
            { rel: 'outbox/res-20261130-004714.md', sub: 'outbox', name: 'res-20261130-004714.md', outcome: 'Chase Atlantic のインスタ戦略', told: true, old: false, at: at - 130 * 60_000 },
          ],
          card: { summary: 'GitHub への書き込みを許可しますか？' },
        },
      },
    }), 0);
    return async (cmd, args) => { if (cmd === 'sidecar_send') console.log('[preview] would send', JSON.stringify(args.msg)); return null; };
  }
})();
