// The in-depth answer to "why is that the best move?". Everything here is either an engine
// result or something counted on the board, so a lesson never claims more than was checked.
import { Chess } from 'chess.js';
import { uciMove, whiteValue, winChance, pov, formatScore, isMate, mateIn, phaseOf, terminalScore } from './analysis.js';
import { describeMove, explain, materialSwing, reach, NAME, VALUE } from './coach.js';

const other = (c) => (c === 'w' ? 'b' : 'w');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Clauses often contain "and" themselves, so join them as "it does A, and B".
const list = (items) => (items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ', and ' + items.at(-1));
const facts = (fen, uci, n = 2) => list(describeMove(fen, uci).slice(0, n));
const say = (v) => (isMate(v) ? (v > 0 ? `mate in ${mateIn(v)} for you` : `mate in ${mateIn(v)} against you`) : formatScore(v));

// The same position with the other side to move: shows what the opponent was threatening.
export function passMove(fen) {
  if (new Chess(fen).isCheck()) return null;
  const p = fen.split(' ');
  const flipped = [p[0], other(p[1]), p[2], '-', p[4], p[5]].join(' ');
  try { return new Chess(flipped).moves().length ? flipped : null; } catch { return null; }
}

function after(fen, ucis, plies = 99) {
  const board = new Chess(fen);
  for (const u of ucis.slice(0, plies)) if (!uciMove(board, u)) break;
  return board;
}

// ---- What a position looks like, as countable features -------------------
export function features(fen, color) {
  const board = new Chess(fen), enemy = other(color);
  const all = board.board().flat().filter(Boolean);
  const mine = all.filter((p) => p.color === color);
  const pawns = mine.filter((p) => p.type === 'p'), theirs = all.filter((p) => p.type === 'p' && p.color === enemy);
  const file = (p) => p.square.charCodeAt(0), rank = (p) => Number(p.square[1]);
  const ahead = (a, b) => (color === 'w' ? rank(b) > rank(a) : rank(b) < rank(a));
  const pieces = mine.filter((p) => 'nbrq'.includes(p.type));
  const king = mine.find((p) => p.type === 'k');
  const zone = [];
  for (let f = -1; f <= 1; f++) for (let r = -1; r <= 1; r++) {
    const c = file(king) + f, k = rank(king) + r;
    if (c >= 97 && c <= 104 && k >= 1 && k <= 8) zone.push(String.fromCharCode(c) + k);
  }
  const kingAttackers = new Set(zone.flatMap((s) => board.attackers(s, enemy)).filter((s) => !'pk'.includes(board.get(s).type)));
  const reaches = pieces.map((p) => ({ ...p, reach: reach(board, p.square).length }));
  return {
    material: mine.reduce((s, p) => s + (p.type === 'k' ? 0 : VALUE[p.type]), 0),
    activity: reaches.reduce((s, p) => s + p.reach, 0),
    count: pieces.length,
    kingAttackers: kingAttackers.size,
    isolated: pawns.filter((p) => !pawns.some((q) => Math.abs(file(p) - file(q)) === 1)).map((p) => p.square),
    doubled: pawns.filter((p) => pawns.some((q) => q !== p && file(p) === file(q) && ahead(p, q))).map((p) => p.square),
    passed: pawns.filter((p) => !theirs.some((q) => Math.abs(file(p) - file(q)) <= 1 && ahead(p, q))).map((p) => p.square),
    loose: mine.filter((p) => 'nbrq'.includes(p.type) && board.attackers(p.square, enemy).length && !board.attackers(p.square, color).length).length,
    centre: ['d4', 'e4', 'd5', 'e5'].filter((s) => board.attackers(s, color).length > board.attackers(s, enemy).length || (board.get(s)?.color === color)).length,
    worst: reaches.sort((a, b) => a.reach - b.reach)[0] || null,
  };
}

// Compare where the best line leads with where the other move leads, from `color`'s side.
export function differences(fenBest, fenOther, color) {
  const enemy = other(color);
  const a = features(fenBest, color), b = features(fenOther, color), x = features(fenBest, enemy), y = features(fenOther, enemy);
  const out = [];
  const add = (weight, text) => out.push({ weight, text });
  const mat = (a.material - x.material) - (b.material - y.material);
  if (mat >= 1) add(10 + mat, `Material: you come out ${plural(mat, 'point')} better (pawn 1, knight or bishop 3, rook 5, queen 9).`);
  if (mat <= -1) add(9, `Material: you are ${plural(-mat, 'point')} lighter than in the other line, so the gain here is activity or attack, not material.`);
  if (a.count === b.count && a.activity - b.activity >= 4) add(4 + (a.activity - b.activity) / 4, `Activity: your pieces reach ${a.activity} squares instead of ${b.activity}.`);
  if (x.count === y.count && y.activity - x.activity >= 4) add(4 + (y.activity - x.activity) / 4, `Restriction: your opponent’s pieces reach only ${x.activity} squares instead of ${y.activity}.`);
  if (b.kingAttackers - a.kingAttackers >= 1) add(5 + b.kingAttackers, `King safety: ${a.kingAttackers ? 'only ' : ''}${plural(a.kingAttackers, 'enemy piece')} aim${a.kingAttackers === 1 ? 's' : ''} at the squares around your king instead of ${b.kingAttackers}.`);
  if (x.kingAttackers - y.kingAttackers >= 1) add(5 + x.kingAttackers, `Attack: ${plural(x.kingAttackers, 'piece')} of yours aim${x.kingAttackers === 1 ? 's' : ''} at the enemy king’s surroundings instead of ${y.kingAttackers}.`);
  const fresh = (p, q) => p.filter((s) => !q.includes(s));
  const weak = fresh(b.isolated, a.isolated), weakE = fresh(x.isolated, y.isolated);
  if (b.isolated.length > a.isolated.length && weak.length) add(4, `Pawn structure: you avoid an isolated pawn on ${weak[0]} (no neighbour can ever defend it).`);
  if (x.isolated.length > y.isolated.length && weakE.length) add(4, `Pawn structure: your opponent is left with an isolated pawn on ${weakE[0]}, a target for the rest of the game.`);
  const dbl = fresh(b.doubled, a.doubled), dblE = fresh(x.doubled, y.doubled);
  if (b.doubled.length > a.doubled.length && dbl.length) add(3, `Pawn structure: you avoid doubled pawns on the ${dbl[0][0]}-file.`);
  if (x.doubled.length > y.doubled.length && dblE.length) add(3, `Pawn structure: your opponent gets doubled pawns on the ${dblE[0][0]}-file.`);
  const pas = fresh(a.passed, b.passed), pasE = fresh(y.passed, x.passed);
  if (a.passed.length > b.passed.length && pas.length) add(6, `Passed pawn: you get one on ${pas[0]}, and no enemy pawn can stop it.`);
  if (y.passed.length > x.passed.length && pasE.length) add(6, `Passed pawn: your opponent does not get the passed pawn on ${pasE[0]}.`);
  if (a.centre - b.centre >= 2) add(4, `Centre: you control ${a.centre} of the 4 centre squares instead of ${b.centre}.`);
  return out.sort((p, q) => q.weight - p.weight).slice(0, 4).map((d) => d.text);
}

// Walk a line move by move, saying what each move is for.
export function annotate(fen, ucis, max = 6) {
  const board = new Chess(fen), me = board.turn();
  const steps = [];
  let prev = null;
  for (const uci of ucis.slice(0, max)) {
    const before = board.fen(), only = board.moves().length === 1;
    const m = uciMove(board, uci);
    if (!m) break;
    let text = facts(before, uci);
    if (prev?.captured && m.captured && prev.to === m.to) text = `takes back on ${m.to}` + (describeMove(before, uci).length > 1 ? ` and ${describeMove(before, uci)[1]}` : '');
    if (only) text += '. It is the only legal move';
    steps.push({ san: m.san, uci: m.lan, mine: m.color === me, text: cap(text) + '.', fen: board.fen(), from: m.from, to: m.to });
    prev = m;
  }
  return steps;
}

// How you could have found the move yourself: checks, captures, threats, then the worst piece.
function method(fen, best, threat, alts) {
  const board = new Chess(fen), moves = board.moves({ verbose: true });
  const m = moves.find((x) => x.lan === best);
  const checks = moves.filter((x) => /[+#]/.test(x.san)), captures = moves.filter((x) => x.captured);
  const count = `You had ${plural(checks.length, 'check')} and ${plural(captures.length, 'capture')} here.`;
  if (/[+#]/.test(m.san)) return `${count} ${m.san} is one of the checks. Going through every check first, and following each to the end, finds it.`;
  if (m.captured) return `${count} ${m.san} is one of the captures. Going through every capture first, and counting who takes back, finds it.`;
  const opener = checks.length + captures.length ? `${count} None of them is the best move here, so this calls for a quiet move.` : 'There are no checks or captures here, so this is a quiet decision.';
  const targets = describeMove(fen, best).find((f) => /^(forks|attacks|pins|skewers|uncovers)/.test(f));
  if (targets) return `${opener} After checks and captures, look for threats: ${m.san} ${targets}.`;
  if (threat) return `${opener} The key question is “what does my opponent want to do next?” Once you see ${threat.san}, you are looking for a move that deals with it and still improves your position.`;
  const worst = features(fen, board.turn()).worst;
  if (worst && worst.square === m.from) return `${opener} Ask which of your pieces does the least: your ${NAME[worst.type]} on ${worst.square} reached only ${plural(worst.reach, 'square')}, fewer than any other piece. ${m.san} puts it to work.`;
  if (alts.every((a) => a.close)) return `${opener} Several moves are about equally good, so choose by plan, not by calculation.`;
  return `${opener} Pick two or three candidate moves and picture your opponent’s best answer to each. The comparison below is exactly that exercise.`;
}

/**
 * Build the full lesson for a position.
 * analyse(fen, {depth, multipv}) resolves to engine lines, best first.
 * played: the move to compare with (optional). expected: the move already shown as best (optional).
 * last: the opponent's previous move in SAN (optional), so taking back is not described as winning material.
 */
export async function buildLesson(fen, { played = null, expected = null, last = '', analyse, depth = 16, alive = () => true }) {
  const board = new Chess(fen), me = board.turn();
  if (board.isGameOver()) return null;
  const value = (line, f) => pov(whiteValue(line, f.split(' ')[1]), me);
  const top = await analyse(fen, { depth, multipv: 4 });
  if (!alive() || !top.length) return null;
  const lines = top.map((l) => ({ uci: l.pv[0], pv: l.pv, v: value(l, fen) }));
  const measure = async (uci) => {
    const next = after(fen, [uci]).fen();
    const line = terminalScore(next) || (await analyse(next, { depth: depth - 1 }))[0];
    return { uci, pv: [uci, ...line.pv], v: value(line, next) };
  };
  // Keep the move already shown as best when a deeper look says it is just as good.
  let best = lines[0], revised = false;
  if (expected && expected !== best.uci) {
    const e = lines.find((l) => l.uci === expected) || await measure(expected);
    if (!alive()) return null;
    if (winChance(best.v) - winChance(e.v) <= 3 && isMate(best.v) === isMate(e.v)) best = e; else revised = true;
  }
  let mine = null;
  if (played && played !== best.uci) {
    mine = lines.find((l) => l.uci === played) || await measure(played);
    if (!alive()) return null;
  }
  // A natural-looking capture or check that is not among the engine's choices is worth refuting too.
  const known = new Set([best.uci, played, ...lines.map((l) => l.uci)]);
  const tempting = board.moves({ verbose: true }).filter((m) => (m.captured || m.san.includes('+')) && !known.has(m.lan))
    .sort((a, b) => (VALUE[b.captured] || 0) - (VALUE[a.captured] || 0))[0];
  const bait = tempting ? await measure(tempting.lan) : null;
  if (!alive()) return null;

  const bestSan = after(fen, [best.uci]).history().at(-1);
  const bestFacts = describeMove(fen, best.uci);

  // What was the opponent up to?
  let threat = null;
  const passed = passMove(fen);
  if (passed) {
    const [line] = await analyse(passed, { depth: Math.max(10, depth - 4) });
    if (!alive()) return null;
    if (line) {
      const v = value(line, passed);
      // Compare with the best you can do: a real threat costs clearly more than a lost tempo.
      if (winChance(best.v) - winChance(v) >= 15) {
        const swing = -materialSwing(passed, line.pv, me);
        const san = after(passed, line.pv, 1).history().at(-1);
        const move = line.pv[0];
        threat = { uci: move, san, from: move.slice(0, 2), to: move.slice(2, 4),
          text: `If you did nothing useful, your opponent would play ${san}: it ${facts(passed, move)}.${san.endsWith('#') ? '' : isMate(v) && v < 0 ? ` That leads to checkmate${mateIn(v) <= 6 ? ` in ${mateIn(v)}` : ''}.` : swing >= 1 ? ` That would cost you ${plural(swing, 'point')} of material.` : ` Your evaluation would drop from ${say(best.v)} to ${say(v)}.`}` };
      }
    }
  }

  // Why not the other moves?
  const compare = (alt, kind) => {
    const san = after(fen, [alt.uci]).history().at(-1);
    const gap = winChance(best.v) - winChance(alt.v);
    const losesMate = isMate(best.v) && best.v > 0 && !(isMate(alt.v) && alt.v > 0);
    const close = gap < 4 && !losesMate;
    const reply = alt.pv[1], next = after(fen, [alt.uci]);
    let text;
    if (close) text = `About as good (${say(alt.v)}, against ${say(best.v)} for the best move). It ${facts(fen, alt.uci)}. Playing this is not a mistake.`;
    else {
      const story = explain({ fen, uci: alt.uci, best: best.uci, pvBest: best.pv, pvAfter: alt.pv.slice(1), vb: losesMate ? 1500 : best.v, va: alt.v, loss: gap, cls: 'mistake', phase: phaseOf(fen), next: null });
      const replySan = reply ? after(next.fen(), [reply]).history().at(-1) : null;
      if (['mate-allowed', 'hung-piece', 'tactic-allowed'].includes(story.motif) && (!losesMate || gap >= 10)) text = (losesMate ? 'It throws away the forced mate. ' : '') + story.points[0];
      else if (losesMate) text = `It lets your opponent out of the forced mate${!replySan ? '' : gap >= 20 ? `, and ${replySan} hits back: it ${facts(next.fen(), reply)}` : `: ${replySan} keeps the game going`}.`;
      else if (replySan) {
        const lost = materialSwing(fen, best.pv, me) - materialSwing(fen, alt.pv, me);
        text = `Your opponent answers ${replySan}: it ${facts(next.fen(), reply)}.${lost >= 1 ? ` You end up ${plural(lost, 'point')} of material worse off than with ${bestSan}.` : ` You also miss the point of ${bestSan}, which ${bestFacts[0]}.`}`;
      } else text = 'It ends the game at once without winning.';
      text += ` Evaluation: ${say(alt.v)} instead of ${say(best.v)}.`;
    }
    return { san, uci: alt.uci, kind, close, gap, text, steps: annotate(fen, alt.pv, 4) };
  };
  const alternatives = [
    ...(mine ? [compare(mine, 'played')] : []),
    ...lines.filter((l) => l.uci !== best.uci && l.uci !== played).slice(0, mine ? 2 : 3).map((l) => compare(l, 'candidate')),
    ...(bait ? [compare(bait, 'tempting')] : []),
  ];
  const rivals = lines.filter((l) => l.uci !== best.uci);
  const gap = rivals.length ? winChance(best.v) - winChance(rivals[0].v) : 100;
  const nearly = alternatives.filter((a) => a.close).length;

  // The contrast that shows what a quiet move achieves: the same number of moves down both lines.
  const clearly = (l) => l && winChance(best.v) - winChance(l.v) >= 4;
  const against = clearly(mine) ? mine : rivals.find(clearly) || null;
  let changes = [], changesNote = '';
  if (against && !isMate(best.v) && !isMate(against.v)) {
    // Stop where both lines are calm; comparing in the middle of an exchange would mislead.
    const calm = (pv, n) => { const b = after(fen, pv, n), m = pv[n] && uciMove(b, pv[n]); return n >= pv.length || !(m && (m.captured || m.promotion || /[+#]/.test(m.san))); };
    let plies = Math.min(best.pv.length, against.pv.length, 10) & ~1;
    while (plies >= 2 && !(calm(best.pv, plies) && calm(against.pv, plies))) plies -= 2;
    if (plies >= 2) {
      changes = differences(after(fen, best.pv, plies).fen(), after(fen, against.pv, plies).fen(), me);
      changesNote = `Both lines played out ${plural(plies / 2, 'move')} each, best play from both sides, compared with ${after(fen, [against.uci]).history().at(-1)}.`;
    }
  }

  const won = materialSwing(fen, best.pv, me);
  const back = last?.match(/x([a-h][1-8])/)?.[1];
  const recapture = back && best.uci.slice(2, 4) === back;
  const lead = isMate(best.v) && best.v > 0 ? `${bestSan} forces checkmate${mateIn(best.v) > 1 ? ` in ${mateIn(best.v)}` : ''}.`
    : recapture ? `${bestSan} takes back on ${back}, where your opponent has just captured.${bestFacts.length > 1 ? ` It also ${list(bestFacts.slice(1, 3))}.` : ''}`
    : won >= 1 ? `${bestSan} wins ${plural(won, 'point')} of material by the end of the line: it ${list(bestFacts.slice(0, 2))}.`
    : `${bestSan} is best because it ${list(bestFacts.slice(0, 3))}.`;
  const reasons = [lead];
  if (threat && !(isMate(best.v) && best.v > 0)) reasons.push(`It also means ${threat.san} no longer works for your opponent.`);
  if (board.moves().length === 1) reasons.push('It is the only legal move.');
  else if (gap >= 10) reasons.push('Every other move is clearly worse, so this is a position where you must find the exact move.');
  else if (nearly) reasons.push('It is not the only good move here: see the comparison below.');
  if (revised) reasons.push(`(This deeper check prefers ${bestSan} to the move suggested by the faster scan.)`);

  return { fen, me, best: best.uci, bestSan, bestValue: best.v, playedClose: Boolean(mine && winChance(best.v) - winChance(mine.v) < 4 && isMate(best.v) === isMate(mine.v)),
    playedSan: mine ? after(fen, [mine.uci]).history().at(-1) : null, revised, onlyMove: gap >= 10,
    summary: reasons.join(' '), threat, steps: annotate(fen, best.pv, 6), alternatives, changes, changesNote,
    method: method(fen, best.uci, threat, alternatives) };
}

// ---- What a group of mistakes has in common -------------------------------
export function commonThreads(events) {
  const n = events.length;
  if (n < 3) return [];
  const rows = events.map((e) => {
    const board = new Chess(e.fen), best = uciMove(new Chess(e.fen), e.best);
    const forward = board.turn() === 'w' ? 1 : -1;
    return { piece: best.piece, kind: /[+#]/.test(best.san) ? 'check' : best.captured ? 'capture' : 'quiet',
      back: best.piece !== 'p' && (Number(best.to[1]) - Number(best.from[1])) * forward < 0,
      moved: board.get(e.uci.slice(0, 2)).type, phase: e.phase,
      state: e.vb >= 150 ? 'ahead' : e.vb <= -150 ? 'behind' : 'level' };
  });
  const out = [];
  const most = (key, skip = []) => {
    const c = {};
    for (const r of rows) if (!skip.includes(r[key])) c[r[key]] = (c[r[key]] || 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0] || [null, 0];
  };
  const [kind, k] = most('kind');
  if (k / n >= 0.6) out.push(kind === 'quiet' ? `In ${k} of ${n} the right move was a quiet one, not a check or capture. You need to look beyond the forcing moves.` : `In ${k} of ${n} the right move was a ${kind}. Listing every ${kind} before you move would have put it in front of you.`);
  const [piece, p] = most('piece');
  if (p / n >= 0.5) out.push(`In ${p} of ${n} the move you needed was with a ${NAME[piece]}.`);
  const back = rows.filter((r) => r.back).length;
  if (back >= 3 && back / n >= 0.4) out.push(`In ${back} of ${n} the best move went backwards. Retreating moves are easy to overlook.`);
  const [state, s] = most('state');
  if (s / n >= 0.6) out.push(state === 'ahead' ? `${s} of ${n} came when you were already clearly better.` : state === 'behind' ? `${s} of ${n} came when you were already in trouble.` : `${s} of ${n} came in roughly level positions, so these are the moments that decided the game.`);
  const [phase, h] = most('phase');
  if (h / n >= 0.6) out.push(`${h} of ${n} happened in the ${phase.toLowerCase()}.`);
  return out.slice(0, 3);
}

// Why a wrong try fails, without giving the answer away.
export function refute(j) {
  const e = j.event, board = new Chess(e.fen), tried = uciMove(board, e.uci);
  if (j.story && ['mate-allowed', 'hung-piece', 'tactic-allowed'].includes(j.story.motif)) {
    const safe = j.story.points.filter((p) => !p.includes(j.story.bestSan) && !p.startsWith('The engine’s idea'));
    if (safe.length) return safe.join(' ');
  }
  if (isMate(j.vb) && j.vb > 0) return `${tried.san} does not lose, but it lets a forced win slip.`;
  const reply = e.pvAfter[0], now = board.fen(), m = reply && uciMove(board, reply);
  if (!m) return `${tried.san} is not the strongest move.`;
  return `After ${tried.san} your opponent answers ${m.san}: it ${facts(now, reply)}. You would stand at ${say(j.va)}, and there is a move that gets you more.`;
}
