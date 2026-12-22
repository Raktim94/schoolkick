"use client";

import { useRef, useState, type KeyboardEvent } from "react";

// Features grouped into four areas so the section reads as a tour. Every panel is in the HTML (inactive ones are `hidden`).
// Every claim here is already made on /features/, /faq/ or /roadmap/.
const GROUPS: { id: string; label: string; blurb: string; page: string; items: [string, string][] }[] = [
  { id: "classroom", label: "In the classroom", page: "attendance", blurb: "Quick for the usual case, clear about the exceptions.", items: [
    ["Class registers", "Four statuses: present, absent, late and excused. “Mark unmarked as present” fills the usual case in one tap."],
    ["Corrections keep history", "Changing a saved mark needs a reason. The earlier entry stays, with who changed it and when."],
    ["Drafts survive a dropped connection", "Unsaved marks are kept on the device, so a patchy connection does not lose a class."],
    ["Only your own classes", "A teacher sees the classes they teach. Future dates are refused and “today” follows the school’s time zone."],
  ] },
  { id: "families", label: "For families", page: "families", blurb: "Guardians check in from a browser. No app to install.", items: [
    ["Family browser view", "Guardians see each linked learner’s attendance for today, per class, and a two-week strip."],
    ["Corrections are shown", "If the school corrected an entry, the family view says so instead of silently changing."],
    ["Only linked learners", "A guardian cannot see a learner the school has not linked to them."],
    ["Add to home screen", "The app is one web page that can be installed to a phone’s home screen."],
  ] },
  { id: "office", label: "School office", page: "overview", blurb: "What needs attention now, then the numbers behind it.", items: [
    ["Owner overview", "Classes without attendance today, recent corrections and learners with no guardian, then trends for 7, 14 or 30 days."],
    ["CSV import", "“Check file” lists every problem by row and column. Nothing is saved until the whole file is clean."],
    ["Fees and receipts", "Invoices, cash, check or ACH payments recorded by the office, numbered PDF receipts and refunds that need owner approval."],
    ["Exam registration", "Registration windows, eligibility, subject choices, fees and hall tickets."],
  ] },
  { id: "records", label: "Records and safety", page: "records", blurb: "Your server, your database, a record nobody can quietly edit.", items: [
    ["Roles", "Owner, registrar, teacher, finance and guardian. A person can hold more than one."],
    ["Append-only audit log", "Who created what and who corrected which mark. The database blocks edits and deletes."],
    ["One school never sees another", "Every query is scoped to the institution, and PostgreSQL row-level security enforces it."],
    ["Self-hosted", "Run it on your own server with Docker or Ubuntu/Debian. You manage updates, backups and access."],
  ] },
];

export function FeatureTabs() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const last = GROUPS.length - 1;
    let next = active;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = active === last ? 0 : active + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = active === 0 ? last : active - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  return (
    <div>
      <div className="or-ftabs" role="tablist" aria-label="Feature areas" onKeyDown={onKey}>
        {GROUPS.map((g, i) => (
          <button key={g.id} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`sk-ft-t-${g.id}`} aria-controls={`sk-ft-p-${g.id}`} aria-selected={i === active} tabIndex={i === active ? 0 : -1} onClick={() => setActive(i)}>
            {g.label}<span aria-hidden="true">{g.items.length}</span>
          </button>
        ))}
      </div>
      {GROUPS.map((g, i) => (
        <div key={g.id} role="tabpanel" id={`sk-ft-p-${g.id}`} aria-labelledby={`sk-ft-t-${g.id}`} hidden={i !== active} className="or-fpanel">
          <p className="or-fblurb">{g.blurb}</p>
          <div className="sk-feature-grid">
            {g.items.map(([h, p]) => (<article className="or-card" key={h}><h3>{h}</h3><p>{p}</p></article>))}
          </div>
          <p className="sk-center"><a href={`/features/#${g.page}`}>See {g.label.toLowerCase()} in detail</a></p>
        </div>
      ))}
    </div>
  );
}
