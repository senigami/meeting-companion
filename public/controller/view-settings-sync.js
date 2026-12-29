import { applyViewerSettings, repinWallToBottom } from './view.js';

export function saveViewerSettings(ctx) {
  applyViewerSettings(ctx);
  repinWallToBottom(ctx);
  localStorage.setItem('fontSize', String(ctx.state.fontSize));
  localStorage.setItem('displayMargin', String(ctx.state.displayMargin));
  localStorage.setItem('fontFamily', ctx.state.fontFamily);
  localStorage.setItem('fontWeight', String(ctx.state.fontWeight));
  localStorage.setItem('letterSpacing', String(ctx.state.letterSpacing));
  ctx.onWallChange?.(ctx);
}
