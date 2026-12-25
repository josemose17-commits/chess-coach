import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { NodeEngine } from './helpers/node-engine.js';
import { buildLesson, commonThreads, refute, passMove, features } from '../src/lesson.js';
import { MOTIFS } from '../src/coach.js';

const engine = new NodeEngine();
after(() => engine.close());
const analyse = (fen, opts) => engine.analyse(fen, opts);

test('a lesson names the opponent threat and refutes the played move', async () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
  const l = await buildLesson(fen, { played: 'g8f6', analyse, depth: 12 });
  assert.equal(l.threat.san, 'Qxf7#');
  const mine = l.alternatives.find((a) => a.kind === 'played');
  assert.equal(mine.san, 'Nf6');
  assert.equal(mine.close, false);
  assert.match(mine.text, /checkmate/);
  assert.notEqual(l.best, 'g8f6');
});

test('every step of a lesson is a legal move with a reason', async () => {
  const fen = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8';
  const l = await buildLesson(fen, { played: 'h2h3', analyse, depth: 12 });
  const board = new Chess(fen);
  for (const s of l.steps) {
    board.move(s.san);
    assert.equal(board.fen(), s.fen);
    assert.ok(s.text.length > 10);
  }
  assert.ok(l.alternatives.length >= 2);
  assert.ok(l.method && l.summary.startsWith(l.bestSan));
});

test('a lesson works when the best move is a forced mate, and on finished games', async () => {
  const l = await buildLesson('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { played: 'a1a2', analyse, depth: 12 });
  assert.equal(l.bestSan, 'Ra8#');
  assert.match(l.summary, /forces checkmate/);
  assert.equal(await buildLesson('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', { analyse, depth: 8 }), null);
});

test('no threat is claimed while in check', () => {
  assert.equal(passMove('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1'), null);
});

test('pawn features are counted correctly', () => {
  const f = features('4k3/8/8/p7/8/P1P5/2P5/4K3 w - - 0 1', 'w');
  assert.deepEqual(f.doubled, ['c2']);
  assert.deepEqual([...f.isolated].sort(), ['a3', 'c2', 'c3']);
  assert.deepEqual([...f.passed].sort(), ['c2', 'c3']);
});

test('refuting a wrong try does not name the best move', () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
  const text = refute({ event: { fen, uci: 'a1a2', pvAfter: ['g7g6'] }, vb: 99999, va: 500, story: null });
  assert.doesNotMatch(text, /Ra8/);
  const story = { motif: 'mate-allowed', bestSan: 'Qe7', points: ['Your opponent can play Qxf7#, and it is checkmate.', 'Qe7 was needed.'] };
  const start = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
  assert.equal(refute({ event: { fen: start, uci: 'g8f6', pvAfter: ['h5f7'] }, vb: 30, va: -99999, story }), story.points[0]);
});

test('every weakness says why it costs games', () => {
  for (const [k, m] of Object.entries(MOTIFS)) assert.ok(m.why?.length > 40, k);
  assert.deepEqual(commonThreads([]), []);
});

test('taking back is not described as winning material', async () => {
  const fen = 'rn1qkbnr/ppp2ppp/3p4/4P3/4P3/5b2/PPP2PPP/RNBQKB1R w KQkq - 0 5';
  const l = await buildLesson(fen, { analyse, depth: 10, last: 'Bxf3' });
  assert.equal(l.bestSan, 'Qxf3');
  assert.match(l.summary, /^Qxf3 takes back on f3/);
  assert.doesNotMatch(l.summary, /pawn on e4, which was attacked/);
});
