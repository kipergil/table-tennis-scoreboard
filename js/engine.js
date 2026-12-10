/*
 * Table tennis rules engine — pure logic, no DOM.
 * Handles scoring, game/match completion, service order (singles & doubles),
 * deuce, expedite system, end changes, cards & penalty points, and timers.
 */
(function (root) {
  'use strict';

  const DEFAULT_CONFIG = {
    format: 'singles',      // 'singles' | 'doubles'
    bestOf: 5,              // games
    points: 11,             // points per game
    deuce: true,            // must win by 2
    servesPerTurn: 2,       // serves before service passes
    changeEnds: true,       // swap ends each game + at half in deciding game
    expedite: true,         // expedite system enabled
    expediteMin: 10,        // minutes before expedite kicks in
    timeouts: 1,            // time-outs per player/pair per match
    warmupSec: 120,
    breakSec: 60,
    timeoutSec: 60,
    medicalSec: 600
  };

  const CARD_TYPES = {
    Y:   { label: 'Yellow',          short: 'Y',   penalty: 0, desc: 'Warning' },
    YR1: { label: 'Yellow + Red',    short: 'YR1', penalty: 1, desc: '1 penalty point' },
    YR2: { label: 'Yellow + Red',    short: 'YR2', penalty: 2, desc: '2 penalty points' },
    R:   { label: 'Red',             short: 'R',   penalty: 0, desc: 'Referred to referee' },
    W:   { label: 'White',           short: 'W',   penalty: 0, desc: 'Time-out' },
    CY:  { label: 'Coach yellow',    short: 'CY',  penalty: 0, desc: 'Coach warning' },
    CR:  { label: 'Coach red',       short: 'CR',  penalty: 0, desc: 'Coach sent away' }
  };

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const teamOf = (pid) => +pid[0];
  const partnerOf = (pid) => pid[0] + '-' + (pid[2] === '0' ? '1' : '0');
  const other = (t) => (t === 0 ? 1 : 0);

  /* ---------------- Timers ---------------- */
  function makeTimer(id, label, kind, durMs, system) {
    return { id, label, kind, dur: durMs || 0, acc: 0, run: null, done: false, system: !!system };
  }
  function tElapsed(t, now) {
    now = now || Date.now();
    return t.acc + (t.run ? now - t.run : 0);
  }
  function tValue(t, now) {
    const e = tElapsed(t, now);
    return t.kind === 'down' ? Math.max(0, t.dur - e) : e;
  }
  function tStart(t) { if (!t.run) { t.run = Date.now(); } }
  function tPause(t) { if (t.run) { t.acc += Date.now() - t.run; t.run = null; } }
  function tReset(t, start) { t.acc = 0; t.run = start ? Date.now() : null; t.done = false; }
  function getTimer(m, id) { return m.timers.find((t) => t.id === id); }

  function systemTimers(cfg) {
    const list = [
      makeTimer('match', 'Match', 'up', 0, true),
      makeTimer('game', 'Game', 'up', 0, true),
      makeTimer('warmup', 'Warm-up', 'down', cfg.warmupSec * 1000, true),
      makeTimer('break', 'Break', 'down', cfg.breakSec * 1000, true),
      makeTimer('timeout', 'Time-out', 'down', cfg.timeoutSec * 1000, true),
      makeTimer('medical', 'Medical', 'down', cfg.medicalSec * 1000, true)
    ];
    if (cfg.expedite) list.splice(2, 0, makeTimer('expedite', 'Expedite', 'down', cfg.expediteMin * 60000, true));
    return list;
  }

  /* ---------------- Match creation ---------------- */
  function createMatch(opts) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, opts.config || {});
    const doubles = cfg.format === 'doubles';
    const teams = (opts.teams || []).map((t, i) => ({
      players: (t.players || []).slice(0, doubles ? 2 : 1).map((n, j) => (n || '').trim() || defaultName(i, j, doubles)),
      color: t.color || (i === 0 ? '#ff5a5f' : '#3b9eff')
    }));
    const m = {
      id: uid(), v: 1,
      createdAt: Date.now(), updatedAt: Date.now(), startedAt: null, finishedAt: null,
      event: opts.event || '', table: opts.table || '', round: opts.round || '', umpire: opts.umpire || '',
      config: cfg, teams,
      firstServer: opts.firstServer || '0-0',
      firstReceiver: opts.firstReceiver || (teamOf(opts.firstServer || '0-0') === 0 ? '1-0' : '0-0'),
      games: [], cards: [], timeoutsUsed: [0, 0], pendingPenalty: [0, 0],
      expedite: false, swapped: !!opts.swapped, status: 'ready', winner: null, endReason: null,
      returns: 0, timers: systemTimers(cfg)
    };
    m.games.push(newGame(initialOrder(m, m.firstServer, m.firstReceiver)));
    return m;
  }
  function defaultName(i, j, doubles) {
    return 'Player ' + (doubles ? (i === 0 ? 'A' : 'B') + (j + 1) : (i === 0 ? 'A' : 'B'));
  }
  function newGame(order) {
    return { points: [], order, startedAt: null, endedAt: null, winner: null, expediteAt: null, halfSwapped: false };
  }
  function initialOrder(m, server, receiver) {
    if (m.config.format !== 'doubles') return [server, server[0] === '0' ? '1-0' : '0-0'];
    if (teamOf(receiver) === teamOf(server)) receiver = (server[0] === '0' ? '1' : '0') + '-0';
    return [server, receiver, partnerOf(server), partnerOf(receiver)];
  }

  /* ---------------- Queries ---------------- */
  const isDoubles = (m) => m.config.format === 'doubles';
  const currentGame = (m) => m.games[m.games.length - 1];
  function score(g) {
    let a = 0, b = 0;
    for (const p of g.points) { if (p.w === 0) a++; else b++; }
    return [a, b];
  }
  function gamesWon(m) {
    const w = [0, 0];
    for (const g of m.games) if (g.winner !== null && g.winner !== undefined) w[g.winner]++;
    return w;
  }
  const gamesToWin = (m) => Math.floor(m.config.bestOf / 2) + 1;
  const isDecidingGame = (m, gi) => gi === m.config.bestOf - 1;
  const halfPoint = (m) => Math.floor(m.config.points / 2);

  function isGameOver(cfg, a, b) {
    const t = cfg.points;
    if (cfg.deuce) return (a >= t || b >= t) && Math.abs(a - b) >= 2;
    return a >= t || b >= t;
  }

  function playerName(m, pid) {
    const t = m.teams[teamOf(pid)];
    return t ? t.players[+pid[2]] || '' : '';
  }
  function teamName(m, team) { return m.teams[team].players.join(' / '); }

  /**
   * Replays the current game's points to work out who serves next.
   * Returns { server, receiver, serveNo, spt, order, single }
   */
  function serveInfo(m, gi) {
    if (gi === undefined) gi = m.games.length - 1;
    const g = m.games[gi];
    const cfg = m.config;
    const order = g.order.slice();
    const len = order.length;
    const deciding = isDecidingGame(m, gi);
    const half = halfPoint(m);
    let turn = 0, inTurn = 0, a = 0, b = 0, swapped = false;
    const singleMode = (i, a, b) =>
      (cfg.deuce && a >= cfg.points - 1 && b >= cfg.points - 1) ||
      (g.expediteAt !== null && g.expediteAt !== undefined && i >= g.expediteAt);
    for (let i = 0; i < g.points.length; i++) {
      if (g.points[i].w === 0) a++; else b++;
      inTurn++;
      const spt = singleMode(i + 1, a, b) ? 1 : cfg.servesPerTurn;
      if (inTurn >= spt) { turn++; inTurn = 0; }
      if (len === 4 && deciding && !swapped && Math.max(a, b) >= half) {
        // receiving pair changes its order of receiving
        const r1 = (turn + 1) % 4, r2 = (turn + 3) % 4;
        const tmp = order[r1]; order[r1] = order[r2]; order[r2] = tmp;
        swapped = true;
      }
    }
    const single = singleMode(g.points.length, a, b);
    return {
      server: order[turn % len],
      receiver: order[(turn + 1) % len],
      serveNo: inTurn + 1,
      spt: single ? 1 : cfg.servesPerTurn,
      single
    };
  }

  /** Status of the current game: deuce, game point, match point */
  function gameState(m) {
    const g = currentGame(m);
    const [a, b] = score(g);
    const cfg = m.config;
    const won = gamesWon(m);
    const res = { a, b, deuce: false, gamePoint: null, matchPoint: null };
    if (g.winner !== null) return res;
    res.deuce = cfg.deuce && a >= cfg.points - 1 && a === b;
    if (isGameOver(cfg, a + 1, b)) res.gamePoint = 0;
    else if (isGameOver(cfg, a, b + 1)) res.gamePoint = 1;
    if (res.gamePoint !== null && won[res.gamePoint] + 1 >= gamesToWin(m)) res.matchPoint = res.gamePoint;
    return res;
  }

  /* ---------------- Mutations ---------------- */
  function touch(m) { m.updatedAt = Date.now(); }

  function startMatch(m) {
    if (m.status !== 'ready') return;
    m.status = 'playing';
    m.startedAt = Date.now();
    const g = currentGame(m);
    g.startedAt = Date.now();
    tPause(getTimer(m, 'warmup'));
    tReset(getTimer(m, 'match'), true);
    tReset(getTimer(m, 'game'), true);
    const ex = getTimer(m, 'expedite');
    if (ex) tReset(ex, true);
    touch(m);
  }

  /**
   * Adds a point to `team`. Returns a list of events:
   *  'start','gameWon','matchWon','changeEnds','deuce','towel'
   */
  function addPoint(m, team, opts) {
    opts = opts || {};
    const events = [];
    if (m.status === 'finished' || m.status === 'break') return events;
    if (m.status === 'ready') { startMatch(m); events.push('start'); }
    const gi = m.games.length - 1;
    const g = m.games[gi];
    const si = serveInfo(m, gi);
    g.points.push({ w: team, s: teamOf(si.server), t: Date.now(), pen: !!opts.penalty, ret: opts.returns || 0 });
    m.returns = 0;
    const [a, b] = score(g);
    const cfg = m.config;

    // Change of ends at half in the deciding game
    if (cfg.changeEnds && isDecidingGame(m, gi) && !g.halfSwapped && Math.max(a, b) >= halfPoint(m) &&
        !isGameOver(cfg, a, b)) {
      g.halfSwapped = true;
      m.swapped = !m.swapped;
      events.push('changeEnds');
    }

    if (isGameOver(cfg, a, b)) {
      g.winner = a > b ? 0 : 1;
      g.endedAt = Date.now();
      events.push('gameWon');
      tPause(getTimer(m, 'game'));
      const ex = getTimer(m, 'expedite'); if (ex) tPause(ex);
      const won = gamesWon(m);
      if (won[g.winner] >= gamesToWin(m)) {
        finishMatch(m, g.winner, 'played');
        events.push('matchWon');
      } else {
        m.status = 'break';
        tReset(getTimer(m, 'break'), true);
        if (cfg.changeEnds) m.swapped = !m.swapped;
      }
    } else {
      if (cfg.deuce && a === b && a >= cfg.points - 1) events.push('deuce');
      if ((a + b) % 6 === 0) events.push('towel');
    }
    touch(m);
    return events;
  }

  /** Removes the most recent point won by `team` in the latest game (re-opening it if needed). */
  function removePoint(m, team) {
    let gi = m.games.length - 1;
    let g = m.games[gi];
    // if current game has no points yet and previous game finished, step back into it
    if (g.points.length === 0 && gi > 0 && m.status === 'playing') {
      if (!m.games[gi - 1].points.some((p) => p.w === team)) return false;
      m.games.pop();
      gi--; g = m.games[gi];
      if (m.config.changeEnds) m.swapped = !m.swapped;
    }
    let idx = -1;
    for (let i = g.points.length - 1; i >= 0; i--) if (g.points[i].w === team) { idx = i; break; }
    if (idx < 0) return false;
    const wasOver = g.winner !== null;
    g.points.splice(idx, 1);
    if (wasOver) {
      g.winner = null; g.endedAt = null;
      if (m.status === 'break' && m.config.changeEnds) m.swapped = !m.swapped;
      m.status = 'playing'; m.winner = null; m.finishedAt = null; m.endReason = null;
      tPause(getTimer(m, 'break'));
      tStart(getTimer(m, 'game'));
      tStart(getTimer(m, 'match'));
    }
    const [a, b] = score(g);
    if (g.halfSwapped && Math.max(a, b) < halfPoint(m)) { g.halfSwapped = false; m.swapped = !m.swapped; }
    if (g.expediteAt !== null && g.expediteAt > g.points.length) g.expediteAt = g.points.length;
    touch(m);
    return true;
  }

  /** Which team serves first in the next game */
  function nextServingTeam(m) {
    const g = currentGame(m);
    return teamOf(g.order[1]);
  }

  /**
   * Service order for the next game.
   * By rule the side that received first in the previous game serves first. `server` may override
   * that (any player). In doubles, when the rule side serves, the first receiver is the player who
   * served to the chosen server in the previous game (ITTF 2.13.3); otherwise `receiver` (or the
   * first player of the other pair) receives.
   */
  function nextGameOrder(m, server, receiver) {
    const prev = currentGame(m);
    const st = teamOf(prev.order[1]);
    if (!isDoubles(m)) {
      if (!server) server = prev.order[1];
      return [server, other(teamOf(server)) + '-0'];
    }
    if (!server) server = prev.order[1];
    if (teamOf(server) === st) {
      const idx = prev.order.indexOf(server);
      const rcv = prev.order[(idx + 3) % 4]; // the player who served to them
      return [server, rcv, partnerOf(server), partnerOf(rcv)];
    }
    if (!receiver || teamOf(receiver) === teamOf(server)) receiver = other(teamOf(server)) + '-0';
    return [server, receiver, partnerOf(server), partnerOf(receiver)];
  }

  /** Before the first point: choose who serves (and, in doubles, who receives) first. */
  function setFirstServe(m, server, receiver) {
    const g = currentGame(m);
    if (m.status !== 'ready' || g.points.length) return false;
    if (!receiver || teamOf(receiver) === teamOf(server)) {
      const cur = g.order[1];
      receiver = cur && teamOf(cur) !== teamOf(server) ? cur : other(teamOf(server)) + '-0';
    }
    if (!isDoubles(m)) receiver = other(teamOf(server)) + '-0';
    m.firstServer = server; m.firstReceiver = receiver;
    g.order = initialOrder(m, server, receiver);
    touch(m);
    return true;
  }

  /** Starts the next game, optionally overriding who serves (and receives) first. */
  function startNextGame(m, server, receiver) {
    if (m.status !== 'break') return;
    const order = nextGameOrder(m, server, receiver);
    const g = newGame(order);
    g.startedAt = Date.now();
    if (m.expedite) g.expediteAt = 0;
    m.games.push(g);
    m.status = 'playing';
    tPause(getTimer(m, 'break'));
    tReset(getTimer(m, 'game'), true);
    const ex = getTimer(m, 'expedite');
    if (ex) { if (m.expedite) tPause(ex); else tReset(ex, true); }
    touch(m);
    const events = [];
    for (const t of [0, 1]) {
      const n = m.pendingPenalty[t];
      m.pendingPenalty[t] = 0;
      for (let i = 0; i < n; i++) events.push(...addPoint(m, other(t), { penalty: true }));
    }
    return events;
  }

  /** Can the expedite system be introduced now? (not if both scored ≥ 9) */
  function canExpedite(m) {
    const g = currentGame(m);
    if (m.status !== 'playing' || g.expediteAt !== null) return false;
    const [a, b] = score(g);
    return !(a >= 9 && b >= 9);
  }
  function activateExpedite(m) {
    const g = currentGame(m);
    if (m.status !== 'playing') return false;
    m.expedite = true;
    g.expediteAt = g.points.length;
    m.returns = 0;
    const ex = getTimer(m, 'expedite'); if (ex) { tPause(ex); ex.done = true; }
    touch(m);
    return true;
  }

  /** Records a card. Returns events produced by penalty points. */
  function addCard(m, team, type, who) {
    const g = currentGame(m);
    const [a, b] = score(g);
    m.cards.push({ id: uid(), team, type, who: who || null, game: m.games.length, score: [a, b], t: Date.now() });
    const pen = CARD_TYPES[type] ? CARD_TYPES[type].penalty : 0;
    const events = [];
    // penalty points go to the opponent; any left over after a game ends carry into the next game
    for (let i = 0; i < pen; i++) {
      if (m.status === 'finished') break;
      if (m.status === 'break') { m.pendingPenalty[team] += pen - i; break; }
      events.push(...addPoint(m, other(team), { penalty: true }));
    }
    touch(m);
    return events;
  }

  /** Suggests the next misconduct card for a player/pair based on what they already have */
  function suggestCard(m, team) {
    const ladder = ['Y', 'YR1', 'YR2', 'R'];
    let top = -1;
    for (const c of m.cards) if (c.team === team) top = Math.max(top, ladder.indexOf(c.type));
    return ladder[Math.min(top + 1, 3)];
  }

  function useTimeout(m, team) {
    if (m.timeoutsUsed[team] >= m.config.timeouts) return false;
    m.timeoutsUsed[team]++;
    m.cards.push({ id: uid(), team, type: 'W', who: null, game: m.games.length, score: score(currentGame(m)), t: Date.now() });
    const to = getTimer(m, 'timeout');
    tReset(to, true);
    const ex = getTimer(m, 'expedite'); if (ex) tPause(ex);
    touch(m);
    return true;
  }

  function finishMatch(m, winner, reason) {
    m.status = 'finished';
    m.winner = winner;
    m.endReason = reason || 'played';
    m.finishedAt = Date.now();
    const g = currentGame(m);
    if (g && g.winner === null && reason !== 'played') g.endedAt = Date.now();
    for (const t of m.timers) tPause(t);
    touch(m);
  }

  /* ---------------- Stats ---------------- */
  function stats(m) {
    const s = {
      points: [0, 0], servePts: [0, 0], serveWon: [0, 0], recvPts: [0, 0], recvWon: [0, 0],
      bestRun: [0, 0], penalty: [0, 0], duration: 0, games: []
    };
    let run = [0, 0], last = null;
    for (const g of m.games) {
      let la = 0, lb = 0;
      const lead = [0];
      for (const p of g.points) {
        s.points[p.w]++;
        if (p.pen) s.penalty[p.w]++;
        s.servePts[p.s]++;
        s.recvPts[other(p.s)]++;
        if (p.w === p.s) s.serveWon[p.s]++; else s.recvWon[p.w]++;
        if (last === p.w) run[p.w]++; else { run = [0, 0]; run[p.w] = 1; }
        last = p.w;
        s.bestRun[p.w] = Math.max(s.bestRun[p.w], run[p.w]);
        if (p.w === 0) la++; else lb++;
        lead.push(la - lb);
      }
      const dur = g.startedAt ? ((g.endedAt || (g.points.length ? g.points[g.points.length - 1].t : g.startedAt)) - g.startedAt) : 0;
      s.games.push({ score: [la, lb], winner: g.winner, lead, duration: dur });
    }
    if (m.startedAt) s.duration = (m.finishedAt || Date.now()) - m.startedAt;
    return s;
  }

  function summaryText(m) {
    const won = gamesWon(m);
    const lines = [];
    const head = [m.event, m.round, m.table ? 'Table ' + m.table : ''].filter(Boolean).join(' · ');
    if (head) lines.push(head);
    lines.push(teamName(m, 0) + '  ' + won[0] + ' – ' + won[1] + '  ' + teamName(m, 1));
    const gs = m.games.filter((g) => g.points.length || g.winner !== null).map((g) => score(g).join('-'));
    if (gs.length) lines.push('Games: ' + gs.join(', '));
    if (m.status === 'finished' && m.winner !== null) {
      lines.push('Winner: ' + teamName(m, m.winner) + (m.endReason && m.endReason !== 'played' ? ' (' + m.endReason + ')' : ''));
    } else lines.push('In progress');
    lines.push(new Date(m.createdAt).toLocaleString());
    return lines.join('\n');
  }

  const api = {
    DEFAULT_CONFIG, CARD_TYPES, uid, teamOf, partnerOf, other,
    makeTimer, tElapsed, tValue, tStart, tPause, tReset, getTimer,
    createMatch, currentGame, score, gamesWon, gamesToWin, isGameOver, isDoubles, isDecidingGame,
    playerName, teamName, serveInfo, gameState, startMatch, addPoint, removePoint,
    nextServingTeam, nextGameOrder, setFirstServe, startNextGame, canExpedite, activateExpedite, addCard, suggestCard,
    useTimeout, finishMatch, stats, summaryText
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TT = api;
})(typeof self !== 'undefined' ? self : this);
