import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('the new settings keys are in both STORAGE maps, spelled the same (a key in one map only writes to "undefined")', async () => {
  const [runtime, startApp] = await Promise.all([
    read('../../public/controller/runtime.js'),
    read('../../public/controller/start-app.js')
  ]);
  for (const key of ['speedOverrideSeconds', 'prayerIntervalSeconds', 'summaryStyle', 'signVideoLinks']) {
    const entry = new RegExp(`\\b${key}: '${key}'`);
    assert.match(runtime, entry, `runtime.js STORAGE is missing ${key}`);
    assert.match(startApp, entry, `start-app.js STORAGE is missing ${key}`);
  }
});

test('the settings page has the speed, prayer, summary style, language note and sign video controls', async () => {
  const html = await read('../../public/index.html');
  for (const id of [
    'summaryInterval', 'summaryIntervalAuto', 'prayerInterval', 'prayerIntervalValue', 'summaryStyle',
    'speechLanguageNote', 'signVideoList', 'signVideoLabel', 'signVideoUrl', 'signVideoAdd', 'signVideoMessage'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `#${id}`);
  }
  assert.doesNotMatch(html, /id="summaryInterval"[^>]*\bdisabled\b/, 'the speed slider is live');
  assert.match(html, /id="prayerInterval"[^>]*min="5"[^>]*max="20"[^>]*value="8"/, 'prayer speed is 5 to 20, default 8');
  assert.match(html, /<option value="standard">[^<]*<\/option>\s*<option value="simple">/, 'standard first, so it stays the default');
});

test('the board has its speed readout and a sign video panel with Show video and Back to cards', async () => {
  const html = await read('../../public/index.html');
  for (const id of [
    'boardSpeed', 'boardSignVideo', 'boardSignVideoSelect', 'boardSignVideoShow', 'boardSignVideoBack', 'boardSignVideoState'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `#${id}`);
  }
  assert.match(html, /Show video/);
  assert.match(html, /Back to cards/);
});

test('the TV window is opened under one shared name everywhere', async () => {
  const [startApp, board, signVideo] = await Promise.all([
    read('../../public/controller/start-app.js'),
    read('../../public/controller/controller-board.js'),
    read('../../public/services/sign-video.js')
  ]);
  assert.match(signVideo, /TV_WINDOW_NAME = 'meeting-companion-tv'/);
  assert.match(startApp, /window\.open\('output\.html', TV_WINDOW_NAME/);
  assert.match(board, /TV_WINDOW_NAME/);
  assert.doesNotMatch(startApp, /meeting-companion-output/);
});

test('the speed slider, Auto button, prayer slider and summary style are wired to the runtime', async () => {
  const startApp = await read('../../public/controller/start-app.js');
  assert.match(startApp, /summaryIntervalInput\?\.addEventListener\('input'[\s\S]*?runtime\.setSpeedOverride\(e\.target\.value\)/);
  assert.match(startApp, /summaryIntervalAuto\?\.addEventListener\('click'[\s\S]*?runtime\.setSpeedOverride\(null\)/);
  assert.match(startApp, /prayerIntervalInput\?\.addEventListener\('input'[\s\S]*?runtime\.setPrayerInterval/);
  assert.match(startApp, /summaryStyleSelect\?\.addEventListener\('change'[\s\S]*?runtime\.setSummaryStyle/);
});

test('saved sign video links are read back at boot and written on every change', async () => {
  const startApp = await read('../../public/controller/start-app.js');
  assert.match(startApp, /signVideoLinks: parseStoredLinks\(localStorage\.getItem\(STORAGE\.signVideoLinks\)\)/);
  assert.match(startApp, /localStorage\.setItem\(STORAGE\.signVideoLinks, JSON\.stringify\(links\)\)/);
  assert.match(startApp, /addVideoLink\(ctx\.state\.signVideoLinks/);
  assert.match(startApp, /removeVideoLink\(ctx\.state\.signVideoLinks/);
});

test('summary style and the main interval keep today\'s defaults', async () => {
  const startApp = await read('../../public/controller/start-app.js');
  // An absent or damaged stored value is standard and Auto, so a talk behaves exactly as before.
  assert.match(startApp, /summaryStyle: clampSummaryStyle\(localStorage\.getItem\(STORAGE\.summaryStyle\)\)/);
  assert.match(startApp, /speedOverrideSeconds: clampSpeedOverrideSeconds\(localStorage\.getItem\(STORAGE\.speedOverrideSeconds\)\)/);
});

test('the video failure paths are wired: the TV page reports back, and a quiet TV ends a direct video', async () => {
  const [startApp, output] = await Promise.all([
    read('../../public/controller/start-app.js'),
    read('../../public/output/output.js')
  ]);
  assert.match(startApp, /onMediaStatus: \(status\) => \{\s*if \(status === 'error'\) runtime\.videoFailed\(/);
  assert.match(startApp, /!connected && ctx\.state\.videoShowing\?\.direct[\s\S]*?runtime\.videoFailed\(/);
  assert.match(startApp, /status === 'playing'\) runtime\.videoPlaying\(\)/);
  assert.match(output, /reportMedia\('error'\)/);
  assert.match(output, /reportMedia\('playing'\)/);
});
