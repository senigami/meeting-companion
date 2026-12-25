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

test('TV cards drop the clock time and the mode label but keep a speaker name and the mode colour edge', async () => {
  const css = await read('../../public/styles/output.css');

  assert.match(css, /\.outputShell \.transcript-time,\s*\.outputShell \.transcript-meta-label,[\s\S]*?\{\s*display:\s*none;/);
  // A name stays: only a meta row with no speaker and no header value is dropped whole.
  assert.match(css, /\.transcript-meta:not\(:has\(\.transcript-speaker, \.transcript-meta-value\)\)/);
  assert.doesNotMatch(css, /\.outputShell \.transcript-speaker\s*\{[^}]*display:\s*none/);
  assert.doesNotMatch(css, /\.outputShell \.transcript-meta-value\s*\{[^}]*display:\s*none/);
  const layout = await read('../../public/styles/layout.css');
  assert.match(layout, /--card-accent:/, 'the mode colour edge is untouched');
  assert.match(layout, /\.transcript-text \{[^}]*line-height:\s*1\.08;/s, 'line height stays 1.08');
});

test('a quiet feed shows the words "Paused. Please wait." in place of the dot, as plain text', async () => {
  const html = await read('../../public/output.html');
  const js = await read('../../public/output/output.js');

  assert.match(html, /<p id="quietLine"[^>]*role="status"[^>]*hidden>Paused\. Please wait\.<\/p>/);
  assert.doesNotMatch(html, /silentDot/);
  assert.match(js, /onSilent:[\s\S]*quietLine\.hidden = false/);
  assert.match(js, /quietLine\.hidden = true/, 'the next snapshot takes it down');
});

test('a website on the TV gets a short title card and a dark frame, never white', async () => {
  const html = await read('../../public/output.html');
  const css = await read('../../public/styles/output.css');
  const js = await read('../../public/output/output.js');

  assert.match(html, /id="siteTitle"/);
  assert.match(js, /siteTitleText\.textContent = frame\.label/);
  assert.match(css, /\.outputFrame\s*\{[^}]*background:\s*#0a0b10;/s);
  assert.doesNotMatch(css, /\.outputFrame\s*\{[^}]*background:\s*#fff/s);
});

test('a card cut by the top edge is hidden, so the reader only ever sees whole cards', async () => {
  const js = await read('../../public/output/output.js');
  const css = await read('../../public/styles/output.css');

  assert.match(js, /function hideClippedTopCard\(\)/);
  assert.match(js, /classList\.toggle\('isClipped'/);
  assert.match(js, /clippedCardFlags\(cards, top\)/, 'clipping goes through clippedCardFlags, which never hides the newest card');
  assert.match(css, /\.transcript-item\.isClipped\s*\{\s*visibility:\s*hidden;/);
});
