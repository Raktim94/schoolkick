/**
 * A double click or a repeated Enter must not record something twice. The same form with the same values is ignored for a
 * moment; anything typed or scanned in between makes it a new submission.
 */
let last: { form: EventTarget; values: string; at: number } | null = null;
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  const values = JSON.stringify([...new FormData(form)].map(([k, v]) => [k, typeof v === 'string' ? v : v.name]));
  if (last && last.form === form && last.values === values && e.timeStamp - last.at < 800) { e.preventDefault(); e.stopPropagation(); return; }
  last = { form, values, at: e.timeStamp };
}, true);
