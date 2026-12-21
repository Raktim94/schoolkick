import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { t } from './i18n';
import { Link } from './router';

type Step = { id: string; key: string; to: string };

/*
 * One card after a completed action: what just became true, and the single next step with a button.
 * The server decides which step (from the same data as the playbooks, for this role only); the words live here so they are translated.
 * Following the button or pressing "Not now" is remembered, so the same state is never shown twice and the card does not nag.
 */
const TEXT: Record<string, { happened: string; next: string; go: string }> = {
  'marks-approved': { happened: 'Marks were approved.', next: 'Release the results so families can see them.', go: 'Release results' },
  'marks-submitted': { happened: 'A teacher handed in marks.', next: 'Check them, then approve.', go: 'Review marks' },
  'results-need-cards': { happened: 'Results were released to families.', next: 'Issue the report cards.', go: 'Issue report cards' },
  'applications-waiting': { happened: 'New admission applications are waiting.', next: 'Review them one by one.', go: 'Review applications' },
  'payments-to-match': { happened: 'Some online payments are not settled.', next: 'Match them to invoices so families are not asked to pay twice.', go: 'Reconcile payments' },
  'invoices-need-payments': { happened: 'Invoices were issued.', next: 'Record the first payment when it arrives.', go: 'Open fees' },
  'plan-needs-issue': { happened: 'Your fee plan is saved.', next: 'Issue it to a class so parents see the invoices.', go: 'Issue the fee plan' },
  'learners-need-parents': { happened: 'Learners were added.', next: 'Link their parents so families see attendance and fees.', go: 'Link parents' },
  'learners-need-fee-plan': { happened: 'Learners were added.', next: 'Write a fee plan so you can invoice them.', go: 'Write a fee plan' },
  'class-needs-learners': { happened: 'A class was created.', next: 'Add or import its learners.', go: 'Add learners' },
  'attendance-done-marks-waiting': { happened: 'Attendance is done for today.', next: 'Some marks are still waiting to be entered.', go: 'Enter marks' },
  'parents-waiting-reply': { happened: 'Parents have written to you.', next: 'Read and reply.', go: 'Open messages' },
  'payment-received': { happened: 'Your payment was received.', next: 'Keep the receipt for your records.', go: 'Get your receipt' },
  'report-card-ready': { happened: 'A new report card is ready.', next: 'Read it and download the PDF.', go: 'Read the report card' },
};

export function NextStepCard({ path }: { path: string }) {
  const [step, setStep] = useState<Step | null>(null);
  const shown = useRef<{ key: string; path: string } | null>(null);
  const load = useCallback(() => { api<{ step: Step | null }>('GET', '/next-step').then((r) => setStep(r.step), () => setStep(null)); }, []);
  const remember = useCallback((key: string) => api('POST', '/next-step/dismiss', { key }).catch(() => {}), []);
  // The card lives on the screen where it appeared. Moving on counts as seen and is remembered, so it never follows anyone around;
  // only then is the next suggestion fetched. It also looks again straight after any action completes.
  useEffect(() => {
    const s = shown.current;
    if (s && s.path !== path) { shown.current = null; setStep(null); void remember(s.key).then(load); } else load();
  }, [path, load, remember]);
  useEffect(() => { addEventListener('sk:acted', load); return () => removeEventListener('sk:acted', load); }, [load]);
  useEffect(() => { if (step && !shown.current) shown.current = { key: step.key, path }; }, [step, path]);
  const text = step ? TEXT[step.id] : undefined;
  // Already on the screen the card points to: nothing to suggest, and that counts as following it.
  const here = !!step && step.to === path;
  useEffect(() => { if (step && here) { shown.current = null; setStep(null); void remember(step.key); } }, [step, here, remember]);
  if (!step || !text || here) return null;
  const done = () => { shown.current = null; setStep(null); void remember(step.key); };
  return (
    <aside className="next-card" data-step={step.id} role="status" aria-live="polite" aria-label={t('Next step')}>
      <div><b>{t(text.happened)}</b> <span>{t(text.next)}</span></div>
      <div className="next-actions">
        <Link className="btn" to={step.to} onClick={done}>{t(text.go)}</Link>
        <button type="button" className="link" onClick={done}>{t('Not now')}</button>
      </div>
    </aside>
  );
}
