import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('index.html has no duplicated ids, so the board reuses the rail controls instead of copying them', async () => {
  const html = await read('../../public/index.html');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  const seen = new Set();
  const duplicates = ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  assert.deepEqual(duplicates, []);
});

test('the board markup sits inside #root next to the display and rail, never inside them', async () => {
  const html = await read('../../public/index.html');
  for (const id of ['boardStatusBar', 'boardTvHead', 'boardStage', 'boardToggle', 'holdTv', 'holdSecondsInput', 'boardWaitingList', 'boardDiscardWaiting']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  const display = html.slice(html.indexOf('<main id="display"'), html.indexOf('</main>'));
  assert.doesNotMatch(display, /board/);
  assert.match(html, /<input id="holdSecondsInput" type="range" min="0" max="10"/);
});

test('the board stylesheet is imported like the others and scopes everything under #root.is-board', async () => {
  const entry = await read('../../public/style.css');
  assert.match(entry, /@import url\("\.\/styles\/board\.css"\);/);
  const css = await read('../../public/styles/board.css');
  assert.match(css, /#root\.is-board\s*\{[^}]*display|#root\.is-board\s*\{[^}]*grid-template-areas/s);
  // The TV's shared viewer settings are untouched: the compact display is a board-only override.
  assert.match(css, /#root\.is-board #display\s*\{[^}]*--font-size:\s*18px/s);
  assert.doesNotMatch(css, /documentElement|applyViewerSettings/);
});

test('the board code builds rows with DOM methods, never an HTML string', async () => {
  const js = await read('../../public/controller/controller-board.js');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
});
