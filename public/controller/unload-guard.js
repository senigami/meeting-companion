// Reloading or closing this page blanks the TV, so while a TV window is showing cards the browser is
// asked to confirm first. Registered only while that is true, so an ordinary page is never nagged.
export function createUnloadGuard({ windowImpl = globalThis.window, shouldGuard }) {
  let registered = false;
  const handler = (event) => {
    event.preventDefault();
    // Some browsers only show the prompt when returnValue is set.
    event.returnValue = '';
  };
  return {
    sync() {
      const want = Boolean(shouldGuard());
      if (want === registered || !windowImpl?.addEventListener) return;
      registered = want;
      if (want) windowImpl.addEventListener('beforeunload', handler);
      else windowImpl.removeEventListener('beforeunload', handler);
    },
    isRegistered: () => registered
  };
}
