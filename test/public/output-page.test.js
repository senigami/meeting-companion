import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function read(path) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

test('the output page has the display, viewport, stack and countdown', async () => {
  const html = await read('../../public/output.html');

  assert.match(html, /<main\b[^>]*id="display"/);
  assert.match(html, /id="transcriptViewport"/);
  assert.match(html, /id="transcriptStack"/);
  assert.match(html, /id="displayCountdown"/);
  assert.match(html, /id="displayCountdownFill"/);
});

test('the output page has no rail, no settings and no controls', async () => {
  const html = await read('../../public/output.html');

  assert.doesNotMatch(html, /id="panel"|<aside\b/);
  // The one control is the prompt that appears when the browser refuses a full screen request.
  const withoutPrompt = html.replace(/<button id="fullscreenPrompt"[^>]*>[^<]*<\/button>/, '');
  assert.doesNotMatch(withoutPrompt, /settings|manualBar|<button\b|<input\b|<select\b|<textarea\b/i);
});

test('the only script on the output page is the module, with no inline code', async () => {
  const html = await read('../../public/output.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];

  assert.equal(scripts.length, 1);
  assert.match(scripts[0][1], /type="module"/);
  assert.match(scripts[0][1], /src="output\/output\.js"/);
  assert.equal(scripts[0][2].trim(), '');
});

test('the output page never calls an API', async () => {
  const js = await read('../../public/output/output.js');

  assert.doesNotMatch(js, /\bfetch\s*\(|XMLHttpRequest|\/api\//);
});

test('the output stylesheet uses no chrome tokens', async () => {
  const css = await read('../../public/styles/output.css');

  assert.doesNotMatch(css, /--chrome-/);
});

test('the output page plays a direct video from the snapshot, checked again on this side', async () => {
  const js = await read('../../public/output/output.js');

  assert.match(js, /snapshot\.media/);
  assert.match(js, /sanitizeMedia\(/);
  assert.match(js, /createVideoElement\(/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|document\.write/);
});

test('the framed website is sandboxed and can never navigate the TV page', async () => {
  const js = await read('../../public/output/output.js');
  const sandbox = js.match(/setAttribute\('sandbox', '([^']*)'\)/);

  assert.ok(sandbox, 'the iframe gets a sandbox attribute');
  assert.deepEqual(
    sandbox[1].split(' ').sort(),
    ['allow-forms', 'allow-popups', 'allow-presentation', 'allow-same-origin', 'allow-scripts']
  );
  assert.doesNotMatch(sandbox[1], /top-navigation/);
});
