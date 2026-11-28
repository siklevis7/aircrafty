// Trainer: DA42 NG normal checklists. Pick a checklist, set the aircraft up for it, then work down
// the items. Items the model can show tick themselves from the live aircraft (switch them in the
// Flight Deck or the Systems view, or press "Do it"); the others are ticked by hand.
import './checklists.css';
import { checklists } from './checklists-data.js';

const P = 'tr-ckl-';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const done = new Map(); // manual ticks per checklist id, kept while the page is open

export default {
  id: 'da42-checklists',
  title: 'Normal checklists',
  group: 'Procedures',
  summary: 'Before start to parking, item by item on the live aircraft: switch items tick themselves as you set them.',
  mount(el, ctx = {}) {
    const sys = ctx.systems;
    let cur = checklists[0].id;
    let lastSig = '';

    el.innerHTML = `<div class="${P}root">
      <header class="${P}head">
        <div>
          <div class="${P}eyebrow">Training · Procedures · DA42 NG</div>
          <h2 class="${P}title">Normal checklists</h2>
          <p class="${P}lede">Set the aircraft up for a checklist, then work down the items. Switch items tick themselves when the aircraft matches: set them in the Flight Deck or Systems view, or press <b>Do it</b>. Tick the other items yourself.</p>
        </div>
      </header>
      <div class="${P}layout">
        <nav class="${P}list" data-list></nav>
        <section class="${P}body" data-body></section>
      </div>
      <p class="${P}caveat">Condensed for study from the DA42 NG / -VI operator checklist and the AFM, chapter 4A. Items vary between serial numbers and installations: your approved AFM and checklist always govern.</p>
    </div>`;
    const listEl = el.querySelector('[data-list]');
    const body = el.querySelector('[data-body]');

    const ck = () => checklists.find((c) => c.id === cur);
    const ticks = (id) => { if (!done.has(id)) done.set(id, new Set()); return done.get(id); };
    // Items stay ticked once done, like working down a paper checklist. A switch item ticks when the
    // aircraft matches and every earlier switch item is done, so repeated switches (electric master
    // OFF ... later ON) are taken in checklist order. Hand-ticked items never block.
    function status(c) {
      const S = sys.state;
      const t = ticks(c.id);
      let autoOk = true;
      return c.items.map((it, i) => {
        if (!it.check) return t.has(i);
        if (!t.has(i) && autoOk && c.id === cur && safe(() => it.check(S, sys))) t.add(i);
        if (!t.has(i)) autoOk = false;
        return t.has(i);
      });
    }
    const safe = (f) => { try { return f(); } catch (e) { return false; } };

    function renderList() {
      const phases = [...new Set(checklists.map((c) => c.phase))];
      listEl.innerHTML = phases.map((ph) => `<h3 class="${P}phase">${esc(ph)}</h3>${checklists.filter((c) => c.phase === ph).map((c) => {
        const st = status(c), n = st.filter(Boolean).length;
        return `<button type="button" class="${P}pick${c.id === cur ? ' is-active' : ''}${n === st.length ? ' is-done' : ''}" data-pick="${c.id}">
          <b>${esc(c.title)}</b><span>${n} / ${st.length}</span></button>`;
      }).join('')}`).join('');
    }

    function renderBody() {
      const c = ck(), st = status(c), n = st.filter(Boolean).length;
      const next = st.indexOf(false);
      body.innerHTML = `
        <div class="${P}top">
          <div><h3 class="${P}name">${esc(c.title)}</h3>
            <div class="${P}bar"><i style="width:${Math.round((n / st.length) * 100)}%"></i></div>
            <div class="${P}count">${n === st.length ? 'End of checklist: all items complete.' : `${n} of ${st.length} items complete`}</div></div>
          <div class="${P}acts">
            <button type="button" class="${P}btn" data-act="setup">Set up aircraft</button>
            <button type="button" class="${P}btn ${P}btn-ghost" data-act="reset">Clear ticks</button>
          </div>
        </div>
        <ol class="${P}items">${c.items.map((it, i) => `
          <li class="${P}item${st[i] ? ' is-ok' : ''}${i === next ? ' is-next' : ''}">
            <button type="button" class="${P}tick" data-tick="${i}" ${it.check ? 'disabled title="Ticks itself from the aircraft"' : 'title="Tick by hand"'} aria-pressed="${st[i]}">${st[i] ? '✓' : ''}</button>
            <div class="${P}txt"><span class="${P}t">${esc(it.t)}</span><span class="${P}dots"></span><span class="${P}v">${esc(it.v)}</span>
              ${it.note ? `<div class="${P}note">${esc(it.note)}</div>` : ''}
              ${it.check ? `<div class="${P}live">${st[i] ? 'Set on the aircraft' : 'Not yet set on the aircraft'}</div>` : ''}</div>
            ${it.set && !st[i] ? `<button type="button" class="${P}do" data-do="${i}">Do it</button>` : ''}
          </li>`).join('')}</ol>`;
    }

    function render(force) {
      const sig = cur + '|' + status(ck()).join('') + '|' + checklists.map((c) => status(c).filter(Boolean).length).join(',');
      if (!force && sig === lastSig) return;
      lastSig = sig;
      renderList();
      renderBody();
    }

    function apply(steps) {
      for (const step of steps) {
        if (step === 'settle') { sys.settle(); continue; }
        const r = sys.apply(step);
        if (!r.ok) { ctx.toast?.(r.message || 'That setting was refused.', 'warn'); return false; }
      }
      return true;
    }

    const onClick = (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) { cur = pick.dataset.pick; render(true); return; }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'setup') {
        ticks(cur).clear();
        if (apply(ck().setup)) ctx.toast?.(`Aircraft set up for: ${ck().title}.`, 'info', 2600);
        render(true); return;
      }
      if (act === 'reset') { ticks(cur).clear(); render(true); return; }
      const t = e.target.closest('[data-tick]');
      if (t && !t.disabled) { const s = ticks(cur), i = Number(t.dataset.tick); if (s.has(i)) s.delete(i); else s.add(i); render(true); return; }
      const d = e.target.closest('[data-do]');
      if (d) {
        const r = sys.apply(ck().items[Number(d.dataset.do)].set);
        if (!r.ok) ctx.toast?.(r.message || 'That setting was refused.', 'warn');
        render(true);
      }
    };
    el.addEventListener('click', onClick);
    render(true);

    return {
      tick() { render(false); },
      unmount() { el.removeEventListener('click', onClick); el.innerHTML = ''; },
    };
  },
};
