"use client";

import Link from "next/link";
import { useRef, useState, type KeyboardEvent } from "react";

// The four steps of the order-to-bill journey as a numbered list (left) and a detail pane (right): what you do, what you get.
// Wording is taken from the existing product copy (POS, kitchen display, tables, receipts and reports sections).
// All panes are in the HTML; inactive ones are `hidden`.

type Detail = { heading: string; blurb: string; doing: string; getting: string };

const DETAILS: Detail[] = [{"heading": "Take the class register", "blurb": "Keep the usual case quick and the exceptions clear.", "doing": "Open your class, mark learners present and change the exceptions before saving.", "getting": "A saved attendance register for the class, with each learner\u2019s status kept together."}, {"heading": "Correct a mark without losing its history", "blurb": "A correction adds to the record.", "doing": "Choose the saved mark, enter the new status and explain the reason for the change.", "getting": "The original entry and the correction, including who changed it and why."}, {"heading": "Give families a clear browser view", "blurb": "Linked learner information without another app.", "doing": "Connect a guardian to their learner and give them access to the family view.", "getting": "A focused view of attendance and school records for the linked learner."}, {"heading": "Bring the school office together", "blurb": "Fees and exam registration alongside school records.", "doing": "Review invoices, confirm cash, check or ACH payments and manage exam registrations.", "getting": "Traceable fee records, receipts, registration eligibility and hall tickets."}];

export function WorkflowSteps({ steps, href }: { steps: { name: string; detail: string }[]; href: string }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const last = steps.length - 1;
    let next = active;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = active === last ? 0 : active + 1;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = active === 0 ? last : active - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <>
    <div className="or-wf-grid">
      <div className="or-wf-list" role="tablist" aria-orientation="vertical" aria-label="School day steps" onKeyDown={onKey}>
        {steps.map((step, i) => (
          <button
            key={step.name}
            ref={(el) => { tabs.current[i] = el; }}
            type="button"
            role="tab"
            id={`or-wf-t-${i}`}
            aria-controls={`or-wf-p-${i}`}
            aria-selected={i === active}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
          >
            <span className="or-wf-num" aria-hidden="true">0{i + 1}</span>
            <span className="or-wf-text"><strong>{step.name}</strong><span>{step.detail}</span></span>
          </button>
        ))}
      </div>

      <div className="or-wf-panes">
        {steps.map((step, i) => {
          const d = DETAILS[i];
          return (
            <div key={step.name} role="tabpanel" id={`or-wf-p-${i}`} aria-labelledby={`or-wf-t-${i}`} hidden={i !== active} className="or-wf-pane">
              <p className="or-wf-kicker">Step 0{i + 1} · {step.name}</p>
              <h3>{d.heading}</h3>
              <p className="or-wf-blurb">{d.blurb}</p>
              <p className="or-wf-label">What you do</p>
              <p className="or-wf-box">{d.doing}</p>
              <p className="or-wf-label or-wf-label-accent">What you get</p>
              <p className="or-wf-box or-wf-box-accent">{d.getting}</p>
              <Link prefetch={false} href={href}>See it in the walkthrough</Link>
            </div>
          );
        })}
      </div>
    </div>
    </>
  );
}
