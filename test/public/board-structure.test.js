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
  for (const id of [
    'boardStatusBar', 'boardNext', 'boardWaiting', 'boardLeft', 'boardRight', 'boardDeck', 'boardSpeakers', 'boardSignVideo', 'boardToggle', 'holdTv',
    'holdSecondsInput', 'boardWaitingList', 'boardDiscardWaiting', 'boardNextEdit', 'boardNewCard'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  // The board elements inside the display are the New card button, its draft card, and the divider.
  const display = html.slice(html.indexOf('<main id="display"'), html.indexOf('</main>'));
  assert.deepEqual([...display.matchAll(/id="(board[^"]*)"/g)].map((match) => match[1]), [
    'boardDraftCard', 'boardDraftEdit', 'boardDraftSend', 'boardDraftDiscard', 'boardNewCard', 'boardSourceDivider'
  ]);
  // Each area of the deck layout has a panel, and the old bottom bar is not shown on the board.
  const css = await read('../../public/styles/board.css');
  for (const area of ['topbar', 'left', 'next', 'cards', 'right']) {
    assert.match(css, new RegExp(`grid-area:\\s*${area};`), area);
  }
  assert.match(css, /#root\.is-board #manualBar/);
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

test('the deck puts the rate row first and inserts its three sliders ahead of Hold each card', async () => {
  const html = await read('../../public/index.html');
  assert.ok(html.indexOf('id="boardRateRow"') < html.indexOf('id="boardHoldRow"'));
  const js = await read('../../public/controller/controller-board.js');
  assert.match(js, /planMove\(\$\(id\), el\.deck, \$\('boardHoldRow'\)\)/);
  assert.match(html, /id="icon-grip"/);
  for (const id of ['boardLeftDivider', 'boardRightDivider']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*role="separator"[^>]*aria-orientation="vertical"`), id);
  }
});

test('a column divider is its own positioning box, so its hover highlight stays inside it', async () => {
  const css = await read('../../public/styles/board.css');
  assert.match(css, /#root\.is-board \.boardColumnDivider\s*\{[^}]*position:\s*relative;/);
});

test('the board hides the Song mode button, and only on the board', async () => {
  const css = await read('../../public/styles/board.css');
  assert.match(css, /#root\.is-board \.boardStatusBar \.modeGrid \.mode\[data-mode="song"\]\s*\{\s*display:\s*none;/);
  const html = await read('../../public/index.html');
  assert.match(html, /data-mode="song"/, 'the button stays in the markup for the board-off page');
  const rule = css.match(/\[data-mode="song"\]/g) || [];
  assert.equal(rule.length, 1, 'no other rule targets the song button');
});
