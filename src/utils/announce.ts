/**
 * Screen-reader announcements. App renders one hidden polite live region (#sr-status);
 * call announce() for things a sighted student would notice on screen (solved, right/wrong,
 * code ready). Nothing is stored.
 */
export function announce(message: string) {
  const el = typeof document !== 'undefined' ? document.getElementById('sr-status') : null;
  if (!el) return;
  // Clear first so the same message twice in a row is still read out.
  el.textContent = '';
  window.setTimeout(() => {
    el.textContent = message;
  }, 60);
}
