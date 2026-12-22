/* Typed work is not thrown away silently. A field counts as unsaved when someone changed it in a form on the page and nothing
   has been saved since; api() calls saved() after every successful write. Search boxes, ticks and passwords do not count. */
type Field = HTMLInputElement | HTMLTextAreaElement;
const before = new Map<Field, string>();
const SKIP = ['search', 'password', 'file', 'checkbox', 'radio', 'hidden', 'submit', 'button'];

const counts = (e: EventTarget | null): e is Field => (e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && !SKIP.includes(e.type)))
  && !!e.closest('main form:not([role="search"])');

export const unsaved = () => [...before].some(([f, was]) => f.isConnected && f.value !== was && f.value.trim() !== '');
export const saved = () => before.clear();

if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => { if (counts(e.target) && !before.has(e.target)) before.set(e.target, e.target.value); });
  addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });
}
