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
  // The TV's shared viewer settings are untouched: the thumbnail is a board-only override, the TV's
  // 84px type at 240 of its 1920 pixels.
  assert.match(css, /#root\.is-board #display\s*\{[^}]*width:\s*240px;[^}]*height:\s*135px;[^}]*--font-size:\s*10\.5px/s);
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

test('the top bar is one row of five groups that never wraps, with Clear alone at the far end', async () => {
  const html = await read('../../public/index.html');
  const css = await read('../../public/styles/board.css');
  const bar = html.slice(html.indexOf('<header id="boardStatusBar"'), html.indexOf('</header>'));
  const order = ['boardStatusSlot', 'boardControlSlot', 'boardSendNow', 'boardModeSlot', 'boardTvCapsule', 'boardSpacer', 'boardToolSlot', 'boardDivider', 'boardClearSlot'];
  const at = order.map((id) => bar.indexOf(id));
  assert.ok(at.every((index) => index >= 0), 'every group is in the bar');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in this order');
  assert.match(css, /#root\.is-board \.boardStatusBar\s*\{[^}]*flex-wrap:\s*nowrap;/s);
});

test('the board toggle has its own three-column symbol, apart from Display and Settings', async () => {
  const html = await read('../../public/index.html');
  assert.match(html, /<symbol id="icon-columns"/);
  assert.match(html, /id="boardToggle"[\s\S]*?<use href="#icon-columns"><\/use>/);
  assert.doesNotMatch(html.slice(html.indexOf('id="boardToggle"'), html.indexOf('id="outputStatus"')), /icon-panel-right/);
});

test('the amber banner and the TV popover are platform markup with no copied controls', async () => {
  const html = await read('../../public/index.html');
  assert.match(html, /id="boardBanner"[^>]*role="status"/);
  assert.match(html, /id="boardTvPopover"[^>]*popover/);
  assert.match(html, /id="boardTvCapsule"[^>]*popovertarget="boardTvPopover"/);
  const css = await read('../../public/styles/base.css');
  assert.match(css, /--chrome-accent-fill:\s*#0071e3;/);
});

test('Settings is a fixed dialog with a symbol on every nav row and no eyebrow', async () => {
  const html = await read('../../public/index.html');
  const css = await read('../../public/styles/settings.css');
  const nav = html.slice(html.indexOf('<nav class="settingsNav"'), html.indexOf('</nav>'));
  assert.equal((nav.match(/class="settingsNavItem"/g) || []).length, (nav.match(/<use href="#icon-/g) || []).length);
  const header = html.slice(html.indexOf('<header class="settingsHeader"'), html.indexOf('</header>', html.indexOf('<header class="settingsHeader"')));
  assert.doesNotMatch(header, /eyebrow/);
  assert.match(css, /\.settingsOverlay\.settingsModal\s*\{[^}]*height:\s*min\(720px, calc\(100dvh - 2rem\)\);/s);
  assert.match(css, /\.settingsNavItem\[aria-current='true'\]\s*\{[^}]*background:\s*var\(--chrome-accent-fill\);/s);
});

test('the website state in the thumbnail is opaque, because the margin guide pseudo starts at opacity 0', async () => {
  const css = await read('../../public/styles/board.css');
  const rule = css.match(/#root\.is-board #display\[data-website="true"\]::after\s*\{[^}]*\}/)?.[0] || '';
  assert.match(rule, /opacity:\s*1;/);
  assert.match(rule, /box-shadow:\s*none;/);
  assert.match(rule, /transition:\s*none;/);
});

test('Settings rows keep their natural height in the fixed dialog, and the Timing pane says where the sliders went', async () => {
  const css = await read('../../public/styles/settings.css');
  const html = await read('../../public/index.html');
  assert.match(css, /\.settingsDetail \{[^}]*align-content:\s*start;/s);
  assert.match(css, /#root\.is-board \.settingsPaceNote \{\s*display:\s*block;/);
  assert.match(html, /class="field-note settingsPaceNote"[^>]*>[^<]*Pace row/);
});

test('the composer and speaker field placeholders say what the line does', async () => {
  const html = await read('../../public/index.html');
  assert.match(html, /id="manualInput" type="text" placeholder="Type a line for the TV\. It goes out at once\."/);
  assert.match(html, /id="speakerNameInput"[^>]*placeholder="Type a name for a header card"/);
});

test('a waiting line shows its words and age at rest, with remove and the website pencil only on hover or focus', async () => {
  const css = await read('../../public/styles/board.css');
  assert.match(css, /#root\.is-board \.boardChunkRemove \{[^}]*opacity:\s*0;/s);
  assert.match(css, /#root\.is-board \.boardChunk:hover \.boardChunkRemove,\s*#root\.is-board \.boardChunk:focus-within \.boardChunkRemove \{\s*opacity:\s*1;/);
  assert.match(css, /#root\.is-board \.boardSiteEdit \{\s*opacity:\s*0;/);
});
