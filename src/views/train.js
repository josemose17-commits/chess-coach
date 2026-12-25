// "Train": openings, tactics and middlegames, endgames, and any position you like.
import { Chess } from 'chess.js';
import { $, esc, engine, store, save, judge, tabs, route, go } from '../core.js';
import { Board } from '../board.js';
import { PlaySession, sessionMarkup, storyHtml, posKey } from '../session.js';
import { OPENINGS, openingById } from '../data/openings.js';
import { ENDGAMES } from '../data/endgames.js';
import { explain, MOTIFS, describeMove } from '../coach.js';
import { lineSan, numbered, CLASSES, formatScore, pov, uciMove, whiteValue, winChance } from '../analysis.js';
import { refute } from '../lesson.js';
import { showLesson } from '../lesson-view.js';

let root, board, session = null, selectTab, current = 'openings';
const LEVELS = [[1320, 'Beginner (about 1300)'], [1600, 'Club player (about 1600)'], [1900, 'Strong club (about 1900)'], [2300, 'Master (about 2300)'], [0, 'Full strength']];
const levelSelect = (id, def = 1600) => `<label>Opponent<select id="${id}">${LEVELS.map(([v, n]) => `<option value="${v}" ${v === def ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
const grouped = (items, value, label) => [...new Set(items.map((i) => i.group))].map((g) => `<optgroup label="${esc(g)}">${items.filter((i) => i.group === g).map((i) => `<option value="${value(i)}">${esc(label(i))}</option>`).join('')}</optgroup>`).join('');
const THEMES = [['mix', 'Anything'], ['middlegame', 'Middlegame'], ['opening', 'Opening tactics'], ['endgame', 'Endgame'], ['hangingPiece', 'Hanging pieces'], ['fork', 'Forks'], ['pin', 'Pins'], ['skewer', 'Skewers'], ['discoveredAttack', 'Discovered attacks'], ['mateIn1', 'Mate in 1'], ['mateIn2', 'Mate in 2'], ['backRankMate', 'Back-rank mates'], ['sacrifice', 'Sacrifices'], ['defensiveMove', 'Defensive moves'], ['kingsideAttack', 'Kingside attacks'], ['rookEndgame', 'Rook endgames'], ['pawnEndgame', 'Pawn endgames']];

export function init(el) {
  root = el;
  el.innerHTML = `
  <section class="hero small"><h1>Train every phase of the game.</h1>
    <p>Play the positions out on the board. Every move you make is checked by the engine, and when it is wrong you are told why.</p></section>
  <div class="tabs" role="tablist">
    <button type="button" role="tab" data-tab="openings">Openings</button>
    <button type="button" role="tab" data-tab="middle">Tactics &amp; middlegame</button>
    <button type="button" role="tab" data-tab="endgame">Endgames</button>
    <button type="button" role="tab" data-tab="any">Any position</button>
  </div>
  <section class="panel">
    <div class="bench">
      <div class="bench-board"><div id="tBoard"></div></div>
      <div class="bench-side"><button type="button" class="back" id="tBack" hidden>← Training options</button><div id="tSetup"></div><div id="tPanel"></div></div>
    </div>
  </section>`;
  board = new Board($('#tBoard'));
  $('#tBack').onclick = () => { stop(); SETUP[current](); };
  selectTab = tabs(el, (name) => { current = name; stop(); SETUP[name](); });
  route('train-open', (arg = {}) => {
    const tab = { openings: 'openings', endgame: 'endgame', tactics: 'middle', middlegame: 'middle' }[arg.tab] || 'openings';
    selectTab(tab);
    // Anything opened from the weakness report runs at full difficulty.
    if (tab === 'middle' || arg.motif || arg.phase) startDeck(arg);
    else if (tab === 'openings') $('#oLevel').value = '0';
  });
  selectTab('openings');
}

function stop() {
  if (session) session.token = Symbol();
  session = null;
  board.onMove = null;
  $('#tPanel').onclick = null;
  board.set({ fen: new Chess().fen(), arrows: [], lastMove: null, movable: null, orientation: 'w' });
  $('#tPanel').innerHTML = '';
  focus(false);
}
// While a drill or puzzle is running, fold the options away so the coach sits next to the board.
function focus(on) {
  $('#tSetup').hidden = on;
  $('#tBack').hidden = !on;
}
function play(opts) {
  stop();
  $('#tPanel').innerHTML = sessionMarkup();
  focus(true);
  session = new PlaySession({ board, panel: $('#tPanel'), ...opts });
}
const myMistakes = () => store.games.filter((r) => !r.excluded).flatMap((r) => r.events.filter((e) => e.cls !== 'inaccuracy').map((e) => ({ ...e, gameId: r.id, opp: r.color === 'w' ? r.black : r.white })));
const deckButton = (phase, label) => {
  const n = myMistakes().filter((e) => e.phase === phase).length;
  return n ? `<button type="button" data-deck="${phase}">Fix my own ${label} mistakes (${n})</button>` : '';
};

const SETUP = {
  openings() {
    const mine = myOpenings();
    const options = mine.length
      ? `<optgroup label="Your openings (from your games)">${mine.map((o) => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('')}</optgroup>`
      : '';
    $('#tSetup').innerHTML = `<h2>Opening trainer</h2>
      ${mine.length ? '' : '<p class="muted">Analyse your games first (My games tab) and the openings you actually play appear here, with your real opponents’ replies. Until then you can use the built-in lines.</p>'}
      <label>Opening<select id="oPick">${options}<optgroup label="Other openings to learn">${OPENINGS.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</optgroup></select></label>
      <div class="grid2"><label>You play<select id="oSide"><option value="w">White</option><option value="b">Black</option></select></label>${levelSelect('oLevel')}</div>
      <label class="check" id="oSurpriseBox"><input type="checkbox" id="oSurprise"> Opponent sometimes leaves the book, so I learn to handle sidelines</label>
      <div id="oIdeas" class="lesson"></div>
      <div class="row"><button type="button" class="primary" id="oDrill">Drill it</button><button type="button" id="oWalk">Walk me through the line</button>${deckButton('Opening', 'opening')}</div>`;
    const picked = () => mine.find((o) => o.key === $('#oPick').value);
    const show = () => {
      const own = picked();
      $('#oSide').disabled = Boolean(own);
      $('#oSurpriseBox').hidden = Boolean(own);
      if (own) {
        $('#oSide').value = own.color;
        const line = usualLine(own);
        $('#oIdeas').innerHTML = `<p><b>${own.games.length} game${own.games.length === 1 ? '' : 's'}</b>: ${own.win} won, ${own.draw} drawn, ${own.loss} lost. After 12 moves you stand at ${formatScore(Math.round(own.eval))} on average.</p>
          <p class="muted">Your usual line: ${esc(numbered(new Chess().fen(), line.sans))}</p>
          ${own.slips.length ? `<p><b>Where it goes wrong in the opening</b></p>${own.slips.slice(0, 4).map((e) => `<button type="button" class="example" data-slip="${esc(e.gameId)}" data-ply="${e.ply}"><span class="badge ${e.cls}">${CLASSES[e.cls]}</span> Move ${Math.floor(e.ply / 2) + 1} vs ${esc(e.opp)}: ${esc(e.story.title)}</button>`).join('')}` : '<p class="muted">No serious opening mistakes found in these games.</p>'}
          <p class="muted">In the drill, the opponent plays what your real opponents played, as often as they played it. Every move you make is checked by the engine, including your usual ones.</p>`;
      } else {
        const o = openingById($('#oPick').value);
        $('#oSide').value = o.side;
        $('#oIdeas').innerHTML = `<p class="muted">${esc(numbered(new Chess().fen(), o.sans))}</p><ul>${o.ideas.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      }
    };
    $('#oPick').onchange = show; show();
    $('#oIdeas').onclick = (e) => {
      const b = e.target.closest('[data-slip]');
      if (b) { go('view', 'games'); go('review', { gameId: b.dataset.slip, ply: Number(b.dataset.ply) }); }
    };
    $('#oDrill').onclick = () => {
      const own = picked();
      if (own) return play({ fen: new Chess().fen(), userColor: own.color, elo: Number($('#oLevel').value), personal: own.tree });
      const o = openingById($('#oPick').value);
      play({ fen: new Chess().fen(), userColor: $('#oSide').value, elo: Number($('#oLevel').value), book: { ids: [o.id], surprise: $('#oSurprise').checked } });
    };
    $('#oWalk').onclick = () => { const own = picked(); walk(own ? usualLine(own) : openingById($('#oPick').value)); };
    bindDeck();
  },
  middle() {
    $('#tSetup').innerHTML = `<h2>Tactics and middlegame</h2>
      <div class="modes">
        <div><h3>Fix my mistakes</h3><p class="muted">Positions from your own games where you went wrong, at full difficulty: no hints, no near-misses, and you play the line out against the engine’s best replies. Positions you miss come back.</p>
          <div class="grid2"><label>Type<select id="dMotif"><option value="">All types</option>${Object.entries(MOTIFS).map(([k, m]) => `<option value="${k}">${esc(m.label)}</option>`).join('')}</select></label>
          <label>Phase<select id="dPhase"><option value="">All phases</option><option>Opening</option><option>Middlegame</option><option>Endgame</option></select></label></div>
          <button type="button" class="primary" id="dStart">Start (${myMistakes().length} positions)</button></div>
        <div><h3>Themed puzzles</h3><p class="muted">Puzzles from the Lichess database, by theme. “Hardest” gives you the toughest ones first.</p>
          <div class="grid2"><label>Theme<select id="pTheme">${THEMES.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
          <label>Difficulty<select id="pLevel"><option value="hardest">Hardest</option><option value="harder">Harder</option><option value="normal">Normal</option><option value="easier">Easier</option></select></label></div>
          <button type="button" class="primary" id="pStart">Get a puzzle</button></div>
        <div><h3>Play out a middlegame</h3><p class="muted">Start from the position a main-line opening leads to and play it against the engine with coaching.</p>
          <label>Starting position<select id="mPick">${grouped(OPENINGS, (o) => o.id, (o) => o.name)}</select></label>
          <div class="grid2"><label>You play<select id="mSide"><option value="w">White</option><option value="b">Black</option></select></label>${levelSelect('mLevel')}</div>
          <button type="button" class="primary" id="mStart">Play</button></div>
      </div>`;
    $('#dStart').onclick = () => startDeck({ motif: $('#dMotif').value, phase: $('#dPhase').value });
    $('#pStart').onclick = () => lichessPuzzle($('#pTheme').value, $('#pLevel').value);
    $('#mStart').onclick = () => { const o = openingById($('#mPick').value); play({ fen: o.fen, userColor: $('#mSide').value, elo: Number($('#mLevel').value) }); };
  },
  endgame() {
    const done = store.solved.endgames || {};
    $('#tSetup').innerHTML = `<h2>Endgame trainer</h2>
      <label>Lesson<select id="ePick">${grouped(ENDGAMES, (e) => e.id, (e) => (done[e.id] ? '✓ ' : '') + e.name)}</select></label>
      <div id="eLesson" class="lesson"></div>
      <div class="row"><button type="button" class="primary" id="eStart">Play it against the engine</button>${deckButton('Endgame', 'endgame')}</div>`;
    const lesson = () => ENDGAMES.find((e) => e.id === $('#ePick').value);
    const show = () => {
      const e = lesson();
      stop();
      board.set({ fen: e.fen, orientation: e.side });
      $('#eLesson').innerHTML = `<p><b>You are ${e.side === 'w' ? 'White' : 'Black'}. Goal: ${e.goal === 'win' ? 'win' : 'hold the draw'}.</b></p><ul>${e.lesson.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
    };
    $('#ePick').onchange = show; show();
    $('#eStart').onclick = () => {
      const e = lesson();
      play({ fen: e.fen, userColor: e.side, elo: 0, depth: 20, goal: e.goal, finishOn: e.group === 'Basic checkmates' ? 'mate' : 'promote',
        onSolved: () => { store.solved.endgames = { ...store.solved.endgames, [e.id]: true }; save(); } });
    };
    bindDeck();
  },
  any() {
    $('#tSetup').innerHTML = `<h2>Any position</h2>
      <p class="muted">Paste a position (FEN) from any game, or leave it empty for the starting position. On Chess.com: Share → copy FEN.</p>
      <label>Position (FEN)<input id="aFen" autocomplete="off" spellcheck="false" placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"></label>
      <div class="grid2"><label>You play<select id="aSide"><option value="">Side to move</option><option value="w">White</option><option value="b">Black</option></select></label>${levelSelect('aLevel')}</div>
      <p id="aError" class="neg" role="alert"></p>
      <button type="button" class="primary" id="aStart">Play from here</button>`;
    $('#aStart').onclick = () => {
      const fen = $('#aFen').value.trim() || new Chess().fen();
      let chess;
      try { chess = new Chess(fen); } catch { $('#aError').textContent = 'That FEN is not a legal chess position.'; return; }
      if (chess.isGameOver()) { $('#aError').textContent = 'The game is already over in that position.'; return; }
      $('#aError').textContent = '';
      play({ fen, userColor: $('#aSide').value || chess.turn(), elo: Number($('#aLevel').value) });
    };
  },
};
function bindDeck() {
  const b = $('[data-deck]', $('#tSetup'));
  if (b) b.onclick = () => startDeck({ phase: b.dataset.deck });
}

// ---- The player's own openings, rebuilt from their analysed games ------
const PLIES = 30; // how deep into each game the personal opening tree goes
function buildTree(games, color) {
  const me = new Map(), opp = new Map();
  for (const r of games) {
    const chess = new Chess();
    for (const san of r.sans.slice(0, PLIES)) {
      const k = posKey(chess.fen());
      const m = chess.move(san);
      const map = m.color === color ? me : opp;
      const list = map.get(k) || [];
      const hit = list.find((x) => x.uci === m.lan);
      if (hit) hit.n++; else list.push({ uci: m.lan, san: m.san, n: 1 });
      map.set(k, list.sort((a, b) => b.n - a.n));
    }
  }
  return { me, opp };
}
// Chess.com names every sub-variation; group by the opening family so each has enough games.
export function family(name) {
  const clean = name.replace(/\.\.\..*$/, '').trim();
  return clean.match(/^.*?\b(Opening|Defen[cs]e|Game|Gambit|Attack|System|Indian)\b/)?.[0] || clean.split(' ').slice(0, 2).join(' ');
}
function myOpenings() {
  const games = store.games.filter((r) => !r.excluded && r.sans?.length);
  const groups = new Map();
  const add = (key, label, color, r) => {
    const g = groups.get(key) || { key, label, color, games: [] };
    g.games.push(r); groups.set(key, g);
  };
  for (const r of games) {
    add(`all:${r.color}`, `Everything I play as ${r.color === 'w' ? 'White' : 'Black'}`, r.color, r);
    add(`my:${r.color}:${family(r.opening)}`, `${family(r.opening)} (as ${r.color === 'w' ? 'White' : 'Black'})`, r.color, r);
  }
  return [...groups.values()].map((g) => {
    const count = (res) => g.games.filter((r) => r.result === res).length;
    const slips = g.games.flatMap((r) => r.events.filter((e) => e.phase === 'Opening' && e.cls !== 'inaccuracy')
      .map((e) => ({ ...e, gameId: r.id, opp: r.color === 'w' ? r.black : r.white, story: explain(e) }))).filter((e) => e.story.valid).sort((a, b) => b.loss - a.loss);
    const evals = g.games.map((r) => Math.max(-600, Math.min(600, pov(r.evals[Math.min(24, r.evals.length - 1)], r.color))));
    return { ...g, label: `${g.label} · ${g.games.length} game${g.games.length === 1 ? '' : 's'}`, win: count('win'), draw: count('draw'), loss: count('loss'),
      eval: evals.reduce((a, b) => a + b, 0) / evals.length, slips, tree: buildTree(g.games, g.color) };
  }).sort((a, b) => b.key.startsWith('all:') - a.key.startsWith('all:') || b.games.length - a.games.length);
}
// The line you play most often, following the most common move at every step.
function usualLine(own) {
  const chess = new Chess(), sans = [];
  for (let i = 0; i < PLIES; i++) {
    const map = chess.turn() === own.color ? own.tree.me : own.tree.opp;
    const top = map.get(posKey(chess.fen()))?.[0];
    if (!top) break;
    sans.push(chess.move({ from: top.uci.slice(0, 2), to: top.uci.slice(2, 4), promotion: top.uci[4] }).san);
  }
  return { name: own.label, side: own.color, sans, notes: {} };
}

// ---- Step through an opening line with its notes -----------------------
function walk(o) {
  stop();
  let at = 0;
  focus(true);
  const chess = new Chess();
  const fens = [chess.fen()], moves = [];
  for (const san of o.sans) { moves.push(chess.move(san)); fens.push(chess.fen()); }
  board.set({ orientation: o.side });
  const render = () => {
    const m = moves[at - 1];
    board.set({ fen: fens[at], lastMove: m ? [m.from, m.to] : null, arrows: [] });
    const note = m ? o.notes[at - 1] || describeMove(fens[at - 1], m.lan).slice(0, 2).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' : 'Step through the main line. The important moves have a note explaining the idea.';
    $('#tPanel').innerHTML = `<div class="feedback"><h4>${m ? esc(numbered(fens[at - 1], [m.san])) : esc(o.name)}</h4><p>${esc(note)}</p>${at === moves.length ? '<p><b>That is the line.</b> Now drill it from memory.</p>' : ''}</div>
      <div class="movelist">${esc(numbered(fens[0], o.sans.slice(0, at)))}</div>
      <div class="row"><button type="button" data-w="-1" ${at ? '' : 'disabled'}>◀ Back</button><button type="button" class="primary" data-w="1" ${at < moves.length ? '' : 'disabled'}>Next ▶</button></div>`;
  };
  $('#tPanel').onclick = (e) => { const d = e.target.closest('[data-w]')?.dataset.w; if (d) { at += Number(d); render(); } };
  render();
}

// ---- Your own mistakes, at full difficulty -----------------------------
// No hints and no clue what kind of position it is; near-misses do not count; the line has to be
// played on against the engine's best replies; and a failed position comes back a few turns later.
const MOTIF_THEME = { 'mate-allowed': 'defensiveMove', 'mate-missed': 'mate', 'hung-piece': 'hangingPiece', 'missed-capture': 'hangingPiece', 'tactic-allowed': 'defensiveMove',
  'tactic-missed': 'fork', 'opening-principle': 'opening', 'king-safety': 'kingsideAttack', 'endgame-technique': 'endgame', positional: 'quietMove' };
const EXAM_DEPTH = 16, MAX_MOVES = 3;

function startDeck({ motif = '', phase = '', gameId, ply } = {}) {
  stop();
  const key = (e) => `${e.gameId}#${e.ply}`;
  const solved = store.solved.mistakes ||= {};
  let deck = myMistakes().map((e) => ({ ...e, story: explain(e) })).filter((e) => e.story.valid && (!motif || e.story.motif === motif) && (!phase || e.phase === phase));
  deck.sort((a, b) => (solved[key(a)] || 0) - (solved[key(b)] || 0) || b.loss - a.loss);
  const first = deck.findIndex((e) => e.gameId === gameId && e.ply === ply);
  if (first > 0) deck.unshift(...deck.splice(first, 1));
  if (!deck.length) {
    $('#tPanel').innerHTML = `<div class="feedback"><p>${store.games.length ? 'No positions match those filters.' : 'Analyse your games first (My games tab). Every mistake you made becomes a training position here.'}</p></div>`;
    return;
  }
  const size = deck.length;
  let i = 0, state = 'try', clean = true, found = 0, fen = '', chess = null;
  const token = Symbol();
  focus(true);
  session = { token };
  const same = (e) => session?.token === token && deck[i] === e;
  const side = (e) => (e.color === 'w' ? 'White' : 'Black');
  const show = (html = '', task = '') => {
    const e = deck[i], done = state === 'done';
    $('#tPanel').innerHTML = `<p class="tag">Full difficulty · position ${i + 1} · ${size} in this set${e.again ? ' · second chance' : ''}</p>
      <div class="status">${done ? `From your game against ${esc(e.opp)}, move ${Math.floor(e.ply / 2) + 1}, where you played ${esc(e.story.playedSan)}.` : esc(task || `${side(e)} to move. Find the strongest move.`)}</div>
      ${html}<div class="row">${done
        ? `<button type="button" class="primary" data-p="next">Next position</button><button type="button" data-p="playout">Play it out against full-strength Stockfish</button><button type="button" data-p="harder">Hardest puzzles on this weakness</button><button type="button" data-p="game">Open in game review</button>`
        : '<button type="button" data-p="answer">Give up and explain</button><button type="button" data-p="next">Skip</button>'}</div><div id="dLesson"></div>`;
  };
  const finish = (heading, tone) => {
    const e = deck[i];
    state = 'done';
    if (tone === 'good' && clean) solved[key(e)] = (solved[key(e)] || 0) + 1;
    else { solved[key(e)] = 0; if (!e.again) deck.splice(Math.min(i + 4, deck.length), 0, { ...e, again: true }); }
    save();
    const place = () => board.set({ fen: e.fen, movable: null, lastMove: null, arrows: e.story.arrows });
    place();
    show(`<div class="feedback ${tone}"><p class="tag">${esc(heading)}</p>${storyHtml(e.story)}${tone === 'good' && clean ? '' : '<p class="muted">This one will come back shortly, so you can try it again.</p>'}</div>`);
    showLesson($('#dLesson'), { board, fen: e.fen, played: e.uci, last: store.games.find((g) => g.id === e.gameId)?.sans[e.ply - 1], expected: e.best, onBack: place });
  };
  const ask = (html, task) => { state = 'try'; fen = chess.fen(); show(html, task); board.set({ fen, movable: deck[i].color, arrows: [] }); };
  const load = () => {
    const e = deck[i];
    clean = true; found = 0;
    chess = new Chess(e.fen);
    board.set({ orientation: e.color, lastMove: null });
    ask();
  };
  board.onMove = async (m) => {
    const e = deck[i];
    if (state !== 'try') return;
    state = 'busy';
    const move = chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    board.set({ fen: chess.fen(), lastMove: [m.from, m.to], movable: null, arrows: [] });
    show('<div class="feedback"><p>Checking against a deep search…</p></div>');
    try {
      const j = await judge(fen, move.lan, EXAM_DEPTH);
      if (!same(e) || state !== 'busy') return;
      if (j.loss >= 3 || j.cls === 'missed') {
        clean = false;
        chess.undo();
        await new Promise((r) => setTimeout(r, 700));
        if (!same(e) || state !== 'busy') return;
        board.set({ lastMove: null });
        return ask(`<div class="feedback bad"><p class="tag">${found === 0 && move.lan === e.uci ? 'That is what you played in the game' : `Not ${esc(move.san)}`}</p><p>${esc(refute(j))}</p></div>`);
      }
      found++;
      const win = `Solved: ${found} strong move${found === 1 ? '' : 's'} in a row${clean ? '' : ', after a wrong try'}`;
      if (chess.isGameOver() || found >= MAX_MOVES) return finish(win, 'good');
      // The engine answers with its best move; go on only while there is still one move to find.
      const [reply] = await engine.analyse(chess.fen(), { depth: 14 });
      const r = uciMove(chess, reply.pv[0]);
      if (chess.isGameOver()) return same(e) && state === 'busy' ? finish(win, 'good') : undefined;
      const next = await engine.analyse(chess.fen(), { depth: 14, multipv: 2 });
      if (!same(e) || state !== 'busy') return;
      const turn = chess.turn(), chance = (l) => winChance(pov(whiteValue(l, turn), turn));
      if (next.length < 2 || chance(next[0]) - chance(next[1]) < 8) return finish(win, 'good');
      board.set({ lastMove: [r.from, r.to] });
      ask(`<div class="feedback good"><p>${esc(move.san)} is right.</p></div>`, `${side(e) === 'White' ? 'Black' : 'White'} answers ${r.san}. Only one move keeps your advantage. Find it.`);
    } catch (err) {
      if (same(e)) { chess = new Chess(fen); ask(`<div class="feedback bad"><p>${esc(err.message)}</p></div>`); }
    }
  };
  $('#tPanel').onclick = (ev) => {
    const act = ev.target.closest('[data-p]')?.dataset.p, e = deck[i];
    if (act === 'answer') { clean = false; finish('The explanation', 'ok'); }
    if (act === 'next') { i = (i + 1) % deck.length; load(); }
    if (act === 'playout') play({ fen: e.fen, userColor: e.color, elo: 0, depth: EXAM_DEPTH });
    if (act === 'harder') lichessPuzzle(MOTIF_THEME[e.story.motif] || 'mix', 'hardest');
    if (act === 'game') { go('view', 'games'); go('review', { gameId: e.gameId, ply: e.ply }); }
  };
  load();
}

// ---- Lichess puzzles, hardest first --------------------------------------
const puzzleQueue = new Map();
async function nextPuzzle(theme, difficulty) {
  const id = theme + '|' + difficulty, seen = store.solved.puzzles ||= [];
  let queue = puzzleQueue.get(id) || [];
  if (!queue.length) {
    const r = await fetch(`https://lichess.org/api/puzzle/batch/${encodeURIComponent(theme)}?difficulty=${difficulty}&nb=15`, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw Error('HTTP ' + r.status);
    const all = (await r.json()).puzzles || [];
    if (!all.length) throw Error('no puzzles');
    const fresh = all.filter((p) => !seen.includes(p.puzzle.id));
    queue = fresh.length ? fresh : all;
    if (difficulty === 'hardest') queue.sort((a, b) => b.puzzle.rating - a.puzzle.rating);
  }
  const p = queue.shift();
  puzzleQueue.set(id, queue);
  store.solved.puzzles = [...seen, p.puzzle.id].slice(-400);
  save();
  return p;
}

async function lichessPuzzle(theme, difficulty = 'hardest') {
  stop();
  const token = Symbol();
  session = { token };
  const panel = $('#tPanel');
  focus(true);
  panel.innerHTML = '<div class="status">Fetching a puzzle…</div>';
  let data;
  try {
    data = await nextPuzzle(theme, difficulty);
  } catch {
    if (session?.token === token) panel.innerHTML = '<div class="feedback bad"><p>Could not reach the Lichess puzzle service. Check your connection, or train on your own mistakes instead: they work offline.</p></div>';
    return;
  }
  if (session?.token !== token) return;
  const { puzzle, game } = data;
  const chess = new Chess();
  if (puzzle.fen) chess.load(puzzle.fen);
  else for (const san of game.pgn.split(' ').slice(0, puzzle.initialPly + 1)) chess.move(san);
  const me = chess.turn();
  const start = chess.fen(), last = chess.history().at(-1);
  let step = 0, lastTry = '';
  const themes = puzzle.themes.map((t) => t.replace(/([A-Z0-9])/g, ' $1').toLowerCase()).join(', ');
  const render = (html = '', done = false) => {
    panel.innerHTML = `<p class="tag">Lichess puzzle · rated ${puzzle.rating}</p>
      <div class="status">${done ? 'Here is why it works.' : `Find the best move for ${me === 'w' ? 'White' : 'Black'}.`}</div>${html}
      <div class="row"><button type="button" class="${done ? 'primary' : ''}" data-z="next">${done ? 'Next puzzle' : 'Skip'}</button>${done ? '' : '<button type="button" data-z="answer">Show the solution</button>'}<a class="button" href="https://lichess.org/training/${esc(puzzle.id)}" target="_blank" rel="noopener">Open on Lichess</a></div><div id="zLesson"></div>`;
  };
  const finish = (heading) => {
    const place = () => board.set({ fen: start, movable: null, lastMove: null, arrows: [{ from: puzzle.solution[0].slice(0, 2), to: puzzle.solution[0].slice(2, 4), kind: 'good' }] });
    place();
    render(`<div class="feedback good"><h4>${heading}</h4><p>Solution: ${esc(numbered(start, lineSan(start, puzzle.solution, 20)))}</p><p class="muted">Themes: ${esc(themes)}.</p></div>`, true);
    showLesson($('#zLesson'), { board, fen: start, last, expected: puzzle.solution[0], onBack: place });
  };
  board.set({ fen: chess.fen(), orientation: me, movable: me, arrows: [], lastMove: puzzle.lastMove ? [puzzle.lastMove.slice(0, 2), puzzle.lastMove.slice(2, 4)] : null });
  board.onMove = async (m) => {
    const before = chess.fen();
    const move = chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    if (move.lan === puzzle.solution[step] || chess.isCheckmate()) {
      step++;
      const reply = puzzle.solution[step];
      if (!reply || chess.isCheckmate()) { board.set({ fen: chess.fen(), lastMove: [m.from, m.to] }); return finish(`${esc(move.san)} — that is it.`); }
      const r = chess.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] });
      step++;
      board.set({ fen: chess.fen(), lastMove: [r.from, r.to], movable: me });
      return render(`<div class="feedback good"><p>${esc(move.san)} is right. Your opponent answers ${esc(r.san)}. Keep going.</p></div>`);
    }
    chess.undo();
    board.set({ fen: chess.fen(), lastMove: [m.from, m.to], movable: null });
    lastTry = move.san;
    render(`<div class="feedback bad"><p>${esc(move.san)} is not the solution. Checking why…</p></div>`);
    const j = await judge(before, move.lan, 12).catch(() => null);
    if (session?.token !== token || chess.fen() !== before || lastTry !== move.san) return;
    board.set({ fen: before, movable: me, lastMove: null });
    render(`<div class="feedback bad"><p class="tag">Not ${esc(move.san)}</p><p>${esc(j ? refute(j) : 'It is playable, but there is something stronger. Look for checks, captures and threats.')}</p><p class="muted">Try again.</p></div>`);
  };
  panel.onclick = (e) => {
    const act = e.target.closest('[data-z]')?.dataset.z;
    if (act === 'next') lichessPuzzle(theme, difficulty);
    if (act === 'answer') finish('The solution');
  };
  render();
}
