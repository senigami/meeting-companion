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
  assert.match(html, /id="manualInput" type="text" placeholder="Type a line to show immediately"/);
  const board = await read('../../public/controller/controller-board.js');
  assert.match(board, /next \? 'Type a line for the TV\. It goes out at once\.' : 'Type a line to show immediately'/);
  assert.match(html, /id="speakerNameInput"[^>]*placeholder="Who is speaking"/);
});

test('a waiting line shows its words and age at rest; Edit and Remove take a 64px slot on hover or focus, and stay up where nothing can hover', async () => {
  const css = await read('../../public/styles/board.css');
  assert.match(css, /#root\.is-board \.boardPanel button\.boardChunkAction \{[^}]*opacity:\s*0;/s);
  assert.match(css, /#root\.is-board \.boardChunk:focus-within button\.boardChunkAction \{\s*opacity:\s*1;/);
  assert.match(css, /@media \(hover: none\) \{\s*#root\.is-board \.boardChunk button\.boardChunkAction \{\s*opacity:\s*1;/);
  assert.match(css, /#root\.is-board \.boardChunk \{\s*position: relative;\s*padding-right: 76px;/, 'the words keep the same width in every state');
  assert.match(css, /#root\.is-board \.boardSiteEdit \{\s*opacity:\s*0;/);
});

test('the shortcuts sheet lists the keys the code actually handles, and a button opens it from the tool group', async () => {
  const html = await read('../../public/index.html');
  const sheet = html.slice(html.indexOf('id="shortcutsDialog"'), html.indexOf('</dialog>', html.indexOf('id="shortcutsDialog"')));
  for (const key of ['Return', 'E', 'X', 'N', 'S', 'Delete', 'Alt + Up/Down', 'Ctrl/Cmd + Enter', 'Enter', 'Esc', 'P', 'U', '1', '2', '4', 'O', '/', '?']) {
    assert.match(sheet, new RegExp(`<kbd class="shortcutsKey">${key.replace('?', '\\?').replace('+', '\\+')}</kbd>`), key);
  }
  assert.doesNotMatch(sheet, /<kbd class="shortcutsKey">3<\/kbd>/, 'Song is off the board');
  const tools = html.slice(html.indexOf('id="boardToolSlot"'), html.indexOf('</div>', html.indexOf('id="boardToolSlot"')));
  assert.match(tools, /id="boardShortcutsButton"/);
  const source = await read('../../public/controller/start-app.js');
  assert.match(source, /e\.key === '\?'/);
  assert.match(source, /isTypingTarget/, 'a field swallows the key before the sheet sees it');
  const controller = await read('../../public/controller/controller-board.js');
  assert.match(controller, /planMove\(\$\(id\), \$\('boardToolSlot'\), \$\('boardShortcutsButton'\)\)/, 'the ? button stays last, before the divider and Clear');
});

test('the status capsule has a popover and Settings opens on Reading pace with Display left in Timing', async () => {
  const html = await read('../../public/index.html');
  assert.match(html, /id="railStatusPopover"[^>]*\spopover/);
  assert.match(html, /Clears by itself once it is fixed\./);
  const pace = html.slice(html.indexOf('data-settings-section="pace"'), html.indexOf('data-settings-section="timing"'));
  for (const id of ['pacePreviewText', 'summaryMaxWords', 'summaryInterval', 'prayerInterval', 'readingPaceProfileSelect']) assert.match(pace, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(pace, /showDisplayCountdown/);
  const navs = [...html.matchAll(/data-settings-nav="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(navs.slice(0, 3), ['alerts', 'pace', 'timing']);
});

test('increased contrast is controller only: one block in contrast.css, imported last, and the TV stylesheet never loads it', async () => {
  const css = await read('../../public/styles/contrast.css');
  assert.match(css, /@media \(prefers-contrast: more\)/);
  assert.match(css, /background-image: none !important/, 'the card gradient goes');
  // The computed-style sweep (every visible element on the board, the board-off rail and each Settings pane, under
  // prefers-contrast: more) finds no alpha below 1 in a background or border colour. These are the only things that
  // stay translucent or shaded on purpose, and each has a rule here or a reason:
  assert.match(css, /body \.mode-icon \{\s*background-color: #f2f2f7 !important/, 'glyph masks are solid');
  assert.match(css, /box-shadow: inset 0 0 0 2px #ffffff !important/, 'the white ring on the selected mode, Send now and the primary buttons is the one intended shadow');
  assert.match(css, /body :is\(button, input, select, textarea\):not\(/, 'every other control gets a solid fill');
  assert.match(css, /body input\[type="checkbox"\]:checked \{\s*background-color: var\(--chrome-accent-fill\) !important/, 'a switch still says on by colour');
  assert.match(css, /body \.programRowMinus \{\s*background-color: #d70015 !important/, 'the remove minus stays red');
  // The TV canvas preview (.display-panel) is the TV's own surface and is left as it is.
  assert.doesNotMatch(css, /\.display-panel/);
  const entry = await read('../../public/style.css');
  assert.ok(entry.trimEnd().endsWith('@import url("./styles/contrast.css");'), 'last, so it follows board.css');
  const output = await read('../../public/styles/output.css');
  assert.doesNotMatch(output, /prefers-contrast|contrast\.css/);
  const html = await read('../../public/output.html');
  assert.doesNotMatch(html, /contrast/);
  const others = (await Promise.all(['base', 'board', 'controls', 'layout', 'settings'].map((name) => read(`../../public/styles/${name}.css`)))).join('\n');
  assert.doesNotMatch(others, /prefers-contrast/, 'one block, in contrast.css');
});

test('a speaker row in Edit has a red minus, a grip and an inline question, and nothing is removed until Remove', async () => {
  const view = await read('../../public/controller/view.js');
  for (const name of ['programRowMinus', 'programRowGrip', 'programRowConfirm', 'programRowQuestion', 'programRowCancel', 'programRowConfirmRemove']) assert.match(view, new RegExp(name), name);
  const board = await read('../../public/controller/controller-board.js');
  assert.match(board, /programRowConfirmRemove[\s\S]{0,200}runtime\.removeProgramEntry/);
  assert.match(board, /event\.altKey/);
  const css = await read('../../public/styles/board.css');
  assert.match(css, /\.programRow\[data-drop="before"\]/);
  assert.match(css, /\.programRow\[data-confirm="true"\]/);
});

test('the board-off rail leads with Mode, drops the product name, and docks Display inside it', async () => {
  const html = await read('../../public/index.html');
  assert.doesNotMatch(html, /class="railBrand"/);
  assert.match(html, /<use href="#icon-chevrons-right">/);
  assert.match(html, /<use href="#icon-panel-bottom">/);
  assert.match(html, /id="viewPanelBack"/);
  const css = await read('../../public/styles/controls.css');
  assert.match(css, /#root:not\(\.is-board\) \.operatorRail \.modeBar \{\s*grid-row: 1;/);
  assert.match(css, /#root:not\(\.is-board\) \.operatorRail #clear \{\s*grid-row: 10;/);
  assert.match(css, /#root:not\(\.is-board\) \.viewDrawer \{[^}]*width: var\(--operator-rail-width/s);
});
