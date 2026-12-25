import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('in view mode the speaker Use button stays focusable and shows when focused', async () => {
  const css = await readFile(new URL('../../../public/styles/board.css', import.meta.url), 'utf8');
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.[\]()*+?^$|"=:-]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] || '';
  const viewUse = rule('#root.is-board #boardSpeakers:not([data-editing="true"]) .programRow button.programRowUse');
  assert.match(viewUse, /display:\s*block/, 'not display:none, so it stays in the tab order');
  const focused = rule('#root.is-board #boardSpeakers:not([data-editing="true"]) .programRow button.programRowUse:focus-visible');
  assert.match(focused, /clip-path:\s*none/);
  assert.match(focused, /position:\s*static/);
});
