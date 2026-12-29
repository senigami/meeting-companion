import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HTTPS_ONLY_MESSAGE,
  MAX_SIGN_VIDEO_LINKS,
  addVideoLink,
  createVideoElement,
  embedUrlFor,
  isDirectMediaUrl,
  normalizeVideoLink,
  parseHttpUrl,
  parseStoredLinks,
  recordingLabel,
  removeVideoLink,
  sanitizeFrame,
  sanitizeMedia,
  updateVideoLink
} from '../../../public/services/sign-video.js';

test('only http and https addresses are accepted', () => {
  assert.ok(parseHttpUrl('https://example.org/asl'));
  assert.ok(parseHttpUrl('  http://example.org/asl  '));
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://example.org/a', 'example.org', '', null, undefined]) {
    assert.equal(parseHttpUrl(bad), null, `accepted ${bad}`);
  }
});

test('a link needs a label and a usable address, and the label is tidied', () => {
  assert.deepEqual(normalizeVideoLink({ label: '  Conference   talk ', url: 'https://example.org/v' }), {
    label: 'Conference talk',
    url: 'https://example.org/v'
  });
  assert.equal(normalizeVideoLink({ label: '', url: 'https://example.org/v' }), null);
  assert.equal(normalizeVideoLink({ label: 'x', url: 'javascript:1' }), null);
  assert.equal(normalizeVideoLink(null), null);
  assert.deepEqual(
    parseStoredLinks(JSON.stringify([{ label: 'Old', url: 'https://example.org/old', openInTv: true }])),
    [{ label: 'Old', url: 'https://example.org/old' }],
    'a flag from an older version loads and is dropped'
  );
  assert.equal(normalizeVideoLink({ label: 'a'.repeat(200), url: 'https://example.org' }).label.length, 60);
});

test('adding refuses bad, duplicate and too many links, with a plain reason', () => {
  const first = addVideoLink([], { label: 'One', url: 'https://example.org/one' });
  assert.equal(first.ok, true);
  assert.equal(first.links.length, 1);

  const bad = addVideoLink(first.links, { label: 'Two', url: 'javascript:1' });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /http/);
  assert.equal(bad.links, first.links);

  const duplicate = addVideoLink(first.links, { label: 'Again', url: 'https://example.org/one' });
  assert.equal(duplicate.ok, false);

  let full = [];
  for (let i = 0; i < MAX_SIGN_VIDEO_LINKS; i += 1) full = addVideoLink(full, { label: `L${i}`, url: `https://example.org/${i}` }).links;
  assert.equal(addVideoLink(full, { label: 'Extra', url: 'https://example.org/extra' }).ok, false);
});

test('removing takes out one link by position', () => {
  const links = [{ label: 'A', url: 'https://a.example' }, { label: 'B', url: 'https://b.example' }];
  assert.deepEqual(removeVideoLink(links, 0), [links[1]]);
  assert.deepEqual(removeVideoLink(links, 5), links);
});

test('stored links survive a round trip and a damaged value gives an empty list', () => {
  const links = [{ label: 'A', url: 'https://a.example/x' }];
  assert.deepEqual(parseStoredLinks(JSON.stringify(links)), [{ label: 'A', url: 'https://a.example/x' }]);
  assert.deepEqual(parseStoredLinks('not json'), []);
  assert.deepEqual(parseStoredLinks(null), []);
  assert.deepEqual(parseStoredLinks('{"a":1}'), []);
  assert.deepEqual(parseStoredLinks(JSON.stringify([{ label: 'Bad', url: 'javascript:1' }, links[0]])), links);
});

test('only mp4, webm and m3u8 files count as direct media, whatever the query string says', () => {
  assert.equal(isDirectMediaUrl('https://example.org/a.mp4'), true);
  assert.equal(isDirectMediaUrl('https://example.org/a.WEBM?token=1'), true);
  assert.equal(isDirectMediaUrl('https://example.org/live/a.m3u8'), true);
  assert.equal(isDirectMediaUrl('https://example.org/watch?v=a.mp4'), false);
  assert.equal(isDirectMediaUrl('https://example.org/page'), false);
  assert.equal(isDirectMediaUrl('javascript:a.mp4'), false);
});

test('the snapshot media whitelist rebuilds a plain object and drops everything else', () => {
  assert.deepEqual(
    sanitizeMedia({ url: 'https://example.org/a.mp4', label: 'Talk', extra: 'x', onload: 'bad()' }),
    { type: 'video', url: 'https://example.org/a.mp4', label: 'Talk' }
  );
  assert.equal(sanitizeMedia({ url: 'https://example.org/page', label: 'Talk' }), null);
  assert.equal(sanitizeMedia({ url: 'javascript:a.mp4' }), null);
  assert.equal(sanitizeMedia(null), null);
  assert.equal(sanitizeMedia('https://example.org/a.mp4'), null);
});

test('the recording keeps a short label and nothing else', () => {
  assert.equal(recordingLabel('  Sign   talk  '), 'Sign talk');
  assert.equal(recordingLabel(undefined), '');
  assert.equal(recordingLabel('x'.repeat(100)).length, 60);
});

test('the TV player is a video with controls and autoplay, built from the whitelisted media only', () => {
  const doc = { createElement: (tag) => ({ tag, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } }) };
  const video = createVideoElement(doc, { url: 'https://example.org/a.mp4', label: 'Talk', onerror: 'bad()' });
  assert.equal(video.tag, 'video');
  assert.equal(video.controls, true);
  assert.equal(video.autoplay, true);
  assert.equal(video.src, 'https://example.org/a.mp4');
  assert.equal(video.attributes['aria-label'], 'Talk');
  assert.equal('onerror' in video, false);
  assert.equal(createVideoElement(doc, { url: 'javascript:alert(1)' }), null);
  assert.equal(createVideoElement(doc, { url: 'https://example.org/page' }), null);
  assert.equal(createVideoElement(doc, null), null);
});

test('a link that carries a password or runs to an absurd length is refused', () => {
  assert.equal(parseHttpUrl('https://user:secret@example.org/a.mp4'), null);
  assert.equal(parseHttpUrl('https://user@example.org/a.mp4'), null);
  assert.equal(parseHttpUrl(`https://example.org/${'a'.repeat(2100)}`), null);
  assert.ok(parseHttpUrl(`https://example.org/${'a'.repeat(1000)}`));
  assert.equal(normalizeVideoLink({ label: 'x', url: 'https://u:p@example.org/' }), null);
  assert.equal(sanitizeMedia({ url: 'https://u:p@example.org/a.mp4', label: 'x' }), null);
});

test('the TV player reports play and error through the callbacks it is given', () => {
  const listeners = {};
  const doc = { createElement: () => ({ attributes: {}, setAttribute() {}, addEventListener(type, fn) { listeners[type] = fn; } }) };
  const events = [];
  createVideoElement(doc, { url: 'https://example.org/a.mp4', label: 'x' }, { onPlaying: () => events.push('playing'), onError: () => events.push('error') });
  listeners.playing();
  listeners.error();
  assert.deepEqual(events, ['playing', 'error']);
  // With no callbacks it still builds, and listens to nothing.
  const bare = {};
  createVideoElement({ createElement: () => ({ attributes: {}, setAttribute() {}, addEventListener(type) { bare[type] = true; } }) }, { url: 'https://example.org/a.mp4' });
  assert.deepEqual(bare, {});
});

test('a website must be https: save refuses http with a plain message, and the frame never takes one', () => {
  assert.equal(HTTPS_ONLY_MESSAGE, 'Use an https:// address. The TV can only show secure sites.');
  const added = addVideoLink([], { label: 'Church', url: 'http://example.org/live' });
  assert.equal(added.ok, false);
  assert.equal(added.reason, HTTPS_ONLY_MESSAGE);

  const saved = [{ label: 'Church', url: 'https://example.org/live' }];
  const edited = updateVideoLink(saved, 0, { url: 'http://example.org/live' });
  assert.equal(edited.ok, false);
  assert.equal(edited.reason, HTTPS_ONLY_MESSAGE);
  assert.equal(edited.links, saved);

  assert.equal(sanitizeFrame({ url: 'http://example.org/live', label: 'x' }), null);
  assert.deepEqual(sanitizeFrame({ url: 'https://example.org/live', label: 'x' }), { url: 'https://example.org/live', label: 'x' });
});

test('a stored http link still loads into the list', () => {
  assert.deepEqual(
    parseStoredLinks(JSON.stringify([{ label: 'Old', url: 'http://example.org/old' }])),
    [{ label: 'Old', url: 'http://example.org/old' }]
  );
});

test('pages that refuse framing map to their embed address, and other links pass through', () => {
  assert.equal(embedUrlFor('https://www.youtube.com/watch?v=abcdEFG1234'), 'https://www.youtube.com/embed/abcdEFG1234');
  assert.equal(embedUrlFor('https://youtu.be/abcdEFG1234'), 'https://www.youtube.com/embed/abcdEFG1234');
  assert.equal(embedUrlFor('https://www.youtube.com/live/abcdEFG1234'), 'https://www.youtube.com/embed/abcdEFG1234');
  assert.equal(embedUrlFor('https://youtube.com/shorts/abcdEFG1234'), 'https://www.youtube.com/embed/abcdEFG1234');
  assert.equal(embedUrlFor('https://vimeo.com/123456789'), 'https://player.vimeo.com/video/123456789');
  assert.equal(embedUrlFor('https://example.org/live/abcdEFG1234'), 'https://example.org/live/abcdEFG1234');
  assert.equal(embedUrlFor('https://vimeo.com/channels/staff'), 'https://vimeo.com/channels/staff');
});

test('a direct video element starts muted with controls and counts as alive on loadeddata or playing', () => {
  const listeners = new Map();
  const fakeDoc = {
    createElement(tag) {
      assert.equal(tag, 'video');
      return {
        attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        addEventListener(event, fn) { listeners.set(event, fn); }
      };
    }
  };
  let playingCalls = 0;
  let errorCalls = 0;
  const video = createVideoElement(fakeDoc, { url: 'https://example.org/sign.mp4', label: 'ASL feed' }, {
    onPlaying: () => { playingCalls += 1; },
    onError: () => { errorCalls += 1; }
  });

  assert.equal(video.controls, true);
  assert.equal(video.autoplay, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.muted, true);
  assert.equal(video.defaultMuted, true);
  assert.equal(video.attributes['aria-label'], 'ASL feed');
  assert.ok(listeners.has('loadeddata'));
  assert.ok(listeners.has('playing'));
  assert.ok(listeners.has('error'));

  listeners.get('loadeddata')();
  assert.equal(playingCalls, 1);
  listeners.get('playing')();
  assert.equal(playingCalls, 2);
  listeners.get('error')();
  assert.equal(errorCalls, 1);
});
