import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function readHtml() {
  return readFile(new URL('../../public/index.html', import.meta.url), 'utf8');
}

function normalizeSpace(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function extractDetailsBlocks(html) {
  return Array.from(html.matchAll(/<details\b[\s\S]*?<\/details>/gi), (match) => match[0]);
}

function extractRegionBlocks(html) {
  return Array.from(
    html.matchAll(
      /<(section|div|aside|fieldset)\b[^>]*role=(?:"region"|'region'|"dialog"|'dialog')[^>]*[\s\S]*?<\/\1>/gi
    ),
    (match) => match[0]
  );
}

function accessibleName(block) {
  const summaryMatch = block.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
  if (summaryMatch) {
    return normalizeSpace(summaryMatch[1].replace(/<[^>]+>/g, ''));
  }

  const ariaLabelMatch = block.match(/aria-label=(?:"([^"]+)"|'([^']+)')/i);
  if (ariaLabelMatch) {
    return normalizeSpace(ariaLabelMatch[1] || ariaLabelMatch[2] || '');
  }

  const headingMatch = block.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
  if (headingMatch) {
    return normalizeSpace(headingMatch[1].replace(/<[^>]+>/g, ''));
  }

  return '';
}

function findNamedContainer(html, namePattern) {
  const candidates = [...extractDetailsBlocks(html), ...extractRegionBlocks(html)];
  return candidates.find((block) => namePattern.test(accessibleName(block)));
}

function assertContains(block, selector, description) {
  assert.ok(selector.test(block), `${description} was not found inside the expected container`);
}

function assertNotContains(block, selector, description) {
  assert.ok(!selector.test(block), `${description} should stay outside the expected container`);
}

function countMatches(text, pattern) {
  return (text.match(pattern) || []).length;
}

test('helper panel keeps quick actions compact and settings centered', async () => {
  const html = await readHtml();

  assert.match(html, /class=(?:"[^"]*\bmeetingShell\b[^"]*"|'[^']*\bmeetingShell\b[^']*')/);
  assert.match(html, /id=(?:"root"|'root')/);
  assert.match(html, /<main\b[^>]*id=(?:"display"|'display')/);
  assert.match(html, /<aside\b[^>]*id=(?:"panel"|'panel')/);
  assertContains(html, /id=(?:"transcriptViewport"|'transcriptViewport')/, '#transcriptViewport');
  assertContains(html, /id=(?:"transcriptStack"|'transcriptStack')/, '#transcriptStack');
  assertContains(html, /class=(?:"[^"]*\boperatorRail\b[^"]*"|'[^']*\boperatorRail\b[^']*')/, '.operatorRail');
  assertContains(html, /class=(?:"[^"]*\brailTop\b[^"]*"|'[^']*\brailTop\b[^']*')/, '.railTop');
  assertContains(html, /class=(?:"[^"]*\brailBody\b[^"]*"|'[^']*\brailBody\b[^']*')/, '.railBody');
  assertContains(html, /id=(?:"railResizeHandle"|'railResizeHandle')/, '#railResizeHandle');
  assertContains(html, /class=(?:"[^"]*\bmanualBar\b[^"]*"|'[^']*\bmanualBar\b[^']*')/, '.manualBar');
  assertContains(html, /class=(?:"[^"]*\bmanualBarInner\b[^"]*"|'[^']*\bmanualBarInner\b[^']*')/, '.manualBarInner');
  assertContains(html, /id=(?:"railTranscript"|'railTranscript')/, '#railTranscript');
  assertContains(html, /class=(?:"[^"]*\bsettingsOverlay\b[^"]*"|'[^']*\bsettingsOverlay\b[^']*')/, '.settingsOverlay');
  assertContains(html, /class=(?:"[^"]*\bsettingsModal\b[^"]*"|'[^']*\bsettingsModal\b[^']*')/, '.settingsModal');
  assertContains(html, /class=(?:"[^"]*\bsettingsBody\b[^"]*"|'[^']*\bsettingsBody\b[^']*')/, '.settingsBody');
  assertContains(html, /class=(?:"[^"]*\bsettingsCard\b[^"]*"|'[^']*\bsettingsCard\b[^']*')/, '.settingsCard');
  assertContains(html, /class=(?:"[^"]*\bsettingsViewCard\b[^"]*"|'[^']*\bsettingsViewCard\b[^']*')/, '.settingsViewCard');
  assertContains(html, /id=(?:"viewButton"|'viewButton')/, '#viewButton');
  assertContains(html, /class=(?:"[^"]*\bviewDrawer\b[^"]*"|'[^']*\bviewDrawer\b[^']*')/, '.viewDrawer');
  assertContains(html, /class=(?:"[^"]*\bserviceRegistrationCard\b[^"]*"|'[^']*\bserviceRegistrationCard\b[^']*')/, '.serviceRegistrationCard');
  assertContains(html, /class=(?:"[^"]*\bsettingsNav\b[^"]*"|'[^']*\bsettingsNav\b[^']*')/, '.settingsNav');
  assertContains(html, /class=(?:"[^"]*\bsettingsDetail\b[^"]*"|'[^']*\bsettingsDetail\b[^']*')/, '.settingsDetail');
  assertContains(html, /class=(?:"[^"]*\bsettingsBackdrop\b[^"]*"|'[^']*\bsettingsBackdrop\b[^']*')/, '.settingsBackdrop');
  assertContains(html, /id=(?:"settingsButton"|'settingsButton')/, '#settingsButton');
  assertContains(html, /id=(?:"settingsAlertBadge"|'settingsAlertBadge')/, '#settingsAlertBadge');
  assertContains(html, /class=(?:"[^"]*\bquickControlsGrid\b[^"]*"|'[^']*\bquickControlsGrid\b[^']*')/, '.quickControlsGrid');
  assertContains(html, /class=(?:"[^"]*\bmodeGrid\b[^"]*"|'[^']*\bmodeGrid\b[^']*')/, '.modeGrid');
  assertContains(html, /class=(?:"[^"]*\bmode-icon\b[^"]*"|'[^']*\bmode-icon\b[^']*')/, '.mode-icon');
  assertContains(html, /class=(?:"[^"]*\brailButton\b[^"]*"|'[^']*\brailButton\b[^']*')/, '.railButton');
  assertContains(html, /class=(?:"[^"]*\biconButton\b[^"]*"|'[^']*\biconButton\b[^']*')/, '.iconButton');

  const railMatch = html.match(/<aside\b[^>]*id=(?:"panel"|'panel')[^>]*[\s\S]*?<\/aside>/i);
  assert.ok(railMatch, 'Operator rail is missing');
  const rail = railMatch[0];
  assertContains(rail, /class=(?:"[^"]*\brailActions\b[^"]*"|'[^']*\brailActions\b[^']*')/, '.railActions');
  assertContains(rail, /id=(?:"railResizeHandle"|'railResizeHandle')/, '#railResizeHandle');
  assertContains(rail, /id=(?:"railTranscript"|'railTranscript')/, '#railTranscript');
  assertContains(rail, /class=(?:"[^"]*\brailTranscriptSection\b[^"]*"|'[^']*\brailTranscriptSection\b[^']*')/, '.railTranscriptSection');
  assertContains(rail, /<button\b[^>]*id=(?:"sendNow"|'sendNow')[^>]*aria-label=(?:"[^"]+"|'[^']+')[^>]*>/, '#sendNow with an accessible name');
  assert.ok(
    rail.indexOf('id="sendNow"') < rail.indexOf('id="railTranscript"'),
    'the Send now button sits in the header above the transcript display, not under it'
  );
  assertContains(rail, /<button\b[^>]*id="sendNow"[^>]*>\s*<svg[^>]*aria-hidden="true"/, 'an icon-only #sendNow');
  assertNotContains(rail, /<h1\b/i, 'large Controls heading');
  assertNotContains(rail, /id=(?:"apiWarning"|'apiWarning')/, '#apiWarning');

  const settingsMatch = html.match(/<dialog\b[^>]*id=(?:"settingsPanel"|'settingsPanel')[^>]*[\s\S]*?<\/dialog>/i);
  assert.ok(settingsMatch, 'Settings dialog is missing');
  const settings = settingsMatch[0];

  assertContains(settings, /role=(?:"dialog"|'dialog')/, 'dialog role');
  assertContains(settings, /aria-modal=(?:"true"|'true')/, 'modal flag');
  assertContains(settings, /class=(?:"[^"]*\bsettingsHeader\b[^"]*"|'[^']*\bsettingsHeader\b[^']*')/, '.settingsHeader');
  assertContains(settings, /class=(?:"[^"]*\bsettingsBody\b[^"]*"|'[^']*\bsettingsBody\b[^']*')/, '.settingsBody');
  assertContains(settings, /class=(?:"[^"]*\bsettingsNav\b[^"]*"|'[^']*\bsettingsNav\b[^']*')/, '.settingsNav');
  assertContains(settings, /class=(?:"[^"]*\bsettingsDetail\b[^"]*"|'[^']*\bsettingsDetail\b[^']*')/, '.settingsDetail');
  assert.equal(countMatches(settings, /data-settings-nav=/g), 8, 'eight settings nav items (Reading pace joined the seven)');
  assert.equal(countMatches(settings, /data-settings-section=/g), 8, 'eight settings detail sections');
  assertContains(settings, /id=(?:"summaryInterval"|'summaryInterval')/, '#summaryInterval');
  assertContains(settings, /id=(?:"status"|'status')/, '#status');
  assertContains(settings, /id=(?:"liveTranscript"|'liveTranscript')/, '#liveTranscript');
  assertContains(settings, /id=(?:"pasteTranscript"|'pasteTranscript')/, '#pasteTranscript');
  assertContains(settings, /id=(?:"summarizeOnce"|'summarizeOnce')/, '#summarizeOnce');
  assertContains(settings, /summary/i, 'settings dialog labels');
  assertContains(settings, /class=(?:"[^"]*\bsettingsViewCard\b[^"]*"|'[^']*\bsettingsViewCard\b[^']*')/, '.settingsViewCard');
  assertContains(settings, /class=(?:"[^"]*\bserviceRegistrationCard\b[^"]*"|'[^']*\bserviceRegistrationCard\b[^']*')/, '.serviceRegistrationCard');
  assertContains(settings, /data-register-provider=(?:"openai"|'openai')/, 'register openai button');
  assertContains(settings, /data-register-provider=(?:"claude"|'claude')/, 'register claude button');
  assertContains(settings, /id=(?:"serviceRegistrationKeyInput"|'serviceRegistrationKeyInput')/, '#serviceRegistrationKeyInput');
  assertContains(settings, /id=(?:"serviceRegistrationSave"|'serviceRegistrationSave')/, '#serviceRegistrationSave');
  assertContains(settings, /id=(?:"serviceRegistrationTest"|'serviceRegistrationTest')/, '#serviceRegistrationTest');
  assertContains(settings, /id=(?:"serviceRegistrationDelete"|'serviceRegistrationDelete')/, '#serviceRegistrationDelete');

  const alertsMatch = settings.match(/<section\b[^>]*id=(?:"alertsSection"|'alertsSection')[^>]*[\s\S]*?<\/section>/i);
  assert.ok(alertsMatch, 'Alerts card is missing');
  const alerts = alertsMatch[0];
  assertContains(alerts, /id=(?:"apiWarning"|'apiWarning')/, '#apiWarning');

  const programMatch = settings.match(/<section\b[^>]*class=(?:"[^"]*\bprogramCard\b[^"]*"|'[^']*\bprogramCard\b[^']*')[^>]*[\s\S]*?<\/section>/i);
  assert.ok(programMatch, 'Program card is missing');
  const program = programMatch[0];
  assertContains(program, /data-settings-section=(?:"program"|'program')/, 'program section marker');
  assertContains(program, /id=(?:"programList"|'programList')/, '#programList');
  assertContains(program, /id=(?:"programAddRow"|'programAddRow')/, '#programAddRow');

  const providerSections = countMatches(settings, /class=(?:"[^"]*\bproviderCard\b[^"]*"|'[^']*\bproviderCard\b[^']*')/g);
  assert.ok(providerSections >= 2, 'source sections should stay visible');
  const viewPanelMatch = html.match(/<aside\b[^>]*id=(?:"viewPanel"|'viewPanel')[^>]*[\s\S]*?<\/aside>/i);
  assert.ok(viewPanelMatch, 'Display drawer is missing');
  const viewPanel = viewPanelMatch[0];
  assertContains(viewPanel, /class=(?:"[^"]*\bviewDrawerBody\b[^"]*"|'[^']*\bviewDrawerBody\b[^']*')/, '.viewDrawerBody');
  assertContains(viewPanel, /class=(?:"[^"]*\brange-field\b[^"]*"|'[^']*\brange-field\b[^']*')/, '.range-field');
  assertContains(viewPanel, /id=(?:"fontSize"|'fontSize')/, '#fontSize');
  assertContains(viewPanel, /id=(?:"displayMargin"|'displayMargin')/, '#displayMargin');
  assertNotContains(viewPanel, /id=(?:"sampleTextVisible"|'sampleTextVisible')/, '#sampleTextVisible');

  assertNotContains(settings, /id=(?:"transcriptionOpenAiPanel"|'transcriptionOpenAiPanel')/, '#transcriptionOpenAiPanel');
  assertNotContains(settings, /id=(?:"summaryOpenAiPanel"|'summaryOpenAiPanel')/, '#summaryOpenAiPanel');
  assertNotContains(settings, /id=(?:"summaryClaudePanel"|'summaryClaudePanel')/, '#summaryClaudePanel');

  assertContains(settings, /data-kind=(?:"transcription"|'transcription')/, 'transcription source control');
  assertContains(settings, /data-kind=(?:"summarization"|'summarization')/, 'summary source control');

  const primarySelectors = [
    [/id=(?:"manualInput"|'manualInput')/, '#manualInput'],
    [/id=(?:"addManual"|'addManual')/, '#addManual'],
    [/id=(?:"startListening"|'startListening')/, '#startListening'],
    [/id=(?:"stopListening"|'stopListening')/, '#stopListening'],
    [/id=(?:"pauseAi"|'pauseAi')/, '#pauseAi'],
    [/id=(?:"undo"|'undo')/, '#undo'],
    [/id=(?:"clear"|'clear')/, '#clear'],
    [/id=(?:"fullscreen"|'fullscreen')/, '#fullscreen'],
    [/id=(?:"viewButton"|'viewButton')/, '#viewButton'],
    [/id=(?:"settingsButton"|'settingsButton')/, '#settingsButton'],
    [/id=(?:"settingsAlertBadge"|'settingsAlertBadge')/, '#settingsAlertBadge'],
    [/class=(?:"mode"|'mode')/, '.mode buttons'],
    [/class=(?:"[^"]*\bmode-icon\b[^"]*"|'[^']*\bmode-icon\b[^']*')/, '.mode-icon']
  ];

  for (const [selector, description] of primarySelectors) {
    assertNotContains(settings, selector, description);
    assertNotContains(alerts, selector, description);
  }

  assertContains(rail, /id=(?:"railTranscript"|'railTranscript')/, '#railTranscript');
});

test('the display countdown bar is its own element inside the display, after the transcript viewport', async () => {
  const html = await readHtml();
  const display = html.match(/<main\b[^>]*id="display"[\s\S]*?<\/main>/)[0];
  assertContains(display, /id="displayCountdown"[^>]*aria-hidden="true"/, '#displayCountdown (decorative)');
  assertContains(display, /id="displayCountdownFill"/, '#displayCountdownFill');
  assert.ok(
    display.indexOf('id="transcriptViewport"') < display.indexOf('id="displayCountdown"'),
    'the bar sits after the viewport so it never overlays a card'
  );
  assertContains(html, /<input[^>]*type="checkbox"[^>]*id="showDisplayCountdown"[^>]*checked/, 'the countdown checkbox, default on');
  assertContains(html, /Show next-card countdown on the display/, 'the checkbox label');
});
