// Shows a lesson next to a board: loads it, renders it, and lets every move be clicked.
import { engine, esc } from './core.js';
import { buildLesson } from './lesson.js';

const cache = new Map();
const analyse = (fen, opts) => engine.analyse(fen, { ...opts, movetime: 5000 });
const chips = (steps, set) => steps.map((s, i) => `<button type="button" data-lset="${set}" data-lstep="${i}">${esc(s.san)}</button>`).join('');

function render(l) {
  const mark = (a) => (a.close ? '<span class="badge fine">also good</span>' : a.gap >= 20 ? '<span class="badge blunder">fails</span>' : '<span class="badge mistake">weaker</span>');
  return `<div class="lessonbox">
    <h3>Why ${esc(l.bestSan)}?</h3>
    <p>${esc(l.summary)}</p>
    ${l.playedClose ? `<p class="note">On this deeper check, ${esc(l.playedSan)} turns out to be nearly as good as ${esc(l.bestSan)}. Do not worry about this one.</p>` : ''}
    ${l.threat ? `<h4>What your opponent wanted</h4><p>${esc(l.threat.text)}</p>` : ''}
    <h4>The idea, move by move</h4>
    <ol class="steps">${l.steps.map((s, i) => `<li><button type="button" data-lset="best" data-lstep="${i}">${esc(s.san)}</button><span><span class="who">${s.mine ? 'You' : 'Opponent'}</span> ${esc(s.text)}</span></li>`).join('')}</ol>
    ${l.alternatives.length ? `<h4>Why not something else?</h4>${l.alternatives.map((a, k) => `<div class="alt"><p><b>${esc(a.san)}</b>${a.kind === 'played' ? ' (your move)' : a.kind === 'tempting' ? ' (tempting)' : ''} ${mark(a)}</p><p>${esc(a.text)}</p><p class="line">${chips(a.steps, k)}</p></div>`).join('')}` : ''}
    ${l.changes.length ? `<h4>What you get out of it</h4><ul>${l.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul><p class="muted">${esc(l.changesNote)}</p>` : ''}
    <h4>How to find it yourself</h4><p>${esc(l.method)}</p>
    <p class="muted">Click any move to see it on the board. Lines are Stockfish’s, up to 16 half-moves deep.</p>
    <div class="row lback" hidden><button type="button" class="primary" data-lback="1">Back to the position</button></div>
  </div>`;
}

// opts: {board, fen, played, expected, onBack}. onBack puts the board back where the caller had it.
export async function showLesson(el, { board, fen, played = null, expected = null, last = '', onBack }) {
  const token = Symbol();
  el.lessonToken = token;
  const alive = () => el.lessonToken === token && el.isConnected;
  const key = [fen, played, expected, last].join('|');
  el.onclick = null;
  let lesson = cache.get(key);
  if (!lesson) {
    el.innerHTML = '<div class="lessonbox"><p class="muted">Working out exactly why, and testing the other moves… a few seconds.</p></div>';
    await new Promise((r) => setTimeout(r, 250)); // skip work when someone is clicking through quickly
    if (!alive()) return;
    try { lesson = await buildLesson(fen, { played, expected, last, analyse, alive }); } catch (e) {
      if (alive()) el.innerHTML = `<div class="lessonbox"><p>The full explanation could not be worked out: ${esc(e.message)}</p></div>`;
      return;
    }
    if (!alive()) return;
    if (!lesson) { el.innerHTML = ''; return; }
    cache.set(key, lesson);
  }
  el.innerHTML = render(lesson);
  const mark = (b) => { for (const x of el.querySelectorAll('[data-lstep]')) x.classList.toggle('on', x === b); el.querySelector('.lback').hidden = !b; };
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.lback) { mark(null); onBack(); return; }
    const steps = b.dataset.lset === 'best' ? lesson.steps : lesson.alternatives[b.dataset.lset].steps;
    const s = steps[b.dataset.lstep];
    board.set({ fen: s.fen, lastMove: [s.from, s.to], arrows: [], movable: null });
    mark(b);
    // On narrow screens the board sits above the text, so bring it back into view.
    const r = board.el.getBoundingClientRect();
    if (r.bottom < r.height * 0.6 || r.top > innerHeight - r.height * 0.6) board.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
}
export function clearLesson(el) { if (el) { el.lessonToken = null; el.onclick = null; el.innerHTML = ''; } }
