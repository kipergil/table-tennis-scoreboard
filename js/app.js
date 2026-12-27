/* TT Umpire Scoreboard — UI layer. Depends on engine.js (window.TT). */
(function () {
  'use strict';

  /* ================= Helpers ================= */
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n, cls) => `<svg class="${cls || 'i'}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const COLORS = ['#ff5a5f', '#3b9eff', '#2bd98f', '#ffb020', '#a35bff', '#ff6fb5', '#00c2c7', '#e6e8f2'];
  const app = $('#app');

  function fmt(ms, down) {
    let s = down ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
    const h = Math.floor(s / 3600); s -= h * 3600;
    const mi = Math.floor(s / 60); s -= mi * 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(mi)}:${p(s)}` : `${p(mi)}:${p(s)}`;
  }
  function fmtDur(ms) {
    const m = Math.round(ms / 60000);
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
  }
  const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' +
    new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  // Feedback widget is loaded from kipergil.github.io (see index.html); it needs internet.
  function openFeedback() {
    save();
    if (window.AppFeedback) return window.AppFeedback.open();
    toast(navigator.onLine === false || window.__fbFailed ? 'Sending feedback needs an internet connection — try again when you’re online' : 'Feedback form is still loading — try again in a moment', 3200);
  }

  let toastTimer;
  function toast(msg, ms) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2200);
  }

  /* ================= Storage ================= */
  const KEY = 'ttsb.v1';
  const DEFAULT_PREFS = {
    sound: true, vibrate: true, keepAwake: true, theme: 'dark',
    towelHints: true, confirmMinus: false, advanced: false
  };
  let db = load();
  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* ignore */ }
    d = d || {};
    d.matches = Array.isArray(d.matches) ? d.matches : [];
    d.prefs = Object.assign({}, DEFAULT_PREFS, d.prefs || {});
    d.timers = Array.isArray(d.timers) ? d.timers : [
      TT.makeTimer('sw1', 'Stopwatch 1', 'up', 0),
      TT.makeTimer('cd1', 'Countdown 1:00', 'down', 60000)
    ];
    return d;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { toast('Could not save — storage is full. Export & delete old matches.'); }
  }
  const getMatch = (id) => db.matches.find((m) => m.id === id);

  /* ================= Undo / redo ================= */
  const undoMem = {};
  const UNDO_MEM = 250, UNDO_DISK = 25;
  function hist(id) {
    if (!undoMem[id]) {
      let s = null;
      try { s = JSON.parse(localStorage.getItem('ttsb.undo.' + id)); } catch (e) { /* ignore */ }
      undoMem[id] = s && s.u ? s : { u: [], r: [] };
    }
    return undoMem[id];
  }
  function persistHist(id) {
    const h = hist(id);
    try { localStorage.setItem('ttsb.undo.' + id, JSON.stringify({ u: h.u.slice(-UNDO_DISK), r: h.r.slice(-UNDO_DISK) })); }
    catch (e) { /* undo persistence is best-effort */ }
  }
  function dropHist(id) { delete undoMem[id]; try { localStorage.removeItem('ttsb.undo.' + id); } catch (e) { /* ignore */ } }
  function snap(m) { const c = Object.assign({}, m); delete c.timers; return JSON.stringify(c); }
  function restore(m, s) {
    const o = JSON.parse(s);
    const timers = m.timers;
    const prevStatus = m.status;
    Object.keys(m).forEach((k) => delete m[k]);
    Object.assign(m, o);
    m.timers = timers;
    syncTimers(m, prevStatus);
  }
  /** Keep clocks consistent with match status after undo/redo */
  function syncTimers(m, prevStatus) {
    if (prevStatus === m.status) return;
    const T = (id) => TT.getTimer(m, id);
    if (m.status === 'playing') {
      TT.tStart(T('match')); TT.tStart(T('game')); TT.tPause(T('break'));
      if (T('expedite') && !m.expedite && !T('expedite').done) TT.tStart(T('expedite'));
    } else if (m.status === 'break') {
      TT.tPause(T('game')); if (T('expedite')) TT.tPause(T('expedite')); TT.tStart(T('match'));
    } else if (m.status === 'ready') {
      ['match', 'game', 'expedite'].forEach((id) => T(id) && TT.tReset(T(id)));
    } else if (m.status === 'finished') {
      m.timers.forEach(TT.tPause);
    }
  }
  /** Run a mutation on a match with an undo snapshot */
  function commit(m, fn) {
    const h = hist(m.id);
    h.u.push(snap(m));
    if (h.u.length > UNDO_MEM) h.u.shift();
    h.r = [];
    const prevStatus = m.status;
    const res = fn();
    if (prevStatus !== 'finished' && m.status === 'finished') onMatchFinished(m);
    persistHist(m.id);
    save();
    return res;
  }
  function undo(m) {
    const h = hist(m.id);
    if (!h.u.length) { toast('Nothing to undo'); return; }
    h.r.push(snap(m));
    restore(m, h.u.pop());
    persistHist(m.id); save(); feedback('undo'); render();
    toast('Undone');
  }
  function redo(m) {
    const h = hist(m.id);
    if (!h.r.length) { toast('Nothing to redo'); return; }
    h.u.push(snap(m));
    restore(m, h.r.pop());
    persistHist(m.id); save(); feedback('undo'); render();
    toast('Redone');
  }

  /* ================= Sound & haptics ================= */
  let actx = null;
  function beep(freq, dur, when, vol) {
    if (!db.prefs.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t0 = actx.currentTime + (when || 0);
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.25, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) { /* audio not available */ }
  }
  function vibrate(p) { if (db.prefs.vibrate && navigator.vibrate) { try { navigator.vibrate(p); } catch (e) { /* ignore */ } } }
  function feedback(kind) {
    switch (kind) {
      case 'point': beep(1320, 0.07, 0, 0.12); vibrate(18); break;
      case 'minus': beep(520, 0.09, 0, 0.12); vibrate([10, 40, 10]); break;
      case 'undo': vibrate(10); break;
      case 'game': beep(880, 0.15); beep(1175, 0.15, 0.16); beep(1568, 0.25, 0.32); vibrate([60, 60, 120]); break;
      case 'alarm': for (let i = 0; i < 4; i++) beep(988, 0.18, i * 0.3, 0.35); vibrate([250, 120, 250, 120, 250]); break;
      case 'ends': beep(660, 0.2); beep(660, 0.2, 0.3); vibrate([120, 80, 120]); break;
    }
  }

  /* ================= Wake lock ================= */
  let wakeLock = null;
  async function setWake(on) {
    try {
      if (on && db.prefs.keepAwake && 'wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { /* not supported / denied */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && view.name === 'board') setWake(true);
  });

  /* ================= Theme ================= */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', db.prefs.theme === 'light' ? 'light' : 'dark');
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', db.prefs.theme === 'light' ? '#eef1f8' : '#0b1020');
  }

  /* ================= Router ================= */
  const view = { name: 'home', id: null };
  function go(hash) { if (location.hash === '#' + hash) route(); else location.hash = hash; }
  function route() {
    const [name, id] = (location.hash.slice(1) || 'home').split('/');
    view.name = name; view.id = id || null;
    closeSheet(true);
    if ((name === 'board' || name === 'match') && !getMatch(id)) { view.name = 'home'; }
    setWake(view.name === 'board');
    render();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  function render() {
    switch (view.name) {
      case 'setup': return renderSetup();
      case 'board': return renderBoard();
      case 'history': return renderHistory();
      case 'match': return renderDetail();
      case 'settings': return renderSettings();
      case 'timers': return renderStopwatches();
      default: return renderHome();
    }
  }

  /* ================= Sheets ================= */
  let sheetOnClose = null;
  function openSheet(title, body, opts) {
    opts = opts || {};
    closeSheet(true);
    const root = $('#sheet-root');
    root.innerHTML = `<div class="sheet-backdrop" data-act="sheet-bg"><div class="sheet" role="dialog" aria-label="${esc(title)}">
      <div class="grab"></div>
      <div class="sheet-head"><h3>${title}</h3><button class="icon-btn" data-act="sheet-close" aria-label="Close">${icon('close')}</button></div>
      <div class="sheet-body">${body}</div></div></div>`;
    sheetOnClose = opts.onClose || null;
    if (opts.onMount) opts.onMount($('.sheet', root));
  }
  function closeSheet(silent) {
    const root = $('#sheet-root');
    if (!root.innerHTML) return;
    root.innerHTML = '';
    const cb = sheetOnClose; sheetOnClose = null;
    if (cb && !silent) cb();
  }
  const sheetOpen = () => !!$('#sheet-root').innerHTML;
  function confirmSheet(title, text, okLabel, onOk, danger) {
    openSheet(title, `<p class="muted" style="margin-top:0">${text}</p>
      <div class="row"><button class="btn" data-act="sheet-close">Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" id="cf-ok">${okLabel}</button></div>`, {
      onMount: (s) => { $('#cf-ok', s).onclick = () => { closeSheet(true); onOk(); }; }
    });
  }

  /* ================= HOME ================= */
  function matchItem(m) {
    const won = TT.gamesWon(m);
    const live = m.status !== 'finished';
    const played = m.games.filter((g) => g.points.length);
    const cur = live && m.status === 'playing' ? played.length - 1 : -1;
    const meta = [
      live ? '<span class="pill live">' + (m.status === 'ready' ? 'Ready' : m.status === 'break' ? 'Break' : 'Live') + '</span>' : '',
      m.endReason && m.endReason !== 'played' ? `<span class="pill">${esc(m.endReason)}</span>` : '',
      `<span>${esc(fmtDate(m.createdAt))}</span>`,
      m.event ? `<span>${esc(m.event)}</span>` : '',
      m.table ? `<span>Table ${esc(m.table)}</span>` : ''
    ].filter(Boolean).join('<i class="sep">·</i>');
    const scores = played.map((g) => TT.score(g));
    const fmt = m.config.bestOf > 1 ? `Best of ${m.config.bestOf} · ${m.config.points}` : `1 game · ${m.config.points}`;
    const head = `<div class="mi-meta">${meta}</div><span class="mi-fmt">${fmt}</span>${scores.map((_, i) => `<span class="mi-gn">${i + 1}</span>`).join('')}<span class="mi-gn">G</span>`;
    const rows = [0, 1].map((t) => {
      const res = m.status === 'finished' ? (m.winner === t ? ' w' : ' l') : '';
      const cells = scores.map((sc, i) => {
        const cls = i === cur ? 'cur' : sc[t] > sc[1 - t] ? 'gw' : '';
        return `<span class="mi-pt ${cls}">${sc[t]}</span>`;
      }).join('');
      return `<div class="mi-name${res}"><span class="dot" style="background:${m.teams[t].color}"></span><span class="nm">${esc(TT.teamName(m, t))}</span></div>${cells}<span class="mi-won${res}">${won[t]}</span>`;
    }).join('');
    const label = `${TT.teamName(m, 0)} ${won[0]}, ${TT.teamName(m, 1)} ${won[1]}` + (scores.length ? '. Games: ' + scores.map((sc) => sc.join('-')).join(', ') : '');
    return `<button class="match-item${live ? ' is-live' : ''}${scores.length ? '' : ' no-games'}" data-act="open-match" data-id="${m.id}" style="--n:${scores.length}" aria-label="${esc(label)}">
      ${head}${rows}${!scores.length ? `<div class="mi-empty">${m.status === 'ready' ? 'Not started yet' : 'No points played'}</div>` : ''}</button>`;
  }

  function renderHome() {
    const live = db.matches.filter((m) => m.status !== 'finished').sort((a, b) => b.updatedAt - a.updatedAt);
    const done = db.matches.filter((m) => m.status === 'finished').sort((a, b) => b.finishedAt - a.finishedAt).slice(0, 5);
    app.innerHTML = `<div class="page">
      <div class="hero">
        <div class="ball"></div>
        <div class="brand">${icon('paddle')} TT UMPIRE</div>
        <h2>Digital umpire<br>scoreboard</h2>
        <p>Scores, service order, timers, cards & full match history — works offline.</p>
        <button class="btn primary lg block" data-act="new-match">${icon('plus')} New match</button>
      </div>
      <div class="quick ${adv() ? '' : 'q3'}">
        <button data-act="go" data-to="history">${icon('history')}History</button>
        ${adv() ? `<button data-act="go" data-to="timers">${icon('timer')}Timers</button>` : ''}
        <button data-act="help">${icon('help')}How to use</button>
        <button data-act="go" data-to="settings">${icon('gear')}Settings</button>
      </div>
      <div class="mode-row"><div class="tr-text"><b>${adv() ? 'Advanced view' : 'Simple view'}</b><span>${adv() ? 'Cards, time-outs, timers, expedite and full stats are shown.' : 'Just scores and serve. Switch on for cards, timers and more.'}</span></div>${modeSeg()}</div>
      ${live.length ? `<div class="section-title">Matches in progress</div>${live.map(matchItem).join('')}` : ''}
      <div class="section-title">Recent results</div>
      ${done.length ? done.map(matchItem).join('') + (db.matches.length > 5 ? `<button class="btn block ghost" data-act="go" data-to="history">See all history</button>` : '')
        : '<div class="empty">No finished matches yet.<br>Start a new match to begin scoring.<br><a href="help.html" style="color:var(--accent)">Read the quick guide →</a></div>'}
      <div class="home-foot">
        <p class="muted small">Free, no ads, works offline. Find it useful, or have an idea?</p>
        <div class="foot-btns"><a class="kofi" href="https://ko-fi.com/kipergil" target="_blank" rel="noopener"><span class="cup">☕</span> Buy @kipergil a coffee</a>
        <button class="fb-btn" data-act="feedback">💬 Send feedback</button></div>
        <nav class="foot-nav" aria-label="Footer">
          <a href="help.html">How to use</a><a href="tools.html">🏓 More table tennis tools</a><button data-act="go" data-to="settings">Settings</button>
        </nav>
      </div>
    </div>`;
  }

  /* ================= SETUP ================= */
  const PRESETS = {
    ittf5: { label: 'Bo5 · 11', title: 'Best of 5 games to 11', config: { bestOf: 5, points: 11, deuce: true, servesPerTurn: 2 } },
    ittf7: { label: 'Bo7 · 11', title: 'Best of 7 games to 11', config: { bestOf: 7, points: 11, deuce: true, servesPerTurn: 2 } },
    bo3: { label: 'Bo3 · 11', title: 'Best of 3 games to 11', config: { bestOf: 3, points: 11, deuce: true, servesPerTurn: 2 } },
    c21: { label: 'Bo3 · 21', title: 'Classic: best of 3 games to 21, 5 serves each', config: { bestOf: 3, points: 21, deuce: true, servesPerTurn: 5 } },
    quick: { label: '1 game', title: 'Single game to 11', config: { bestOf: 1, points: 11, deuce: true, servesPerTurn: 2 } }
  };
  let setup = null;
  function freshSetup(base) {
    const last = db.lastSetup || {};
    const s = {
      config: Object.assign({}, TT.DEFAULT_CONFIG, last.config || {}),
      teams: [
        { players: ['', ''], color: (last.colors && last.colors[0]) || COLORS[0] },
        { players: ['', ''], color: (last.colors && last.colors[1]) || COLORS[1] }
      ],
      firstServer: '0-0', firstReceiver: '1-0', toss: null,
      event: last.event || '', table: last.table || '', round: '', umpire: last.umpire || ''
    };
    if (base) { // rematch
      s.config = Object.assign({}, base.config);
      s.teams = base.teams.map((t) => ({ players: [t.players[0] || '', t.players[1] || ''], color: t.color }));
      s.event = base.event; s.table = base.table; s.round = base.round; s.umpire = base.umpire;
      const ft = TT.teamOf(base.firstServer) === 0 ? 1 : 0;
      s.firstServer = ft + '-0'; s.firstReceiver = (1 - ft) + '-0';
    }
    return s;
  }
  function presetKey(c) {
    return Object.keys(PRESETS).find((k) => {
      const p = PRESETS[k].config;
      return p.bestOf === c.bestOf && p.points === c.points && p.deuce === c.deuce && p.servesPerTurn === c.servesPerTurn;
    });
  }
  function knownNames() {
    const set = new Set();
    db.matches.forEach((m) => m.teams.forEach((t) => t.players.forEach((p) => p && !/^Player [AB]\d?$/.test(p) && set.add(p))));
    return Array.from(set).sort();
  }
  const seg = (name, opts, cur) => `<div class="seg">${opts.map(([v, l]) =>
    `<button type="button" class="${String(v) === String(cur) ? 'on' : ''}" data-act="set" data-k="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const adv = () => !!db.prefs.advanced;
  const modeSeg = () => `<div class="seg seg-sm mode-seg" role="group" aria-label="View">${[[0, 'Simple'], [1, 'Advanced']].map(([v, l]) =>
    `<button type="button" class="${+adv() === v ? 'on' : ''}" aria-pressed="${+adv() === v}" data-act="mode" data-v="${v}">${l}</button>`).join('')}</div>`;
  const toggle = (k, on, title, sub) => `<div class="toggle-row"><div class="tr-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>
    <label class="switch"><input type="checkbox" data-act="set-check" data-k="${k}" ${on ? 'checked' : ''}><span></span></label></div>`;
  const stepper = (k, v, title, sub, unit) => `<div class="toggle-row"><div class="tr-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>
    <div class="stepper"><button type="button" data-act="step" data-k="${k}" data-d="-1" aria-label="Decrease">${icon('minus')}</button>
    <output class="num">${v}${unit || ''}</output><button type="button" data-act="step" data-k="${k}" data-d="1" aria-label="Increase">${icon('plus')}</button></div></div>`;

  function renderSetup() {
    if (!setup) setup = freshSetup();
    const s = setup, c = s.config, dbl = c.format === 'doubles';
    const pk = presetKey(c);
    const teamBox = (t) => {
      const T = s.teams[t];
      return `<div class="card team-box" style="--team:${T.color}">
        <div class="tb-head"><b>${dbl ? 'Pair' : 'Player'} ${t === 0 ? 'A' : 'B'}</b>
        <div class="swatches">${COLORS.map((col) => `<button type="button" class="swatch ${col === T.color ? 'on' : ''}" style="background:${col}" data-act="color" data-t="${t}" data-c="${col}" aria-label="Color"></button>`).join('')}</div></div>
        <div class="stack">
          <input list="names" data-act="name" data-t="${t}" data-p="0" value="${esc(T.players[0])}" placeholder="${dbl ? 'Player ' + (t ? 'B' : 'A') + '1 name' : 'Player ' + (t ? 'B' : 'A') + ' name'}" autocomplete="off" maxlength="40">
          ${dbl ? `<input list="names" data-act="name" data-t="${t}" data-p="1" value="${esc(T.players[1])}" placeholder="Player ${t ? 'B' : 'A'}2 name" autocomplete="off" maxlength="40">` : ''}
        </div></div>`;
    };
    const nm = (pid) => {
      const t = +pid[0], p = +pid[2];
      return esc(s.teams[t].players[p] || (dbl ? (t ? 'B' : 'A') + (p + 1) : 'Player ' + (t ? 'B' : 'A')));
    };
    app.innerHTML = `<div class="page">
      <div class="page-head"><button class="icon-btn" data-act="go" data-to="home" aria-label="Back">${icon('back')}</button><h1>New match</h1>
        <div class="seg seg-sm" role="group" aria-label="Match type">${[['singles', 'Singles'], ['doubles', 'Doubles']].map(([v, l]) =>
          `<button type="button" class="${c.format === v ? 'on' : ''}" aria-pressed="${c.format === v}" data-act="set" data-k="format" data-v="${v}">${l}</button>`).join('')}</div></div>
      ${teamBox(0)}<div class="vs">VS</div>${teamBox(1)}
      <datalist id="names">${knownNames().map((n) => `<option value="${esc(n)}">`).join('')}</datalist>

      <div class="section-title st-row"><span>Rules</span>${modeSeg()}</div>
      <div class="field"><div class="chips presets" role="group" aria-label="Rule presets">${Object.keys(PRESETS).map((k) => `<button type="button" class="chip ${pk === k ? 'on' : ''}" aria-pressed="${pk === k}" title="${PRESETS[k].title}" aria-label="${PRESETS[k].title}" data-act="preset" data-k="${k}">${PRESETS[k].label}</button>`).join('')}</div></div>
      <div class="card">
        <div class="field"><label>Best of (games)</label>${seg('bestOf', [[1, '1'], [3, '3'], [5, '5'], [7, '7'], [9, '9']], c.bestOf)}</div>
        <div class="field"><label>Points per game</label>${seg('points', [[11, '11'], [21, '21'], [15, '15'], [7, '7']], c.points)}</div>
        ${toggle('deuce', c.deuce, 'Deuce (win by 2)', c.deuce ? `At ${c.points - 1}–${c.points - 1} play continues until a 2-point lead; serve alternates every point` : `Golden point: first to ${c.points} wins`)}
        ${adv() ? `${stepper('servesPerTurn', c.servesPerTurn, 'Serves per turn', 'Service passes after this many points')}
        ${toggle('changeEnds', c.changeEnds, 'Change ends', `After each game and at ${Math.floor(c.points / 2)} points in the deciding game`)}
        ${stepper('timeouts', c.timeouts, 'Time-outs per side', 'White card · 1 minute each')}
        ${toggle('expedite', c.expedite, 'Expedite system', `Introduced after ${c.expediteMin} minutes of play in a game`)}
        ${c.expedite ? stepper('expediteMin', c.expediteMin, 'Expedite after', '', ' min') : ''}
        ${stepper('warmupSec', c.warmupSec / 60, 'Warm-up', '', ' min')}
        ${stepper('breakSec', c.breakSec, 'Break between games', '', ' s')}` : `<p class="muted small" style="margin:10px 0 0">Switch to <b>Advanced</b> for serves per turn, change ends, time-outs, expedite, warm-up and break settings.</p>`}
      </div>
      <p class="muted small" style="margin:4px 2px 12px"><i class="srv-ball" style="display:inline-block;vertical-align:-1px"></i> You'll choose who serves${dbl ? ' and who receives' : ''} first on the scoreboard, just before the match starts.</p>

      ${adv() ? '' : '<!--'}<details class="more" ${s.event || s.table ? 'open' : ''}><summary>Match details (optional)</summary>
        <div class="card">
          <div class="field"><label>Event / tournament</label><input data-act="meta" data-k="event" value="${esc(s.event)}" placeholder="e.g. Club Championship" maxlength="60"></div>
          <div class="row">
            <div class="field"><label>Round</label><input data-act="meta" data-k="round" value="${esc(s.round)}" placeholder="e.g. QF" maxlength="30"></div>
            <div class="field"><label>Table</label><input data-act="meta" data-k="table" value="${esc(s.table)}" placeholder="e.g. 4" maxlength="10" inputmode="numeric"></div>
          </div>
          <div class="field"><label>Umpire</label><input data-act="meta" data-k="umpire" value="${esc(s.umpire)}" placeholder="Your name" maxlength="40"></div>
        </div>
      </details>${adv() ? '' : '-->'}
    </div>
    <div class="sticky-cta"><div class="inner"><button class="btn primary lg" data-act="start-match">${icon('play')} Start match</button></div></div>`;
  }

  function setupSet(k, v) {
    const c = setup.config;
    if (k === 'format') {
      c.format = v;
      setup.firstServer = setup.firstServer[0] + '-0';
      setup.firstReceiver = (1 - +setup.firstServer[0]) + '-0';
    } else if (k === 'points') {
      c.points = +v;
      c.servesPerTurn = c.points >= 21 ? 5 : 2;
    } else c[k] = isNaN(+v) ? v : +v;
  }
  function setupStep(k, d) {
    const c = setup.config;
    const lim = { servesPerTurn: [1, 10, 1], timeouts: [0, 3, 1], expediteMin: [1, 30, 1], warmupSec: [0, 600, 60], breakSec: [0, 300, 15] }[k];
    c[k] = Math.max(lim[0], Math.min(lim[1], c[k] + d * lim[2]));
  }
  function startFromSetup() {
    const s = setup;
    const m = TT.createMatch({
      config: s.config, teams: s.teams, firstServer: s.firstServer, firstReceiver: s.firstReceiver,
      event: s.event, table: s.table, round: s.round, umpire: s.umpire
    });
    db.matches.push(m);
    db.lastSetup = { config: s.config, colors: s.teams.map((t) => t.color), event: s.event, table: s.table, umpire: s.umpire };
    save();
    setup = null;
    go('board/' + m.id);
  }

  /* ================= BOARD ================= */
  let lastScored = null;
  let nextPick = null; // server chosen on the between-games screen
  const boardMatch = () => (view.name === 'board' ? getMatch(view.id) : null);

  function clockChip(m, id, extraCls) {
    const t = TT.getTimer(m, id);
    if (!t) return '';
    const v = TT.tValue(t);
    const cls = ['clk', t.kind === 'down' ? 'cd' : '', t.run ? 'running' : 'paused', t.done ? 'alert' : '', extraCls || ''].join(' ');
    return `<button class="${cls}" data-act="timers" data-tchip="m:${t.id}">${t.kind === 'down' ? icon('timer') : ''}${esc(t.label)} <b class="num" data-tv="m:${t.id}">${fmt(v, t.kind === 'down')}</b></button>`;
  }
  function clockIds(m) {
    const ids = ['match', 'game'];
    const ex = TT.getTimer(m, 'expedite');
    if (ex && !m.expedite) ids.push('expedite');
    m.timers.forEach((t) => {
      if (!ids.includes(t.id) && t.kind === 'down' && (t.run || t.done)) ids.push(t.id);
      if (!ids.includes(t.id) && t.kind === 'up' && !t.system && t.run) ids.push(t.id);
    });
    return ids;
  }
  function renderClockbar(m) {
    const el = $('#clockbar');
    if (!el) return;
    const ids = clockIds(m);
    el.dataset.sig = ids.join(',');
    el.innerHTML = ids.map((id) => clockChip(m, id)).join('');
  }

  function renderBoard() {
    const m = boardMatch();
    if (!m) return go('home');
    const cfg = m.config, dbl = TT.isDoubles(m);
    const gi = m.games.length - 1;
    const g = m.games[gi];
    const sc = TT.score(g);
    const won = TT.gamesWon(m);
    const si = TT.serveInfo(m);
    const gs = TT.gameState(m);
    const left = m.swapped ? 1 : 0;
    const inPlay = m.status === 'playing' || m.status === 'ready';
    const expActive = g.expediteAt !== null && m.status === 'playing';

    const side = (t, pos) => {
      const T = m.teams[t];
      const serving = inPlay && TT.teamOf(si.server) === t;
      const names = T.players.map((p, j) => {
        const pid = t + '-' + j;
        const isS = inPlay && si.server === pid;
        const isR = inPlay && dbl && si.receiver === pid;
        return `<div class="pname ${dbl && !isS && !isR ? 'dim' : ''}">${isS ? '<i class="srv-ball"></i>' : ''}<span class="n">${esc(p)}</span>${isR ? '<span class="rcv-tag">RCV</span>' : ''}</div>`;
      }).join('');
      const cards = m.cards.filter((c) => c.team === t && c.type !== 'W').map((c) => `<i class="mini-card ${c.type}" title="${TT.CARD_TYPES[c.type].label}"></i>`).join('');
      const tos = adv() && cfg.timeouts > 0 ? Array.from({ length: cfg.timeouts }, (_, i) => `<span class="to-badge ${i < m.timeoutsUsed[t] ? 'used' : ''}">T</span>`).join('') : '';
      const dots = serving ? `<div class="serve-dots">${Array.from({ length: si.spt }, (_, i) => `<i class="${i < si.serveNo ? 'on' : ''}"></i>`).join('')}</div>` : '';
      return `<section class="side ${inPlay ? '' : 'locked'}" data-team="${t}" data-pos="${pos}" style="--team:${T.color}" aria-label="${esc(TT.teamName(m, t))}">
        <div class="side-head"><div class="sh-top"><div class="names">${names}</div><div class="games-won num" title="Games won">${won[t]}</div></div>
          <div class="badges">${tos}${cards}${adv() ? `<span class="side-tools">
            <button class="sm" data-act="cards" data-team="${t}" aria-label="Cards for ${esc(TT.teamName(m, t))}">${icon('card')}</button>
            ${cfg.timeouts > 0 ? `<button class="sm" data-act="timeout" data-team="${t}" aria-label="Time-out for ${esc(TT.teamName(m, t))}" ${m.timeoutsUsed[t] >= cfg.timeouts || !inPlay ? 'disabled' : ''}><b>T</b></button>` : ''}</span>` : ''}</div></div>
        <div class="score-wrap">
          <div class="score ${lastScored === t ? 'bump' : ''}" data-score="${t}">${sc[t]}</div>${dots}</div>
        <div class="side-actions">
          <button class="minus" data-act="minus" data-team="${t}" aria-label="Remove point from ${esc(TT.teamName(m, t))}" ${m.status === 'ready' ? 'disabled' : ''}>${icon('minus')}</button>
          <button class="plus" data-act="plus" data-team="${t}" aria-label="Add point to ${esc(TT.teamName(m, t))}" ${m.status === 'playing' ? '' : 'disabled'}>${icon('plus')}</button>
        </div></section>`;
    };

    let banner = '';
    if (m.status === 'playing') {
      if (gs.matchPoint !== null) banner = `<div class="banner mp">MATCH POINT</div>`;
      else if (gs.gamePoint !== null) banner = `<div class="banner gp">GAME POINT</div>`;
      else if (gs.deuce) banner = `<div class="banner deuce">DEUCE</div>`;
    }
    const expBanner = expActive ? `<div class="banner exp">EXPEDITE</div>` : '';
    const returnsBtn = expActive ? `<button class="returns-btn" data-act="return" aria-label="Count return"><span>Returns</span><b class="num">${m.returns}</b><span>of 13</span></button>` : '';

    const strip = m.games.map((gg, i) => {
      const s2 = TT.score(gg);
      if (!gg.points.length && i !== gi) return '';
      const w = gg.winner;
      return `<div class="gs ${i === gi && m.status !== 'finished' ? 'cur' : ''}"><span class="gn">G${i + 1}</span>
        <span class="num ${w === 0 ? 'win' : w === 1 ? 'lose' : ''}">${s2[0]}</span>–<span class="num ${w === 1 ? 'win' : w === 0 ? 'lose' : ''}">${s2[1]}</span></div>`;
    }).join('');

    const meta = [m.event, m.round, m.table ? 'Table ' + m.table : ''].filter(Boolean).join(' · ');
    const h = hist(m.id);
    const tools = `<button data-act="swap" aria-label="Swap ends">${icon('swap')}<span>Swap ends</span></button>
        ${adv() ? `<button data-act="timers" aria-label="Timers">${icon('timer')}<span>Timers</span></button>
        <button data-act="expedite" aria-label="Expedite" class="${m.expedite ? 'hot' : ''}">${icon('bolt')}<span>Expedite</span></button>` : ''}
        <button data-act="mode" data-v="${adv() ? 0 : 1}" class="mode-btn ${adv() ? 'on' : ''}" role="switch" aria-checked="${adv()}" aria-label="Advanced features"><i class="mini-switch"></i><span>Advanced</span></button>
        <button data-act="more" aria-label="More">${icon('dots')}<span>More</span></button>`;
    app.innerHTML = `<div class="board ${adv() ? 'adv' : 'simple'}" id="board">
      <header class="topbar">
        <button class="icon-btn" data-act="go" data-to="home" aria-label="Home">${icon('back')}</button>
        <div class="tb-center"><div class="tb-title">${m.status === 'finished' ? 'Final' : 'Game ' + (gi + 1)} <span>· Bo${cfg.bestOf} · ${cfg.points} pts${cfg.deuce ? '' : ' · no deuce'}</span></div>
          <div class="tb-sub">${esc(meta || (dbl ? 'Doubles' : 'Singles'))}</div></div>
        <div class="tb-tools">${tools}</div>
        <button class="icon-btn" data-act="undo" aria-label="Undo" ${h.u.length ? '' : 'disabled'}>${icon('undo')}</button>
        <button class="icon-btn" data-act="redo" aria-label="Redo" ${h.r.length ? '' : 'disabled'}>${icon('redo')}</button>
      </header>
      ${adv() ? '<div class="clockbar" id="clockbar"></div>' : ''}
      <main class="courts">
        ${side(left, 'left')}${side(1 - left, 'right')}
        <div class="mid-clock">${adv() ? '' : '<!--'}${clockChip(m, 'match')}${clockChip(m, 'game')}${TT.getTimer(m, 'expedite') && !m.expedite ? clockChip(m, 'expedite') : ''}${adv() ? '' : '-->'}</div>
        ${returnsBtn}
        ${overlayHTML(m)}
      </main>
      <div class="statusrow">${banner}${expBanner}<div class="gamestrip">${strip}</div></div>
      <nav class="toolbar">${tools}</nav>
    </div>`;
    renderClockbar(m);
    lastScored = null;
  }

  function overlayHTML(m) {
    const won = TT.gamesWon(m);
    const g = TT.currentGame(m);
    if (m.status === 'ready') {
      const si = TT.serveInfo(m);
      const wu = TT.getTimer(m, 'warmup');
      const dbl = TT.isDoubles(m);
      const pbtn = (pid, act, on) => `<button class="pick ${on ? 'on' : ''}" style="--team:${m.teams[+pid[0]].color}" data-act="${act}" data-v="${pid}" aria-pressed="${on}">${act === 'pick-server' ? '<i class="srv-ball"></i>' : '<i class="rcv-dot"></i>'}<span>${esc(TT.playerName(m, pid))}</span></button>`;
      const servers = dbl ? ['0-0', '0-1', '1-0', '1-1'] : ['0-0', '1-0'];
      const rt = 1 - TT.teamOf(si.server);
      return `<div class="overlay"><div class="ov-card">
        <div class="muted small">${dbl ? 'Doubles' : 'Singles'} · Best of ${m.config.bestOf} · ${m.config.points} pts</div>
        <h3 class="ov-vs">${esc(TT.teamName(m, 0))} <span class="muted">vs</span> ${esc(TT.teamName(m, 1))}</h3>
        <div class="pick-label"><span>Who serves first?</span><button class="toss-btn" data-act="toss-board">🪙 Coin toss</button></div>
        <div class="pick-grid">${servers.map((pid) => pbtn(pid, 'pick-server', pid === si.server)).join('')}</div>
        ${dbl ? `<div class="pick-label"><span>Who receives first? <span class="muted">(${esc(TT.teamName(m, rt))} choose)</span></span></div>
        <div class="pick-grid">${[rt + '-0', rt + '-1'].map((pid) => pbtn(pid, 'pick-receiver', pid === si.receiver)).join('')}</div>` : ''}
        <div class="btns stick"><button class="btn primary lg" data-act="start">${icon('play')} Start match</button></div>
        ${adv() && wu && wu.dur ? `<div class="wu-row"><span class="muted small">Warm-up</span> <b class="num" data-tv="m:warmup">${fmt(TT.tValue(wu), true)}</b>
        <button class="btn sm-btn" data-act="tgl-timer" data-tid="m:warmup">${wu.run ? icon('pause') + ' Pause' : icon('play') + ' Start'}</button></div>` : ''}
      </div></div>`;
    }
    if (m.status === 'break') {
      const gi = m.games.length - 1;
      const sc = TT.score(g);
      const w = g.winner;
      const br = TT.getTimer(m, 'break');
      const nt = TT.nextServingTeam(m);
      if (!nextPick || nextPick.id !== m.id || nextPick.gi !== gi) nextPick = { id: m.id, gi, server: null, receiver: null };
      const ord = TT.nextGameOrder(m, nextPick.server, nextPick.receiver);
      const dbl = TT.isDoubles(m);
      const servers = dbl ? [nt + '-0', nt + '-1', (1 - nt) + '-0', (1 - nt) + '-1'] : [nt + '-0', (1 - nt) + '-0'];
      const ruleTeam = (pid) => TT.teamOf(pid) === nt;
      const pbtn = (pid, act, on, note) => `<button class="pick ${on ? 'on' : ''}" style="--team:${m.teams[+pid[0]].color}" data-act="${act}" data-v="${pid}" aria-pressed="${on}">${act === 'pick-next-server' ? '<i class="srv-ball"></i>' : '<i class="rcv-dot"></i>'}<span>${esc(TT.playerName(m, pid))}</span>${note ? `<small>${note}</small>` : ''}</button>`;
      const overrideTeam = TT.teamOf(ord[0]) !== nt;
      const serverPick = `<div class="pick-label">Who serves first in game ${gi + 2}?</div>
        <div class="pick-grid">${servers.map((pid) => pbtn(pid, 'pick-next-server', pid === ord[0], !dbl && ruleTeam(pid) ? 'by rule' : '')).join('')}</div>
        ${dbl && !overrideTeam ? `<p class="muted small" style="margin:6px 0 0">${esc(TT.teamName(m, nt))} choose their server. ${esc(TT.playerName(m, ord[1]))} receives (the player who served to ${esc(TT.playerName(m, ord[0]))} last game).</p>` : ''}
        ${overrideTeam ? `<p class="small" style="color:var(--warn);margin:6px 0 0">By rule ${esc(TT.teamName(m, nt))} should serve first.</p>` : ''}
        ${dbl && overrideTeam ? `<div class="pick-label">Who receives first?</div><div class="pick-grid">${[nt + '-0', nt + '-1'].map((pid) => pbtn(pid, 'pick-next-receiver', pid === ord[1])).join('')}</div>` : ''}
        <div class="btns stick"><button class="btn primary lg" data-act="next-game">${icon('play')} Start game ${gi + 2}</button></div>`;
      const pend = m.pendingPenalty[0] + m.pendingPenalty[1];
      return `<div class="overlay"><div class="ov-card">
        <div class="muted small">Game ${gi + 1} to</div>
        <h3 style="color:${m.teams[w].color}">${esc(TT.teamName(m, w))}</h3>
        <div class="big num">${sc[0]}–${sc[1]}</div>
        <div class="muted">Games <b class="num" style="color:var(--text)">${won[0]}–${won[1]}</b></div>
        ${m.config.changeEnds ? `<div class="pill" style="margin-top:10px">${icon('swap')} Change ends</div>` : ''}
        ${adv() && br && br.dur ? `<div style="margin-top:12px" class="clk cd ${br.run ? 'running' : 'paused'}" data-act="tgl-timer" data-tid="m:break">Break <b class="num" data-tv="m:break">${fmt(TT.tValue(br), true)}</b></div>` : ''}
        ${pend ? `<p class="small" style="color:var(--warn)">${pend} penalty point(s) will be applied at the start of the next game.</p>` : ''}
        ${serverPick}
        <button class="btn ghost block" data-act="undo" style="margin-top:6px">${icon('undo')} Undo last point</button>
      </div></div>`;
    }
    if (m.status === 'finished') {
      const w = m.winner;
      const games = m.games.filter((x) => x.points.length).map((x) => TT.score(x).join('–')).join(' · ');
      return `<div class="overlay"><div class="ov-card">
        <div style="color:var(--warn)">${icon('trophy')}</div>
        ${w !== null ? `<div class="muted small">Winner${m.endReason && m.endReason !== 'played' ? ' · ' + esc(m.endReason) : ''}</div>
        <h3 style="color:${m.teams[w].color}">${esc(TT.teamName(m, w))}</h3>` : `<h3>Match ${esc(m.endReason || 'ended')}</h3>`}
        <div class="big num">${won[0]}–${won[1]}</div>
        <div class="muted small num">${games}</div>
        <div class="btns two">
          <button class="btn" data-act="summary">${icon('chart')} Summary</button>
          <button class="btn" data-act="share">${icon('share')} Share</button>
          <button class="btn" data-act="rematch">${icon('reset')} Rematch</button>
          <button class="btn primary" data-act="new-match">${icon('plus')} New match</button>
        </div>
        <button class="btn ghost block" data-act="undo" style="margin-top:6px">${icon('undo')} Undo last action</button>
      </div></div>`;
    }
    return '';
  }

  /* ---- Board actions ---- */
  function handleEvents(m, events) {
    if (!events || !events.length) return;
    if (events.includes('matchWon')) { feedback('game'); toast(`🏆 ${TT.teamName(m, m.winner)} wins the match!`, 3000); return; }
    if (events.includes('gameWon')) { feedback('game'); return; }
    if (events.includes('changeEnds')) { feedback('ends'); toast('↔ Change ends — deciding game', 3000); return; }
    if (events.includes('towel') && db.prefs.towelHints) toast('Towel break allowed', 1400);
  }
  function scorePoint(m, team) {
    if (m.status === 'finished' || m.status === 'break') return;
    const ev = commit(m, () => TT.addPoint(m, team));
    lastScored = team;
    feedback('point');
    render();
    handleEvents(m, ev);
  }
  function minusPoint(m, team) {
    const doIt = () => {
      const ok = commit(m, () => TT.removePoint(m, team));
      if (!ok) { hist(m.id).u.pop(); toast('No point to remove'); return; }
      feedback('minus');
      render();
    };
    if (db.prefs.confirmMinus) confirmSheet('Remove point?', `Remove the last point won by <b>${esc(TT.teamName(m, team))}</b>?`, 'Remove', doIt, true);
    else doIt();
  }
  function onMatchFinished(m) {
    m.timers.forEach(TT.tPause);
  }

  function openCards(m, team) {
    const dbl = TT.isDoubles(m);
    let who = '0';
    const draw = (sheet) => {
      const isCoach = who === 'coach';
      const sug = TT.suggestCard(m, team);
      const types = isCoach ? ['CY', 'CR'] : ['Y', 'YR1', 'YR2', 'R'];
      const given = m.cards.filter((c) => c.team === team);
      const whoOpts = (dbl ? [['0', m.teams[team].players[0]], ['1', m.teams[team].players[1]]] : [['0', 'Player']]).concat([['coach', 'Coach']]);
      $('.sheet-body', sheet).innerHTML = `
        <div class="seg who-tabs">${whoOpts.map(([v, l]) => `<button class="${who === v ? 'on' : ''}" data-who="${v}">${esc(l)}</button>`).join('')}</div>
        <div class="card-grid">${types.map((tp) => {
          const ct = TT.CARD_TYPES[tp];
          return `<button class="card-opt ${!isCoach && tp === sug ? 'sug' : ''}" data-card="${tp}"><i class="big-card ${tp}"></i><div><b>${ct.label}</b><span>${ct.desc}${!isCoach && tp === sug ? ' · suggested' : ''}</span></div></button>`;
        }).join('')}</div>
        <p class="muted small">Misconduct escalates Yellow → Yellow+Red (1 pt) → Yellow+Red (2 pts) → referee. Penalty points go to the opponent and carry over between games.</p>
        ${given.length ? `<div class="section-title" style="margin-top:14px">Cards given</div><div class="event-list">${given.map((c) =>
          `<div class="ev"><i class="mini-card ${c.type}"></i><span>${TT.CARD_TYPES[c.type].label}${c.type === 'YR1' || c.type === 'YR2' ? ' (' + TT.CARD_TYPES[c.type].penalty + ' pt)' : ''}</span>
          <span class="muted small">${c.who === 'coach' ? 'Coach · ' : dbl && c.who !== null ? esc(m.teams[team].players[+c.who]) + ' · ' : ''}G${c.game} at ${c.score.join('-')}</span></div>`).join('')}</div>` : ''}
        <div class="section-title" style="margin-top:14px">Referee decision</div>
        <button class="btn danger block" data-dq="1">${icon('flag')} Disqualify — award match to opponent</button>`;
    };
    openSheet(`Cards · <span style="color:${m.teams[team].color}">${esc(TT.teamName(m, team))}</span>`, '', {
      onMount: (sheet) => {
        draw(sheet);
        sheet.addEventListener('click', (e) => {
          const w = e.target.closest('[data-who]');
          if (w) { who = w.dataset.who; draw(sheet); return; }
          const c = e.target.closest('[data-card]');
          if (c) {
            const type = c.dataset.card;
            const ev = commit(m, () => TT.addCard(m, team, type, who));
            closeSheet(true);
            const ct = TT.CARD_TYPES[type];
            toast(`${ct.label} card · ${TT.teamName(m, team)}${ct.penalty ? ' — ' + ct.penalty + ' pt to opponent' : ''}`, 2600);
            vibrate([30, 50, 30]);
            render();
            handleEvents(m, ev);
            return;
          }
          if (e.target.closest('[data-dq]')) {
            confirmSheet('Disqualify?', `Award the match to <b>${esc(TT.teamName(m, 1 - team))}</b>? This ends the match.`, 'Disqualify', () => {
              commit(m, () => TT.finishMatch(m, 1 - team, 'disqualified'));
              render();
            }, true);
          }
        });
      }
    });
  }

  function timerRowsHTML(list, ctx) {
    return list.map((t) => {
      const v = TT.tValue(t);
      const down = t.kind === 'down';
      const pct = down && t.dur ? Math.min(100, (TT.tElapsed(t) / t.dur) * 100) : 0;
      return `<div class="timer-row ${down ? 'cd' : ''} ${t.run ? 'running' : ''} ${t.done ? 'done' : ''}" data-trow="${ctx}:${t.id}">
        <div><div class="tl">${down ? icon('timer') : icon('history')}${esc(t.label)}${down ? ` · ${fmt(t.dur, true)}` : ''}</div>
          <div class="tv" data-tv="${ctx}:${t.id}">${fmt(v, down)}</div></div>
        <div class="tb">
          <button data-act="tgl-timer" data-tid="${ctx}:${t.id}" class="${t.run ? 'stop' : 'go'}" aria-label="${t.run ? 'Pause' : 'Start'}">${icon(t.run ? 'pause' : 'play')}</button>
          <button data-act="reset-timer" data-tid="${ctx}:${t.id}" aria-label="Reset">${icon('reset')}</button>
          ${!t.system ? `<button data-act="del-timer" data-tid="${ctx}:${t.id}" aria-label="Delete">${icon('trash')}</button>` : ''}
        </div>
        ${down ? `<div class="bar"><i data-tbar="${ctx}:${t.id}" style="width:${pct}%"></i></div>` : ''}
      </div>`;
    }).join('');
  }
  function addTimerFormHTML() {
    return `<div class="section-title">Add timer</div>
      <div class="card"><div class="field"><input id="nt-label" placeholder="Label (e.g. Medical, Ball change)" maxlength="30"></div>
      <div class="chips" id="nt-chips">
        <button class="chip" data-nt="up">Stopwatch</button>
        ${[0.5, 1, 2, 5, 10, 15].map((mi) => `<button class="chip" data-nt="${mi}">${mi < 1 ? '30 s' : mi + ' min'}</button>`).join('')}
      </div></div>`;
  }
  function timerList(ctx) {
    if (ctx === 'g') return db.timers;
    const m = boardMatch() || getMatch(view.id);
    return m ? m.timers : [];
  }
  function findTimer(tid) {
    const [ctx, id] = tid.split(':');
    const list = timerList(ctx);
    return { ctx, list, t: list.find((x) => x.id === id), m: ctx === 'm' ? (boardMatch() || null) : null };
  }
  function addTimerFrom(ctx, kind, label) {
    const list = timerList(ctx);
    const n = list.filter((t) => !t.system).length + 1;
    const t = kind === 'up'
      ? TT.makeTimer(TT.uid(), label || 'Stopwatch ' + n, 'up', 0)
      : TT.makeTimer(TT.uid(), label || 'Countdown ' + fmt(kind * 60000, true), 'down', kind * 60000);
    TT.tStart(t);
    list.push(t);
    save();
  }
  function openTimers(m) {
    const draw = (sheet) => {
      $('.sheet-body', sheet).innerHTML = `<div class="timer-list">${timerRowsHTML(m.timers.filter((t) => !(t.id === 'expedite' && m.expedite)), 'm')}</div>${addTimerFormHTML()}`;
    };
    openSheet('Match timers', '', {
      onMount: (sheet) => {
        draw(sheet);
        sheet.addEventListener('click', (e) => {
          const nt = e.target.closest('[data-nt]');
          if (nt) { addTimerFrom('m', nt.dataset.nt === 'up' ? 'up' : +nt.dataset.nt, $('#nt-label', sheet).value.trim()); draw(sheet); renderClockbar(m); return; }
          if (e.target.closest('[data-act$="-timer"]')) setTimeout(() => { if (sheetOpen()) draw(sheet); }, 0);
        });
      }
    });
  }

  function timerAction(act, tid) {
    const { list, t, m } = findTimer(tid);
    if (!t) return;
    if (act === 'tgl-timer') {
      if (t.run) TT.tPause(t);
      else {
        if (t.kind === 'down' && TT.tValue(t) <= 0) TT.tReset(t);
        TT.tStart(t); t.done = false;
      }
      if (m && t.id === 'timeout' && !t.run) resumeAfterTimeout(m);
    } else if (act === 'reset-timer') {
      TT.tReset(t);
    } else if (act === 'del-timer') {
      const i = list.indexOf(t); if (i >= 0) list.splice(i, 1);
    }
    save();
    if (view.name === 'board') renderBoard();
    else if (view.name === 'timers') renderStopwatches();
  }
  function resumeAfterTimeout(m) {
    const ex = TT.getTimer(m, 'expedite');
    if (ex && !m.expedite && !ex.done && m.status === 'playing') TT.tStart(ex);
  }

  function openExpedite(m) {
    const g = TT.currentGame(m);
    if (m.expedite || g.expediteAt !== null) {
      openSheet('Expedite system', `<p class="muted" style="margin-top:0">The expedite system is <b style="color:var(--text)">active</b> for the rest of the match.
        Service alternates after each point. If the receiver makes 13 good returns, the receiver wins the point.</p>
        <p class="muted">Use the purple <b>Returns</b> button in the middle of the board to count the receiver's returns.</p>
        <button class="btn block" data-act="sheet-close">OK</button>`);
      return;
    }
    const sc = TT.score(g);
    const can = TT.canExpedite(m);
    openSheet('Expedite system', `<p class="muted" style="margin-top:0">Introduced when a game is unfinished after ${m.config.expediteMin} minutes of play
      (unless both players have scored at least 9 points). Once introduced it stays for the rest of the match.</p>
      ${!can ? `<p style="color:var(--warn)">${m.status !== 'playing' ? 'Only available while a game is in play.' : `Both players have 9+ points (${sc[0]}–${sc[1]}) — expedite should not be introduced.`}</p>` : ''}
      <div class="row"><button class="btn" data-act="sheet-close">Cancel</button>
      <button class="btn primary" id="ex-go" ${m.status === 'playing' ? '' : 'disabled'}>${icon('bolt')} Activate${!can && m.status === 'playing' ? ' anyway' : ''}</button></div>`, {
      onMount: (s) => {
        $('#ex-go', s).onclick = () => {
          commit(m, () => TT.activateExpedite(m));
          closeSheet(true); feedback('ends'); toast('Expedite system activated'); render();
        };
      }
    });
  }

  function countReturn(m) {
    m.returns = (m.returns || 0) + 1;
    vibrate(12); beep(1000 + m.returns * 30, 0.05, 0, 0.1);
    if (m.returns >= 13) {
      const si = TT.serveInfo(m);
      const recv = TT.teamOf(si.receiver);
      toast(`13 returns — point to ${TT.teamName(m, recv)}`, 2500);
      const n = m.returns; m.returns = 0;
      const ev = commit(m, () => TT.addPoint(m, recv, { returns: n }));
      lastScored = recv;
      render(); handleEvents(m, ev);
      return;
    }
    save();
    const b = $('.returns-btn b'); if (b) b.textContent = m.returns;
  }

  function openMore(m) {
    const live = m.status !== 'finished';
    openSheet('Match menu', `<div class="menu-list">
      <button data-m="names">${icon('paddle')} Edit player names</button>
      <button data-m="full">${icon('expand')} Toggle fullscreen</button>
      <button data-m="returns-reset" ${TT.currentGame(m).expediteAt !== null ? '' : 'class="hidden"'}>${icon('reset')} Reset return counter</button>
      <button data-m="share">${icon('share')} Share result image</button>
      <button data-m="summary">${icon('chart')} Match summary</button>
      ${live ? `<button data-m="retire">${icon('flag')} Retirement / walkover</button>` : ''}
      <button data-m="help">${icon('help')} How to use</button>
      <button data-m="feedback"><span class="mi-emoji">💬</span> Send feedback</button>
      <button data-m="tools"><span class="mi-emoji">🏓</span> More table tennis tools</button>
      <button data-m="settings">${icon('gear')} Settings</button>
      <button data-m="home">${icon('history')} Save & leave (resume later)</button>
      <button data-m="delete" class="danger">${icon('trash')} Delete match</button>
    </div>`, {
      onMount: (s) => s.addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]'); if (!b) return;
        const a = b.dataset.m;
        if (a === 'names') return openNames(m);
        if (a === 'full') { closeSheet(true); return toggleFullscreen(); }
        if (a === 'returns-reset') { m.returns = 0; save(); closeSheet(true); return render(); }
        if (a === 'share') { closeSheet(true); return shareMatch(m); }
        if (a === 'summary') { closeSheet(true); return go('match/' + m.id); }
        if (a === 'settings') return go('settings');
        if (a === 'help') { save(); location.href = 'help.html'; return; }
        if (a === 'feedback') { closeSheet(true); return openFeedback(); }
        if (a === 'tools') { save(); location.href = 'tools.html'; return; }
        if (a === 'home') return go('home');
        if (a === 'retire') return openRetire(m);
        if (a === 'delete') return confirmSheet('Delete match?', 'This permanently removes the match and its history.', 'Delete', () => deleteMatch(m.id), true);
      })
    });
  }
  function openRetire(m) {
    openSheet('Retirement / walkover', `<p class="muted" style="margin-top:0">Who is unable to continue? The opponent is awarded the match.</p>
      <div class="stack">${[0, 1].map((t) => `<button class="btn block" style="border-color:${m.teams[t].color}" data-r="${t}">${esc(TT.teamName(m, t))} retires</button>`).join('')}
      <button class="btn block ghost" data-r="wo">Walkover (no play)…</button></div>`, {
      onMount: (s) => s.addEventListener('click', (e) => {
        const b = e.target.closest('[data-r]'); if (!b) return;
        if (b.dataset.r === 'wo') {
          $('.sheet-body', s).innerHTML = `<p class="muted" style="margin-top:0">Who is awarded the walkover?</p><div class="stack">${[0, 1].map((t) =>
            `<button class="btn block" style="border-color:${m.teams[t].color}" data-w="${t}">${esc(TT.teamName(m, t))}</button>`).join('')}</div>`;
          $$('[data-w]', s).forEach((x) => x.onclick = () => { commit(m, () => TT.finishMatch(m, +x.dataset.w, 'walkover')); closeSheet(true); render(); });
          return;
        }
        const t = +b.dataset.r;
        commit(m, () => TT.finishMatch(m, 1 - t, 'retired'));
        closeSheet(true); render();
      })
    });
  }
  function openNames(m) {
    openSheet('Edit players', `${[0, 1].map((t) => `<div class="card team-box" style="--team:${m.teams[t].color};margin-bottom:10px">
      <div class="tb-head"><b>${TT.isDoubles(m) ? 'Pair' : 'Player'} ${t ? 'B' : 'A'}</b>
      <div class="swatches">${COLORS.map((c) => `<button type="button" class="swatch ${c === m.teams[t].color ? 'on' : ''}" style="background:${c}" data-col="${t}|${c}"></button>`).join('')}</div></div>
      <div class="stack">${m.teams[t].players.map((p, j) => `<input data-nm="${t}|${j}" value="${esc(p)}" maxlength="40">`).join('')}</div></div>`).join('')}
      <button class="btn primary block" id="nm-save">Save</button>`, {
      onMount: (s) => {
        s.addEventListener('click', (e) => {
          const c = e.target.closest('[data-col]'); if (!c) return;
          const [t, col] = c.dataset.col.split('|');
          m.teams[+t].color = col;
          $$(`[data-col^="${t}|"]`, s).forEach((x) => x.classList.toggle('on', x === c));
        });
        $('#nm-save', s).onclick = () => {
          $$('[data-nm]', s).forEach((i) => { const [t, j] = i.dataset.nm.split('|'); m.teams[+t].players[+j] = i.value.trim() || m.teams[+t].players[+j]; });
          m.updatedAt = Date.now(); save(); closeSheet(true); render();
        };
      }
    });
  }
  function toggleFullscreen() {
    const d = document;
    try {
      if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen).call(d.documentElement);
    } catch (e) { toast('Fullscreen not supported here'); }
  }
  /* ---------- Share image (canvas, works offline) ---------- */
  const IMG_FONT = '"SF Pro Rounded", ui-rounded, "Segoe UI Variable Display", "Segoe UI", Roboto, system-ui, sans-serif';
  function rrect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function fitText(c, text, maxW, size, weight, min) {
    let sz = size;
    do { c.font = `${weight} ${sz}px ${IMG_FONT}`; if (c.measureText(text).width <= maxW) return text; sz -= 2; } while (sz > (min || 28));
    let t = text;
    while (t.length > 1 && c.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function drawResultImage(m) {
    const W = 1080, H = 1350, P = 80;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const won = TT.gamesWon(m), st = TT.stats(m);
    const played = m.games.filter((g) => g.points.length);
    const scores = played.map((g) => TT.score(g));
    const fin = m.status === 'finished', w = fin ? m.winner : null;
    const ACC = '#ff7a1a', TXT = '#eef1ff', MUT = '#8f99c2', SURF = '#151d3a', SURF2 = '#1c2647', GOOD = '#2bd98f';
    // background
    const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#111832'); bg.addColorStop(1, '#070b17');
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    const glow = c.createRadialGradient(W - 120, 140, 10, W - 120, 140, 520);
    glow.addColorStop(0, 'rgba(255,122,26,.35)'); glow.addColorStop(1, 'rgba(255,122,26,0)');
    c.fillStyle = glow; c.fillRect(0, 0, W, H);
    // ball
    const ball = c.createRadialGradient(W - 150, 150, 8, W - 135, 165, 62);
    ball.addColorStop(0, '#ffd2ad'); ball.addColorStop(.45, ACC); ball.addColorStop(1, '#c44d00');
    c.fillStyle = ball; c.beginPath(); c.arc(W - 140, 160, 58, 0, Math.PI * 2); c.fill();
    c.textBaseline = 'alphabetic';
    // brand + status
    c.fillStyle = ACC; c.font = `800 30px ${IMG_FONT}`; c.fillText('TT UMPIRE', P, P + 30);
    const status = fin ? ('FINAL' + (m.endReason && m.endReason !== 'played' ? ' · ' + m.endReason.toUpperCase() : ''))
      : m.status === 'ready' ? 'NOT STARTED' : 'LIVE · GAME ' + Math.max(played.length, 1);
    c.font = `800 26px ${IMG_FONT}`;
    const sw = c.measureText(status).width + 44;
    rrect(c, P, P + 56, sw, 50, 25); c.fillStyle = fin ? 'rgba(255,255,255,.08)' : 'rgba(43,217,143,.16)'; c.fill();
    c.fillStyle = fin ? TXT : GOOD; c.fillText(status, P + 22, P + 90);
    // event line
    const evt = [m.event, m.round, m.table ? 'Table ' + m.table : ''].filter(Boolean).join('  ·  ');
    let y = P + 170;
    if (evt) { c.fillStyle = MUT; c.fillText(fitText(c, evt, W - P * 2 - 180, 34, 600, 24), P, y); }
    // players block
    y = 330;
    [0, 1].forEach((t) => {
      const top = y + t * 190, isW = w === t, isL = w !== null && !isW;
      rrect(c, P, top, W - P * 2, 160, 32); c.fillStyle = isW ? 'rgba(255,122,26,.10)' : SURF; c.fill();
      if (isW) { c.strokeStyle = 'rgba(255,122,26,.55)'; c.lineWidth = 3; c.stroke(); }
      c.fillStyle = m.teams[t].color; rrect(c, P + 30, top + 40, 12, 80, 6); c.fill();
      c.textAlign = 'right'; c.fillStyle = isW ? ACC : isL ? MUT : TXT; c.font = `900 110px ${IMG_FONT}`;
      c.fillText(String(won[t]), W - P - 40, top + 118);
      const numW = c.measureText(String(won[t])).width;
      if (isW) { c.fillStyle = ACC; c.font = `800 22px ${IMG_FONT}`; c.fillText('WINNER', W - P - 40 - numW - 24, top + 90); }
      c.textAlign = 'left'; c.fillStyle = isL ? MUT : TXT;
      const maxW = W - P * 2 - 112 - numW - (isW ? 150 : 30);
      const full = TT.teamName(m, t);
      c.font = `800 46px ${IMG_FONT}`;
      if (TT.isDoubles(m) && c.measureText(full).width > maxW) {
        m.teams[t].players.forEach((pl, k) => c.fillText(fitText(c, pl, maxW, 40, 800, 28), P + 72, top + 72 + k * 50));
      } else c.fillText(fitText(c, full, maxW, 58, 800, 32), P + 72, top + 100);
    });
    // scorecard
    y = 740;
    c.fillStyle = MUT; c.font = `800 24px ${IMG_FONT}`;
    c.fillText('GAME SCORES', P, y);
    c.textAlign = 'right';
    c.fillText((m.config.bestOf > 1 ? 'BEST OF ' + m.config.bestOf : '1 GAME') + ' · ' + m.config.points + ' PTS', W - P, y); c.textAlign = 'left';
    y += 30;
    const n = Math.max(scores.length, 1), labelW = 220, gap = 14;
    const cw = Math.min(150, (W - P * 2 - labelW - gap * (n - 1)) / n);
    const gx = (i) => W - P - (n - i) * cw - (n - 1 - i) * gap;
    rrect(c, P - 20, y, W - P * 2 + 40, 330, 32); c.fillStyle = 'rgba(255,255,255,.035)'; c.fill();
    c.textAlign = 'center'; c.font = `800 24px ${IMG_FONT}`; c.fillStyle = MUT;
    scores.forEach((_, i) => c.fillText('G' + (i + 1), gx(i) + cw / 2, y + 60));
    c.textAlign = 'left';
    [0, 1].forEach((t) => {
      const ry = y + 90 + t * 110;
      c.fillStyle = m.teams[t].color; c.beginPath(); c.arc(P + 14, ry + 46, 12, 0, Math.PI * 2); c.fill();
      const lw = labelW - 50 + (n < 4 ? 120 : 0);
      let lbl = TT.teamName(m, t);
      c.font = `700 30px ${IMG_FONT}`;
      if (TT.isDoubles(m) && c.measureText(lbl).width > lw) lbl = m.teams[t].players.map((x) => x.split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join('')).join(' / ');
      c.fillStyle = TXT; c.fillText(fitText(c, lbl, lw, 34, 700, 22), P + 40, ry + 58);
      scores.forEach((sc, i) => {
        const gw = sc[t] > sc[1 - t], cur = !fin && i === scores.length - 1;
        rrect(c, gx(i), ry, cw, 92, 22);
        c.fillStyle = cur ? 'rgba(43,217,143,.16)' : gw ? SURF2 : 'rgba(255,255,255,.04)'; c.fill();
        if (cur) { c.strokeStyle = 'rgba(43,217,143,.6)'; c.lineWidth = 3; c.stroke(); }
        else if (gw) { c.fillStyle = m.teams[t].color; rrect(c, gx(i) + cw / 2 - 18, ry + 78, 36, 6, 3); c.fill(); }
        c.textAlign = 'center'; c.fillStyle = cur ? GOOD : gw ? TXT : MUT;
        c.font = `${gw || cur ? 900 : 600} ${cw < 110 ? 44 : 52}px ${IMG_FONT}`;
        c.fillText(String(sc[t]), gx(i) + cw / 2, ry + 64); c.textAlign = 'left';
      });
      if (!scores.length) { c.fillStyle = MUT; c.textAlign = 'right'; c.fillText('–', W - P - 20, ry + 60); c.textAlign = 'left'; }
    });
    // stats strip
    y = 1150;
    const items = [
      ['Duration', st.duration >= 60000 ? fmtDur(st.duration) : '–'],
      ['Points won', st.points[0] + ' – ' + st.points[1]],
      ['Longest run', st.bestRun[0] + ' – ' + st.bestRun[1]]
    ];
    const iw = (W - P * 2) / 3;
    items.forEach(([k, v], i) => {
      const x = P + i * iw;
      c.fillStyle = MUT; c.font = `700 24px ${IMG_FONT}`; c.fillText(k.toUpperCase(), x, y);
      c.fillStyle = TXT; c.font = `800 44px ${IMG_FONT}`; c.fillText(v, x, y + 54);
    });
    // footer
    c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(P, H - 92, W - P * 2, 2);
    c.fillStyle = MUT; c.font = `600 24px ${IMG_FONT}`;
    c.fillText(new Date(m.createdAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }), P, H - 46);
    c.textAlign = 'right'; c.fillText('Scored with TT Umpire' + (location.host ? ' · ' + location.host : ''), W - P, H - 46); c.textAlign = 'left';
    return cv;
  }
  function imageFileName(m) {
    const slug = (TT.teamName(m, 0) + '-vs-' + TT.teamName(m, 1)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    return (slug || 'match') + '.png';
  }
  function shareMatch(m) {
    const text = TT.summaryText(m);
    const cv = drawResultImage(m);
    const url = cv.toDataURL('image/png');
    let file = null;
    cv.toBlob((b) => { if (b) file = new File([b], imageFileName(m), { type: 'image/png' }); }, 'image/png');
    const canFiles = () => file && navigator.canShare && navigator.canShare({ files: [file] });
    openSheet('Share result', `<img class="share-img" src="${url}" alt="Result image: ${esc(text.replace(/\n/g, '. '))}">
      <div class="btns two" style="margin-top:12px">
        <button class="btn primary" data-sh="image">${icon('share')} Share image</button>
        <button class="btn" data-sh="save">${icon('download')} Save image</button>
      </div>
      <button class="btn ghost block" data-sh="text" style="margin-top:6px">Share as text instead</button>`, {
      onMount: (el) => el.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-sh]'); if (!btn) return;
        const a = btn.dataset.sh;
        if (a === 'save' || (a === 'image' && !canFiles())) {
          const l = document.createElement('a'); l.href = url; l.download = imageFileName(m);
          document.body.appendChild(l); l.click(); l.remove();
          toast(a === 'image' ? 'Sharing images isn’t supported here — image saved instead' : 'Image saved');
          return;
        }
        if (a === 'image') {
          try { await navigator.share({ files: [file], title: 'Match result', text }); } catch (err) { /* cancelled */ }
          return;
        }
        try {
          if (navigator.share) { await navigator.share({ title: 'Match result', text }); return; }
        } catch (err) { if (err && err.name === 'AbortError') return; }
        try { await navigator.clipboard.writeText(text); toast('Result copied to clipboard'); }
        catch (err) { toast('Could not share text'); }
      })
    });
  }
  function deleteMatch(id) {
    db.matches = db.matches.filter((m) => m.id !== id);
    dropHist(id); save(); toast('Match deleted');
    go(view.name === 'match' ? 'history' : 'home');
  }
  function rematch(m) { setup = freshSetup(m); go('setup'); }

  /* ---- Gestures on score panels ---- */
  /* ---- Keyboard (for tablets with keyboards / desktop) ---- */
  document.addEventListener('keydown', (e) => {
    const tgt = (e.composedPath && e.composedPath()[0]) || e.target; // typing in the feedback form (shadow DOM) must not score
    if (view.name !== 'board' || (tgt.matches && tgt.matches('input, textarea, select, [contenteditable]'))) return;
    const m = boardMatch(); if (!m) return;
    if (e.key === 'Escape' && sheetOpen()) return closeSheet();
    if (sheetOpen()) return;
    const leftTeam = m.swapped ? 1 : 0;
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') { e.preventDefault(); e.shiftKey ? minusPoint(m, leftTeam) : scorePoint(m, leftTeam); }
    else if (k === 'arrowright' || k === 'l') { e.preventDefault(); e.shiftKey ? minusPoint(m, 1 - leftTeam) : scorePoint(m, 1 - leftTeam); }
    else if ((k === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey) || k === 'y') { e.preventDefault(); redo(m); }
    else if (k === 'z' || k === 'u' || k === 'backspace') { e.preventDefault(); undo(m); }
    else if (k === 's') { doSwap(m); }
    else if (k === 'r' && TT.currentGame(m).expediteAt !== null) countReturn(m);
    else if (k === ' ' || k === 'enter') {
      e.preventDefault();
      if (m.status === 'ready') { commit(m, () => TT.startMatch(m)); render(); }
      else if (m.status === 'break' && !TT.isDoubles(m)) startNext(m);
    }
  });
  function doSwap(m) { m.swapped = !m.swapped; m.updatedAt = Date.now(); save(); vibrate(15); render(); }
  function boardToss(m) {
    const r = Math.random() < 0.5 ? 0 : 1;
    beep(700, 0.05); beep(900, 0.05, 0.3); beep(1200, 0.12, 0.8);
    toast('🪙 Tossing…', 800);
    setTimeout(() => {
      TT.setFirstServe(m, r + '-0'); save(); render();
      toast(`${TT.teamName(m, r)} won the toss — set to serve. Tap another player if they choose to receive.`, 3600);
    }, 900);
  }
  function startNext(m, server, receiver) {
    nextPick = null;
    const ev = commit(m, () => TT.startNextGame(m, server, receiver));
    feedback('point'); render(); handleEvents(m, ev);
  }

  /* ================= HISTORY ================= */
  const histState = { filter: 'all', q: '' };
  function renderHistory() {
    const q = histState.q.toLowerCase();
    let list = db.matches.slice().sort((a, b) => (b.finishedAt || b.updatedAt) - (a.finishedAt || a.updatedAt));
    if (histState.filter === 'live') list = list.filter((m) => m.status !== 'finished');
    if (histState.filter === 'done') list = list.filter((m) => m.status === 'finished');
    if (q) list = list.filter((m) => (m.teams.map((t) => t.players.join(' ')).join(' ') + ' ' + m.event + ' ' + m.round + ' ' + m.table).toLowerCase().includes(q));
    // group by day
    let lastDay = '';
    const items = list.map((m) => {
      const day = new Date(m.createdAt).toDateString();
      const head = day !== lastDay ? `<div class="section-title">${new Date(m.createdAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</div>` : '';
      lastDay = day;
      return head + matchItem(m);
    }).join('');
    const total = db.matches.length, fin = db.matches.filter((m) => m.status === 'finished').length;
    app.innerHTML = `<div class="page">
      <div class="page-head"><button class="icon-btn" data-act="go" data-to="home" aria-label="Back">${icon('back')}</button><h1>Match history</h1>
        <button class="icon-btn" data-act="export" aria-label="Export">${icon('download')}</button>
        <button class="icon-btn" data-act="import" aria-label="Import">${icon('upload')}</button></div>
      <div class="field">${seg('hfilter', [['all', `All (${total})`], ['live', `Live (${total - fin})`], ['done', `Finished (${fin})`]], histState.filter)}</div>
      <input class="search" type="search" id="hsearch" placeholder="Search players, event, table…" value="${esc(histState.q)}">
      <div id="hlist">${items || '<div class="empty">No matches found.</div>'}</div>
      ${fin ? `<button class="btn danger block" data-act="clear-finished" style="margin-top:20px">${icon('trash')} Delete all finished matches</button>` : ''}
    </div>`;
    const s = $('#hsearch');
    s.oninput = () => { histState.q = s.value; const pos = s.selectionStart; renderHistory(); const n = $('#hsearch'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
  }

  function exportData(matches) {
    const data = { app: 'tt-umpire-scoreboard', version: 1, exportedAt: new Date().toISOString(), matches: matches || db.matches };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tt-matches-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Exported ' + data.matches.length + ' match(es)');
  }
  function importData() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const data = JSON.parse(r.result);
          const list = Array.isArray(data) ? data : data.matches;
          if (!Array.isArray(list)) throw new Error('bad');
          let n = 0;
          list.forEach((m) => {
            if (!m || !m.id || !Array.isArray(m.games) || !Array.isArray(m.teams)) return;
            const i = db.matches.findIndex((x) => x.id === m.id);
            if (i >= 0) db.matches[i] = m; else db.matches.push(m);
            n++;
          });
          save(); render(); toast('Imported ' + n + ' match(es)');
        } catch (e) { toast('That file is not a valid export'); }
      };
      r.readAsText(f);
    };
    inp.click();
  }

  /* ================= DETAIL ================= */
  function leadChart(m, gm) {
    const lead = gm.lead;
    const W = 300, H = 90, n = Math.max(lead.length - 1, 1);
    const max = Math.max(3, ...lead.map(Math.abs));
    const x = (i) => (i / n) * W, y = (v) => H / 2 - (v / max) * (H / 2 - 6);
    const pts = lead.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const area = `M0,${H / 2} L${pts.split(' ').join(' L')} L${W},${H / 2} Z`;
    const id = 'c' + Math.random().toString(36).slice(2, 7);
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Point lead progression">
      <defs><clipPath id="${id}a"><rect x="0" y="0" width="${W}" height="${H / 2}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
      <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="currentColor" stroke-opacity=".2" stroke-dasharray="3 3"/>
      <path d="${area}" fill="${m.teams[0].color}" fill-opacity=".28" clip-path="url(#${id}a)"/>
      <path d="${area}" fill="${m.teams[1].color}" fill-opacity=".28" clip-path="url(#${id}b)"/>
      <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }
  function renderDetail() {
    const m = getMatch(view.id);
    if (!m) return go('history');
    const st = TT.stats(m);
    const won = TT.gamesWon(m);
    const games = m.games.map((g, i) => ({ g, i, s: st.games[i] })).filter((x) => x.g.points.length || x.g.winner !== null);
    const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '–');
    const statRow = (label, a, b, va, vb) => {
      const tot = (va || 0) + (vb || 0);
      return `<div class="sv num">${a}</div><div class="sl">${label}</div><div class="sv r num">${b}</div>
        <div class="stat-bar"><i style="width:${tot ? (va / tot) * 100 : 50}%;background:${m.teams[0].color}"></i><i style="flex:1;background:${m.teams[1].color}"></i></div>`;
    };
    const cards = m.cards.slice().sort((a, b) => a.t - b.t);
    const meta = [m.event, m.round, m.table ? 'Table ' + m.table : '', m.umpire ? 'Umpire: ' + m.umpire : ''].filter(Boolean).join(' · ');
    app.innerHTML = `<div class="page">
      <div class="page-head"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back')}</button><h1>Match summary</h1>
        <button class="icon-btn" data-act="share" aria-label="Share">${icon('share')}</button></div>
      <div class="card result-head">
        <div class="muted small">${esc(meta || (TT.isDoubles(m) ? 'Doubles' : 'Singles'))}</div>
        <div class="rh-names" style="margin-top:10px">
          <div class="rh-n" style="color:${m.teams[0].color}">${esc(TT.teamName(m, 0))}${m.winner === 0 ? ' 🏆' : ''}</div>
          <div class="rh-s">${won[0]}–${won[1]}</div>
          <div class="rh-n" style="color:${m.teams[1].color}">${esc(TT.teamName(m, 1))}${m.winner === 1 ? ' 🏆' : ''}</div>
        </div>
        <div class="muted small" style="margin-top:8px">${esc(fmtDate(m.createdAt))}${st.duration ? ' · ' + fmtDur(st.duration) : ''} · Best of ${m.config.bestOf} · ${m.config.points} pts${m.config.deuce ? '' : ' · no deuce'}
        ${m.status !== 'finished' ? ' · <span class="pill live">In progress</span>' : m.endReason !== 'played' ? ' · <span class="pill">' + esc(m.endReason) + '</span>' : ''}</div>
        ${m.status !== 'finished' ? `<button class="btn primary block" style="margin-top:14px" data-act="resume" data-id="${m.id}">${icon('play')} Resume scoring</button>` : ''}
      </div>

      <div class="section-title st-row"><span>Games</span>${modeSeg()}</div>
      <div class="card"><table class="games-table"><thead><tr><th>Game</th><th style="color:${m.teams[0].color}">${esc(m.teams[0].players[0])}${TT.isDoubles(m) ? ' /…' : ''}</th><th style="color:${m.teams[1].color}">${esc(m.teams[1].players[0])}${TT.isDoubles(m) ? ' /…' : ''}</th><th>Time</th></tr></thead>
        <tbody>${games.map(({ g, i, s }) => `<tr><td>G${i + 1}</td><td class="num ${g.winner === 0 ? 'w' : ''}">${s.score[0]}</td><td class="num ${g.winner === 1 ? 'w' : ''}">${s.score[1]}</td><td class="muted small">${s.duration ? fmt(s.duration) : '–'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No points played</td></tr>'}</tbody></table></div>

      ${adv() ? '' : '<!--'}${games.length ? `<div class="section-title">Momentum</div><div class="card">${games.map(({ i, s }) => `<div class="chart-wrap">
        <div class="cl"><span>Game ${i + 1}</span><span class="num">${s.score[0]}–${s.score[1]}</span></div>${leadChart(m, s)}</div>`).join('')}
        <p class="muted small" style="margin-bottom:0">Above the line: <span style="color:${m.teams[0].color}">${esc(TT.teamName(m, 0))}</span> leads · below: <span style="color:${m.teams[1].color}">${esc(TT.teamName(m, 1))}</span></p></div>` : ''}

      <div class="section-title">Statistics</div>
      <div class="card"><div class="stat-grid">
        ${statRow('Total points', st.points[0], st.points[1], st.points[0], st.points[1])}
        ${statRow('Won on serve', `${st.serveWon[0]}/${st.servePts[0]} · ${pct(st.serveWon[0], st.servePts[0])}`, `${pct(st.serveWon[1], st.servePts[1])} · ${st.serveWon[1]}/${st.servePts[1]}`, st.servePts[0] ? st.serveWon[0] / st.servePts[0] : 0, st.servePts[1] ? st.serveWon[1] / st.servePts[1] : 0)}
        ${statRow('Won on receive', `${st.recvWon[0]}/${st.recvPts[0]}`, `${st.recvWon[1]}/${st.recvPts[1]}`, st.recvPts[0] ? st.recvWon[0] / st.recvPts[0] : 0, st.recvPts[1] ? st.recvWon[1] / st.recvPts[1] : 0)}
        ${statRow('Longest run', st.bestRun[0], st.bestRun[1], st.bestRun[0], st.bestRun[1])}
        ${statRow('Penalty points won', st.penalty[0], st.penalty[1], st.penalty[0], st.penalty[1])}
        ${statRow('Time-outs used', m.timeoutsUsed[0], m.timeoutsUsed[1], m.timeoutsUsed[0], m.timeoutsUsed[1])}
      </div></div>${adv() ? '' : '-->'}

      ${adv() || cards.length ? `<div class="section-title">Cards & time-outs</div>
      <div class="card">${cards.length ? `<div class="event-list">${cards.map((c) => `<div class="ev"><i class="mini-card ${c.type}"></i>
        <span><b style="color:${m.teams[c.team].color}">${esc(c.who === 'coach' ? 'Coach (' + TT.teamName(m, c.team) + ')' : (TT.isDoubles(m) && c.who !== null && c.who !== undefined ? m.teams[c.team].players[+c.who] : TT.teamName(m, c.team)))}</b> · ${TT.CARD_TYPES[c.type].label} — ${TT.CARD_TYPES[c.type].desc}</span>
        <span class="muted small" style="margin-left:auto">G${c.game} ${c.score.join('-')}</span></div>`).join('')}</div>` : '<div class="muted">None</div>'}</div>` : ''}

      <div class="section-title">Actions</div>
      <div class="stack">
        <button class="btn block" data-act="rematch">${icon('reset')} Rematch (same players & rules)</button>
        <button class="btn block" data-act="export-one">${icon('download')} Export this match (JSON)</button>
        <button class="btn danger block" data-act="delete" data-id="${m.id}">${icon('trash')} Delete match</button>
      </div>
    </div>`;
  }

  /* ================= SETTINGS ================= */
  function renderSettings() {
    const p = db.prefs;
    let used = 0;
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('ttsb')) used += (localStorage.getItem(k) || '').length; } } catch (e) { /* ignore */ }
    const pt = (k, title, sub) => `<div class="toggle-row"><div class="tr-text"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>
      <label class="switch"><input type="checkbox" data-act="pref" data-k="${k}" ${p[k] ? 'checked' : ''}><span></span></label></div>`;
    app.innerHTML = `<div class="page">
      <div class="page-head"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back')}</button><h1>Settings</h1></div>
      <div class="section-title">Appearance</div>
      <div class="card"><div class="field" style="margin:0">${seg('theme', [['dark', 'Dark'], ['light', 'Light']], p.theme)}</div></div>
      <div class="section-title">Scoring</div>
      <div class="card">
        ${pt('advanced', 'Advanced features', 'Cards, time-outs, timers, expedite and detailed stats')}
        ${pt('confirmMinus', 'Confirm point removal', 'Ask before removing a point')}
        ${pt('towelHints', 'Towel break hints', 'Notify every 6 points')}
      </div>
      <div class="section-title">Feedback</div>
      <div class="card">
        ${pt('sound', 'Sounds', 'Point clicks, game end and timer alarms')}
        ${pt('vibrate', 'Vibration', 'Haptic feedback on supported phones')}
        ${pt('keepAwake', 'Keep screen awake', 'Prevent the screen from sleeping on the scoreboard')}
      </div>
      <div class="section-title">Data</div>
      <div class="card">
        <p class="muted" style="margin-top:0">${db.matches.length} match(es) stored on this device · ${(used / 1024).toFixed(1)} KB used. Everything stays in this browser's local storage — no account or internet needed.</p>
        <div class="row"><button class="btn" data-act="export">${icon('download')} Export</button><button class="btn" data-act="import">${icon('upload')} Import</button></div>
        <button class="btn danger block" style="margin-top:10px" data-act="wipe">${icon('trash')} Erase all data</button>
      </div>
      <div class="section-title">Keyboard shortcuts</div>
      <div class="card small muted">← / A: point left · → / L: point right · Shift + arrow: remove point · Z / U: undo · Y: redo · S: swap ends · R: count return (expedite) · Space: start / next game</div>
      <div class="section-title">Help</div>
      <div class="card"><a class="btn block" href="help.html" style="text-decoration:none">${icon('help')} How to use — full guide</a></div>
      <div class="section-title">About</div>
      <div class="card small muted">TT Umpire Scoreboard works fully offline. Add it to your home screen for a full-screen app experience. Rules follow common ITTF conventions (service every 2 points, alternate at deuce, change ends, expedite after 10 minutes, card escalation).
        <div style="margin-top:14px;text-align:center"><p style="margin:0 0 10px">Made by @kipergil. If this app helps you, support its development:</p>
        <div class="foot-btns"><a class="kofi" href="https://ko-fi.com/kipergil" target="_blank" rel="noopener"><span class="cup">☕</span> Support on Ko-fi</a>
        <button class="fb-btn" data-act="feedback">💬 Send feedback</button></div>
        <a class="btn block" href="tools.html" style="text-decoration:none;margin-top:12px">🏓 More table tennis tools by @kipergil</a></div></div>
    </div>`;
  }

  /* ================= STOPWATCHES (standalone) ================= */
  function renderStopwatches() {
    app.innerHTML = `<div class="page">
      <div class="page-head"><button class="icon-btn" data-act="go" data-to="home" aria-label="Back">${icon('back')}</button><h1>Stopwatches</h1></div>
      <p class="muted" style="margin-top:-6px">Independent timers for warm-ups, practice drills, breaks or other tables. They keep running when you leave this page.</p>
      <div class="timer-list">${timerRowsHTML(db.timers, 'g') || '<div class="empty">No timers. Add one below.</div>'}</div>
      ${addTimerFormHTML()}
    </div>`;
    $$('[data-nt]').forEach((b) => b.onclick = () => {
      addTimerFrom('g', b.dataset.nt === 'up' ? 'up' : +b.dataset.nt, $('#nt-label').value.trim());
      renderStopwatches();
    });
  }

  /* ================= Global click delegation ================= */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const m = boardMatch() || (view.name === 'match' ? getMatch(view.id) : null);

    if (act === 'sheet-bg') { if (e.target === el) closeSheet(); return; }
    if (act === 'sheet-close') return closeSheet();
    if (act === 'go') return go(el.dataset.to);
    if (act === 'help') { save(); location.href = 'help.html'; return; }
    if (act === 'feedback') return openFeedback();
    if (act === 'mode') {
      db.prefs.advanced = el.dataset.v === undefined ? !db.prefs.advanced : el.dataset.v === '1';
      save(); render();
      toast(db.prefs.advanced ? 'Advanced: cards, time-outs, timers, expedite & stats on' : 'Simple view: scores and serve only', 2200);
      return;
    }
    if (act === 'back') return history.length > 1 ? history.back() : go('home');
    if (act === 'new-match') { setup = null; return go('setup'); }
    if (act === 'open-match') {
      const mm = getMatch(el.dataset.id);
      return go((mm && mm.status !== 'finished' ? 'board/' : 'match/') + el.dataset.id);
    }
    if (act === 'resume') return go('board/' + el.dataset.id);
    if (act === 'tgl-timer' || act === 'reset-timer' || act === 'del-timer') return timerAction(act, el.dataset.tid);
    if (act === 'export') return exportData();
    if (act === 'import') return importData();
    if (act === 'clear-finished') return confirmSheet('Delete finished matches?', 'All finished matches will be removed from this device.', 'Delete', () => {
      db.matches.filter((x) => x.status === 'finished').forEach((x) => dropHist(x.id));
      db.matches = db.matches.filter((x) => x.status !== 'finished'); save(); render();
    }, true);
    if (act === 'wipe') return confirmSheet('Erase everything?', 'All matches, timers and settings on this device will be deleted.', 'Erase', () => {
      Object.keys(localStorage).filter((k) => k.startsWith('ttsb')).forEach((k) => localStorage.removeItem(k));
      db = load(); applyTheme(); go('home'); toast('All data erased');
    }, true);

    // setup
    if (view.name === 'setup') {
      if (act === 'set') { setupSet(el.dataset.k, el.dataset.v); return renderSetup(); }
      if (act === 'step') { setupStep(el.dataset.k, +el.dataset.d); return renderSetup(); }
      if (act === 'preset') { Object.assign(setup.config, PRESETS[el.dataset.k].config); return renderSetup(); }
      if (act === 'color') { setup.teams[+el.dataset.t].color = el.dataset.c; return renderSetup(); }
      if (act === 'start-match') return startFromSetup();
    }
    if (view.name === 'history' && act === 'set') { histState.filter = el.dataset.v; return renderHistory(); }
    if (view.name === 'settings' && act === 'set') { db.prefs.theme = el.dataset.v; save(); applyTheme(); return renderSettings(); }

    if (!m) return;
    // board & detail
    switch (act) {
      case 'plus': return scorePoint(m, +el.dataset.team);
      case 'minus': return minusPoint(m, +el.dataset.team);
      case 'undo': return undo(m);
      case 'redo': return redo(m);
      case 'swap': return doSwap(m);
      case 'timers': return openTimers(m);
      case 'cards': return openCards(m, +el.dataset.team);
      case 'timeout': {
        const t = +el.dataset.team;
        if (!commit(m, () => TT.useTimeout(m, t))) { hist(m.id).u.pop(); return toast('No time-outs left'); }
        feedback('ends'); toast(`Time-out · ${TT.teamName(m, t)} (white card)`); render(); return;
      }
      case 'expedite': return openExpedite(m);
      case 'return': return countReturn(m);
      case 'summary': return go('match/' + m.id);
      case 'more': return openMore(m);
      case 'start': commit(m, () => TT.startMatch(m)); feedback('point'); return render();
      case 'next-game': return startNext(m, nextPick && nextPick.id === m.id ? nextPick.server : null, nextPick && nextPick.id === m.id ? nextPick.receiver : null);
      case 'pick-server': if (TT.setFirstServe(m, el.dataset.v)) { save(); render(); } return;
      case 'pick-receiver': if (TT.setFirstServe(m, TT.serveInfo(m).server, el.dataset.v)) { save(); render(); } return;
      case 'toss-board': return boardToss(m);
      case 'pick-next-server': nextPick.server = el.dataset.v; nextPick.receiver = null; return render();
      case 'pick-next-receiver': nextPick.receiver = el.dataset.v; return render();
      case 'share': return shareMatch(m);
      case 'rematch': return rematch(m);
      case 'export-one': return exportData([m]);
      case 'delete': return confirmSheet('Delete match?', 'This permanently removes the match.', 'Delete', () => deleteMatch(m.id), true);
    }
  });

  // input handlers (no re-render to keep focus)
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (view.name === 'setup' && setup) {
      if (el.dataset.act === 'name') setup.teams[+el.dataset.t].players[+el.dataset.p] = el.value;
      if (el.dataset.act === 'meta') setup[el.dataset.k] = el.value;
    }
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.act === 'set-check' && setup) { setup.config[el.dataset.k] = el.checked; renderSetup(); }
    if (el.dataset.act === 'name' && view.name === 'setup') renderSetup(); // refresh serve picker labels
    if (el.dataset.act === 'pref') { db.prefs[el.dataset.k] = el.checked; save(); if (el.dataset.k === 'keepAwake') setWake(false); }
  });

  /* ================= Ticker ================= */
  function tickList(list, ctx, m) {
    const now = Date.now();
    for (const t of list) {
      if (t.kind === 'down' && t.run && !t.done && TT.tValue(t, now) <= 0) {
        TT.tPause(t); t.acc = t.dur; t.done = true;
        save();
        onTimerDone(t, ctx, m);
      }
      const v = TT.tValue(t, now);
      const txt = fmt(v, t.kind === 'down');
      $$(`[data-tv="${ctx}:${t.id}"]`).forEach((el) => { if (el.textContent !== txt) el.textContent = txt; });
      $$(`[data-tbar="${ctx}:${t.id}"]`).forEach((el) => { el.style.width = (t.dur ? Math.min(100, (TT.tElapsed(t, now) / t.dur) * 100) : 0) + '%'; });
    }
  }
  function onTimerDone(t, ctx, m) {
    feedback('alarm');
    toast(`⏰ ${t.label} time is up`, 3500);
    const b = $('#board') || $('.page');
    if (b) { b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); }
    if (m && t.id === 'timeout') resumeAfterTimeout(m);
    if (m && t.id === 'expedite' && m.status === 'playing' && adv()) {
      setTimeout(() => openExpedite(m), 400);
    }
    if (view.name === 'board') { if (!sheetOpen()) renderBoard(); else renderClockbar(m); }
    else if (view.name === 'timers') renderStopwatches();
  }
  function tick() {
    tickList(db.timers, 'g', null);
    const m = boardMatch();
    if (m) {
      tickList(m.timers, 'm', m);
      const cb = $('#clockbar');
      if (cb && cb.dataset.sig !== clockIds(m).join(',')) renderClockbar(m);
    } else {
      // keep countdowns of other live matches honest (alarms fire when you return)
    }
  }
  setInterval(tick, 250);

  /* ================= Boot ================= */
  applyTheme();
  route();
  window.addEventListener('pagehide', save);

  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache optional */ }));
  }
})();
