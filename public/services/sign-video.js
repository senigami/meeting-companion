// Sign video links the operator saves in Settings and puts on the TV window during a meeting.
// Pure helpers only: the controller owns the TV window and the board owns the buttons.

export const TV_WINDOW_NAME = 'meeting-companion-tv';
export const MAX_SIGN_VIDEO_LINKS = 20;
const URL_MAX_CHARS = 2048;
const LABEL_MAX_CHARS = 60;
const DIRECT_MEDIA = /\.(mp4|webm|m3u8)$/i;

// http and https only: a javascript: or data: link must never reach a window the congregation sees.
export function parseHttpUrl(value) {
  try {
    const text = String(value || '').trim();
    if (text.length > URL_MAX_CHARS) return null;
    const url = new URL(text);
    // A saved link is shown in lists and kept in storage, so one that carries a password is refused.
    if (url.username || url.password) return null;
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function normalizeVideoLink(link) {
  const url = parseHttpUrl(link?.url);
  const label = String(link?.label || '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX_CHARS);
  if (!url || !label) return null;
  return { label, url: url.href };
}

// Reads whatever came back from storage; anything unusable is dropped, never thrown.
export function parseStoredLinks(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map(normalizeVideoLink).filter(Boolean).slice(0, MAX_SIGN_VIDEO_LINKS);
}

export function addVideoLink(links, link) {
  const clean = normalizeVideoLink(link);
  const list = Array.isArray(links) ? links : [];
  if (!clean) return { links: list, ok: false, reason: 'Enter a name and a web address that starts with http or https.' };
  if (list.length >= MAX_SIGN_VIDEO_LINKS) return { links: list, ok: false, reason: `You can keep up to ${MAX_SIGN_VIDEO_LINKS} links.` };
  if (list.some((existing) => existing.url === clean.url)) return { links: list, ok: false, reason: 'That link is already saved.' };
  return { links: [...list, clean], ok: true };
}

export function removeVideoLink(links, index) {
  const list = Array.isArray(links) ? links : [];
  return list.filter((_link, position) => position !== index);
}

// A direct file plays inside the TV page. Anything else is a web page, and the TV window goes to it.
export function isDirectMediaUrl(value) {
  const url = parseHttpUrl(value);
  return Boolean(url) && DIRECT_MEDIA.test(url.pathname);
}

// What the wall snapshot may carry. Rebuilt from parts, never passed through, so nothing but a plain
// http(s) media address and a short label can reach the TV page.
export function sanitizeMedia(media) {
  if (!media || typeof media !== 'object') return null;
  const url = parseHttpUrl(media.url);
  if (!url || !isDirectMediaUrl(url.href)) return null;
  return { type: 'video', url: url.href, label: String(media.label || '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX_CHARS) };
}

// The recording keeps the label only. A link can carry a query string with a token or a person's id.
export function recordingLabel(label) {
  return String(label || '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX_CHARS);
}

// The full-window player for a direct video file. Built here, with the document passed in, so the
// TV page has nothing to get wrong and the whole thing can be tested without a browser.
export function createVideoElement(documentImpl, rawMedia, { onPlaying, onError } = {}) {
  const media = sanitizeMedia(rawMedia);
  if (!media) return null;
  const video = documentImpl.createElement('video');
  video.id = 'outputVideo';
  video.className = 'outputVideo';
  video.controls = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('aria-label', media.label || 'Sign video');
  video.src = media.url;
  if (onPlaying) video.addEventListener?.('playing', onPlaying);
  if (onError) video.addEventListener?.('error', onError);
  return video;
}
