// #46. Three failures on this page were found only by walking it in a browser, the worst being a
// Save button that shipped completely dead while the suite stayed green: with no handler the form
// did a native GET, dropped ?results, landed on the intro screen with a live START, and armed a
// re-run that would overwrite the results being saved. Every existing test here reads the HTML and
// checks a proxy (an id, a word, a colour token), which is exactly what could not catch that.
//
// So these drive the real module with a fake DOM and assert what happened: a request went out, the
// native submit did not, one press advances exactly one card, and the flow reaches the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { PRACTICE_CARDS, READING_PACE_CARDS } from '../../public/services/reading-pace-cards.js';

function createNode(initial = {}) {
  return {
    textContent: '',
    value: '',
    hidden: false,
    open: false,
    innerHTML: '',
    className: '',
    classList: {
      classes: new Set(),
      add(...names) { names.forEach((n) => this.classes.add(n)); },
      remove(...names) { names.forEach((n) => this.classes.delete(n)); },
      contains(name) { return this.classes.has(name); }
    },
    handlers: {},
    children: [],
    style: { setProperty() {} },
    addEventListener(type, handler) {
      this.handlers[type] = handler;
    },
    appendChild(node) {
      this.children.push(node);
      return node;
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    ...initial
  };
}

const PAGE_IDS = [
  'introScreen', 'cardScreen', 'doneScreen', 'startButton', 'nextButton', 'paceCardText',
  'resultsScreen', 'resultsEmpty', 'resultsBody', 'resultsTableBody', 'resultsMedian',
  'resultsFastest', 'resultsSlowest', 'resultsSlope', 'resultsRecommendation',
  'resultsRecommendationMath', 'resultsRawJson', 'downloadResults',
  'latestRunGroup', 'latestRunSummary', 'latestRunSubtitle',
  'saveProfileForm', 'saveProfileName', 'saveProfileHint', 'saveProfileStatus',
  'savedProfilesList', 'savedProfilesEmpty',
  'deleteProfileDialog', 'deleteProfileTitle', 'deleteProfileMessage',
  'deleteProfileCancel', 'deleteProfileConfirm',
  'resultsDetails', 'resultsDetailsSummary'
];

// Each test imports the module fresh, because it runs its entry branch on import and the branch it
// takes depends on the URL. The query string is the cache-buster.
let importCounter = 0;

async function loadPage({ search = '', storedResults = null, inUseProfile = '', fetchImpl, nowSteps = [], fontSize } = {}) {
  const elements = Object.fromEntries(PAGE_IDS.map((id) => [id, createNode()]));
  const storage = new Map();
  if (storedResults) storage.set('readingPaceResults', JSON.stringify(storedResults));
  if (inUseProfile) storage.set('readingPaceProfileName', inUseProfile);
  if (fontSize !== undefined) storage.set('fontSize', String(fontSize));

  const saved = {
    document: global.document,
    window: global.window,
    localStorage: global.localStorage,
    fetch: global.fetch,
    performance: global.performance
  };

  const fetchCalls = [];
  let nowIndex = 0;

  global.document = {
    body: createNode(),
    documentElement: createNode(),
    getElementById: (id) => elements[id] ?? null,
    createElement: () => createNode()
  };
  global.window = { location: { search } };
  global.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, value)
  };
  global.fetch = async (url, options) => {
    fetchCalls.push({ url, options });
    return fetchImpl ? fetchImpl(url, options) : { ok: true, json: async () => ({ ok: true }) };
  };
  global.performance = {
    now: () => {
      const value = nowSteps[nowIndex] ?? nowIndex * 10000;
      nowIndex += 1;
      return value;
    }
  };

  importCounter += 1;
  await import(`../../public/reading-pace.js?case=${importCounter}`);
  // The results entry point is async, so let its awaits settle before anything is asserted.
  await new Promise((resolve) => setTimeout(resolve, 0));

  return {
    elements,
    fetchCalls,
    storage,
    restore() {
      global.document = saved.document;
      global.window = saved.window;
      global.localStorage = saved.localStorage;
      global.fetch = saved.fetch;
      global.performance = saved.performance;
    }
  };
}

const STORED = {
  recordedAt: '2026-08-02T10:00:00.000Z',
  fontSizePx: 84,
  cards: [
    { text: 'The meeting starts at ten.', words: 5, chars: 26, ms: 9000 },
    { text: 'Hymn 136 will be sung.', words: 5, chars: 22, ms: 11000 },
    { text: 'Brother Reed will speak next.', words: 5, chars: 29, ms: 10000 }
  ]
};

test('#46: saving a named profile sends the request and never lets the form navigate', async () => {
  const page = await loadPage({ search: '?results', storedResults: STORED });
  try {
    page.elements.saveProfileName.value = '  Steve  ';
    let defaultPrevented = false;

    assert.equal(typeof page.elements.saveProfileForm.handlers.submit, 'function',
      'the results screen must attach the save handler, since it is the only screen that renders here');

    // The first of the three browser failures: the intro sat above the results with a live START,
    // so opening ?results in front of the reader showed him the instructions again and a stray
    // press would have restarted the run over what had just been measured.
    assert.equal(page.elements.introScreen.hidden, true, 'no live START above the results');
    assert.equal(page.elements.cardScreen.hidden, true);
    assert.equal(page.elements.doneScreen.hidden, true);

    await page.elements.saveProfileForm.handlers.submit({
      preventDefault() { defaultPrevented = true; }
    });

    // The second assertion is the one that matters: a native GET is what turned a dead button into
    // a destructive one, dropping ?results and arming a re-run over the results being saved.
    assert.equal(defaultPrevented, true, 'the native submit must be prevented, always');

    const posts = page.fetchCalls.filter((call) => call.options?.method === 'POST');
    assert.equal(posts.length, 1, 'pressing Save must actually send something');
    assert.equal(posts[0].url, '/api/reading-pace');
    assert.deepEqual(JSON.parse(posts[0].options.body), { name: 'Steve', payload: STORED });
    assert.match(page.elements.saveProfileStatus.textContent, /Saved as "Steve"/);
  } finally {
    page.restore();
  }
});

test('#46: an unnamed save asks for a name instead of sending anything', async () => {
  const page = await loadPage({ search: '?results', storedResults: STORED });
  try {
    page.elements.saveProfileName.value = '   ';
    let defaultPrevented = false;

    await page.elements.saveProfileForm.handlers.submit({
      preventDefault() { defaultPrevented = true; }
    });

    assert.equal(defaultPrevented, true, 'prevented even when there is nothing to save');
    assert.equal(page.fetchCalls.filter((call) => call.options?.method === 'POST').length, 0);
    assert.equal(page.elements.saveProfileStatus.textContent, 'Give it a name first.');
  } finally {
    page.restore();
  }
});

test('#46: one press advances exactly one card', async () => {
  // Two presses, each comfortably past the double-press floor, so the second card is the one on
  // screen afterwards and not the third.
  const page = await loadPage({ nowSteps: [0, 5000, 5000, 12000, 12000] });
  try {
    page.elements.startButton.handlers.click();
    assert.equal(page.elements.introScreen.hidden, true);
    assert.equal(page.elements.cardScreen.hidden, false);
    assert.equal(page.elements.paceCardText.textContent, PRACTICE_CARDS[0]);

    page.elements.nextButton.handlers.click();
    assert.equal(page.elements.paceCardText.textContent, PRACTICE_CARDS[1],
      'one press moves on by one card, not two');
  } finally {
    page.restore();
  }
});

test('#46: a press faster than a person can read is ignored rather than counted', async () => {
  // 300ms is a bounce or a double-press. Ignoring it costs him nothing and keeps the sample honest.
  const page = await loadPage({ nowSteps: [0, 0, 300] });
  try {
    page.elements.startButton.handlers.click();
    page.elements.nextButton.handlers.click();

    assert.equal(page.elements.paceCardText.textContent, PRACTICE_CARDS[0], 'still on the first card');
  } finally {
    page.restore();
  }
});

test('#46: pressing through the whole sequence reaches the done screen and records only the real cards', async () => {
  const total = PRACTICE_CARDS.length + READING_PACE_CARDS.length;
  // Every press lands 6 seconds after the card appeared: past the floor, and slow enough to be a
  // plausible read.
  const nowSteps = [];
  for (let i = 0; i <= total; i += 1) nowSteps.push(i * 6000, i * 6000 + 6000);

  // Seeded so the recorded size is a value this test chose, not whatever the clamp falls back to.
  const page = await loadPage({ nowSteps, fontSize: 84 });
  try {
    page.elements.startButton.handlers.click();
    for (let i = 0; i < total; i += 1) page.elements.nextButton.handlers.click();

    assert.equal(page.elements.cardScreen.hidden, true);
    assert.equal(page.elements.doneScreen.hidden, false, 'the flow must reach the end on its own');

    const stored = JSON.parse(page.storage.get('readingPaceResults'));
    assert.equal(stored.cards.length, READING_PACE_CARDS.length,
      'the practice cards are discarded, the rest are kept');
    assert.equal(stored.fontSizePx, 84, 'the size the run was measured at is recorded with it');
  } finally {
    page.restore();
  }
});

function collectText(node) {
  let out = node.textContent || '';
  for (const child of node.children || []) {
    out += ' ' + collectText(child);
  }
  return out.trim();
}

function findButtons(node, className) {
  const found = [];
  if (node.className && node.className.split(/\s+/).includes(className)) found.push(node);
  for (const child of node.children || []) found.push(...findButtons(child, className));
  return found;
}

test('results view lists saved profiles with date, words a second, and In use capsule', async () => {
  const profiles = [
    { name: 'steven-dec', recordedAt: '2026-12-20T12:00:00.000Z' },
    { name: 'steven-aug', recordedAt: '2026-08-12T12:00:00.000Z' }
  ];
  const payloads = {
    'steven-dec': { recordedAt: '2026-12-20T12:00:00.000Z', cards: [{ words: 6, ms: 2000 }] }, // 180 wpm = 3.0 wps
    'steven-aug': { recordedAt: '2026-08-12T12:00:00.000Z', cards: [{ words: 4, ms: 2000 }] }  // 120 wpm = 2.0 wps
  };
  const page = await loadPage({
    search: '?results',
    inUseProfile: 'steven-dec',
    fetchImpl: async (url) => {
      if (url === '/api/reading-pace/list') {
        return { ok: true, json: async () => ({ profiles }) };
      }
      if (url.startsWith('/api/reading-pace/')) {
        const name = decodeURIComponent(url.slice('/api/reading-pace/'.length));
        return { ok: true, json: async () => payloads[name] };
      }
      return { ok: false, json: async () => ({}) };
    }
  });
  try {
    assert.equal(page.elements.latestRunGroup.hidden, true, 'no unsaved local run exists');
    assert.equal(page.elements.savedProfilesEmpty.hidden, true);
    assert.equal(page.elements.savedProfilesList.children.length, 2);

    const firstRowText = collectText(page.elements.savedProfilesList.children[0]);
    const secondRowText = collectText(page.elements.savedProfilesList.children[1]);
    assert.match(firstRowText, /steven-dec/);
    assert.match(firstRowText, /3\.0 words a second/);
    assert.match(firstRowText, /In use/);
    assert.match(secondRowText, /steven-aug/);
    assert.match(secondRowText, /2\.0 words a second/);
    assert.doesNotMatch(secondRowText, /In use/);
  } finally {
    page.restore();
  }
});

test('Delete opens dialog with in-use warning when active, sends DELETE, and refreshes list', async () => {
  let profiles = [
    { name: 'steven-dec', recordedAt: '2026-12-20T12:00:00.000Z' },
    { name: 'steven-aug', recordedAt: '2026-08-12T12:00:00.000Z' }
  ];
  const payloads = {
    'steven-dec': { recordedAt: '2026-12-20T12:00:00.000Z', cards: [{ words: 6, ms: 2000 }] },
    'steven-aug': { recordedAt: '2026-08-12T12:00:00.000Z', cards: [{ words: 4, ms: 2000 }] }
  };
  const page = await loadPage({
    search: '?results',
    inUseProfile: 'steven-dec',
    fetchImpl: async (url, options) => {
      if (url === '/api/reading-pace/list') {
        return { ok: true, json: async () => ({ profiles }) };
      }
      if (url.startsWith('/api/reading-pace/') && options?.method === 'DELETE') {
        const name = decodeURIComponent(url.slice('/api/reading-pace/'.length));
        profiles = profiles.filter((p) => p.name !== name);
        return { ok: true, status: 204 };
      }
      if (url.startsWith('/api/reading-pace/')) {
        const name = decodeURIComponent(url.slice('/api/reading-pace/'.length));
        return { ok: true, json: async () => payloads[name] };
      }
      return { ok: false, json: async () => ({}) };
    }
  });
  try {
    const deleteButtons = findButtons(page.elements.savedProfilesList, 'paceProfileDelete');
    assert.equal(deleteButtons.length, 2);

    // Click Delete on the in-use profile
    deleteButtons[0].handlers.click();
    assert.equal(page.elements.deleteProfileDialog.open, true);
    assert.equal(page.elements.deleteProfileTitle.textContent, 'Delete "steven-dec"?');
    assert.match(page.elements.deleteProfileMessage.textContent, /This profile is in use\. Cards go back to the default pace until you pick another\./);

    // Confirm Delete
    await page.elements.deleteProfileConfirm.handlers.click();
    const deleteCalls = page.fetchCalls.filter((c) => c.options?.method === 'DELETE');
    assert.equal(deleteCalls.length, 1);
    assert.equal(deleteCalls[0].url, '/api/reading-pace/steven-dec');
    assert.equal(page.elements.deleteProfileDialog.open, false);
    assert.equal(page.elements.savedProfilesList.children.length, 1);
    assert.match(collectText(page.elements.savedProfilesList.children[0]), /steven-aug/);
  } finally {
    page.restore();
  }
});

test('results view is scrollable while reader test screens keep overflow hidden', async () => {
  const resultsPage = await loadPage({ search: '?results' });
  try {
    assert.equal(global.document.body.classList.contains('is-results'), true);
    assert.equal(global.document.documentElement.classList.contains('is-results'), true);
  } finally {
    resultsPage.restore();
  }

  const readerPage = await loadPage({ search: '' });
  try {
    assert.equal(global.document.body.classList.contains('is-results'), false);
    assert.equal(global.document.documentElement.classList.contains('is-results'), false);
  } finally {
    readerPage.restore();
  }

  const css = await readFile(new URL('../../public/styles/reading-pace.css', import.meta.url), 'utf8');
  assert.match(css, /html\.is-results[\s\S]*overflow-y:\s*auto/);
  assert.match(css, /\.paceResultsScreen[\s\S]*max-width:\s*440px/);
  assert.match(css, /\.paceResultsTitle[\s\S]*font-size:\s*17px[\s\S]*font-weight:\s*600/);
});

test('saving a profile shows Saved as confirmation outside latestRunGroup and refreshes Saved profiles list', async () => {
  const profiles = [];
  const payloads = {};
  const page = await loadPage({
    search: '?results',
    storedResults: STORED,
    fetchImpl: async (url, options) => {
      if (url === '/api/reading-pace' && options?.method === 'POST') {
        const body = JSON.parse(options.body);
        profiles.push({ name: body.name, recordedAt: body.payload.recordedAt });
        payloads[body.name] = body.payload;
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url === '/api/reading-pace/list') {
        return { ok: true, json: async () => ({ profiles }) };
      }
      if (url.startsWith('/api/reading-pace/')) {
        const name = decodeURIComponent(url.slice('/api/reading-pace/'.length));
        return { ok: true, json: async () => payloads[name] };
      }
      return { ok: false, json: async () => ({}) };
    }
  });
  try {
    page.elements.saveProfileName.value = 'Steve';
    await page.elements.saveProfileForm.handlers.submit({ preventDefault() {} });

    assert.equal(page.elements.latestRunGroup.hidden, true, 'latest run hides once saved');
    assert.match(page.elements.saveProfileStatus.textContent, /Saved as "Steve"/);
    assert.equal(page.elements.savedProfilesList.children.length, 1);
    assert.match(collectText(page.elements.savedProfilesList.children[0]), /Steve/);

    const html = await readFile(new URL('../../public/reading-pace.html', import.meta.url), 'utf8');
    const latestGroupStart = html.indexOf('id="latestRunGroup"');
    const statusPos = html.indexOf('id="saveProfileStatus"');
    assert.ok(latestGroupStart !== -1 && statusPos > latestGroupStart);
    const between = html.slice(latestGroupStart, statusPos);
    assert.match(between, /<\/div>\s*<p\s+$/, 'latestRunGroup must close before saveProfileStatus');
  } finally {
    page.restore();
  }
});

test('invalid profile name is blocked client-side with a clear message and matching field hint', async () => {
  const page = await loadPage({ search: '?results', storedResults: STORED });
  try {
    page.elements.saveProfileName.value = 'Steve Dunn';
    let defaultPrevented = false;

    await page.elements.saveProfileForm.handlers.submit({
      preventDefault() { defaultPrevented = true; }
    });

    assert.equal(defaultPrevented, true);
    assert.equal(page.fetchCalls.filter((c) => c.options?.method === 'POST').length, 0, 'no POST sent for invalid name');
    assert.match(page.elements.saveProfileStatus.textContent, /letters, numbers/i);

    const html = await readFile(new URL('../../public/reading-pace.html', import.meta.url), 'utf8');
    assert.match(html, /id="saveProfileName"[^>]*pattern="\[A-Za-z0-9_-\]/);
    assert.match(html, /Letters, numbers, dashes and underscores/);
  } finally {
    page.restore();
  }
});

test('latest run from today is titled Today, N cards and older details live in closed details', async () => {
  const todayRun = {
    recordedAt: new Date().toISOString(),
    fontSizePx: 84,
    cards: STORED.cards
  };
  const page = await loadPage({ search: '?results', storedResults: todayRun });
  try {
    assert.equal(page.elements.latestRunSummary.textContent, 'Today, 3 cards');
    assert.equal(page.elements.resultsDetailsSummary.textContent, 'Test details for this device');

    const html = await readFile(new URL('../../public/reading-pace.html', import.meta.url), 'utf8');
    assert.match(html, /<details[^>]*id="resultsDetails"[^>]*>/);
    assert.doesNotMatch(html, /<details[^>]*id="resultsDetails"[^>]*open/);
  } finally {
    page.restore();
  }
});

test('failed DELETE keeps the dialog open and shows Could not delete. Try again.', async () => {
  const profiles = [
    { name: 'steven-dec', recordedAt: '2026-12-20T12:00:00.000Z' }
  ];
  const page = await loadPage({
    search: '?results',
    fetchImpl: async (url, options) => {
      if (url === '/api/reading-pace/list') {
        return { ok: true, json: async () => ({ profiles }) };
      }
      if (url.startsWith('/api/reading-pace/') && options?.method === 'DELETE') {
        return { ok: false, status: 500, json: async () => ({ error: 'disk error' }) };
      }
      if (url.startsWith('/api/reading-pace/')) {
        return { ok: true, json: async () => ({ recordedAt: '2026-12-20T12:00:00.000Z', cards: [{ words: 6, ms: 2000 }] }) };
      }
      return { ok: false, json: async () => ({}) };
    }
  });
  try {
    const deleteButtons = findButtons(page.elements.savedProfilesList, 'paceProfileDelete');
    assert.equal(deleteButtons.length, 1);

    deleteButtons[0].handlers.click();
    assert.equal(page.elements.deleteProfileDialog.open, true);

    await page.elements.deleteProfileConfirm.handlers.click();

    assert.equal(page.elements.deleteProfileDialog.open, true);
    assert.equal(page.elements.deleteProfileMessage.textContent, 'Could not delete. Try again.');
    assert.equal(page.elements.savedProfilesList.children.length, 1);
  } finally {
    page.restore();
  }
});

test('deleting a profile that is already gone closes the dialog and refreshes the list', async () => {
  let profiles = [{ name: 'steven-dec', recordedAt: '2026-12-20T12:00:00.000Z' }];
  const page = await loadPage({
    search: '?results',
    fetchImpl: async (url, options) => {
      if (url === '/api/reading-pace/list') {
        return { ok: true, json: async () => ({ profiles }) };
      }
      if (url.startsWith('/api/reading-pace/') && options?.method === 'DELETE') {
        profiles = [];
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }
      if (url.startsWith('/api/reading-pace/')) {
        return { ok: true, json: async () => ({ recordedAt: '2026-12-20T12:00:00.000Z', cards: [{ words: 6, ms: 2000 }] }) };
      }
      return { ok: false, json: async () => ({}) };
    }
  });
  try {
    findButtons(page.elements.savedProfilesList, 'paceProfileDelete')[0].handlers.click();
    await page.elements.deleteProfileConfirm.handlers.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(page.elements.deleteProfileDialog.open, false);
    assert.equal(findButtons(page.elements.savedProfilesList, 'paceProfileDelete').length, 0);
  } finally {
    page.restore();
  }
});

test('failed list fetch shows Could not load saved profiles. instead of No saved profiles yet.', async () => {
  const page = await loadPage({
    search: '?results',
    fetchImpl: async (url) => {
      if (url === '/api/reading-pace/list') {
        return { ok: false, status: 500, json: async () => ({ error: 'failed' }) };
      }
      return { ok: false, json: async () => ({}) };
    }
  });
  try {
    assert.equal(page.elements.savedProfilesEmpty.hidden, false);
    assert.equal(page.elements.savedProfilesEmpty.textContent, 'Could not load saved profiles.');
  } finally {
    page.restore();
  }
});
