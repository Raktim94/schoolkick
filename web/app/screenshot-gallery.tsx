"use client";

import { useState } from "react";

// "See it in action": real captures of SchoolKick with fictional data, on a computer and on a phone.
// Every screen is in the HTML (inactive ones hidden) so crawlers and no-JS readers still get them all.

type Screen = { id: string; name: string; what: string; src: string; alt: string; w: number; h: number };

const DESKTOP: Screen[] = [
  { id: "overview", name: "Overview", what: "Today's attendance, the recent trend and items that need attention.", src: "/s/dashboard-desktop.webp", alt: "SchoolKick overview with today's attendance, trend chart and class register", w: 1440, h: 1467 },
  { id: "fees", name: "Fees", what: "Invoices, office-confirmed cash and UPI QR payments, receipts and refunds.", src: "/s/fees-staff-desktop.webp", alt: "SchoolKick school office fee and invoice records", w: 1440, h: 1226 },
  { id: "import", name: "CSV import", what: "Review every row before saving learner records.", src: "/s/import-check-desktop.webp", alt: "SchoolKick CSV import validation with row-level results", w: 1440, h: 1210 },
  { id: "reconcile", name: "Reconciliation", what: "Match payments to invoices and clear what is left.", src: "/s/reconcile-desktop.webp", alt: "SchoolKick payment reconciliation screen", w: 1440, h: 900 },
  { id: "classes", name: "Classes", what: "Classes, sections and who teaches them.", src: "/s/classes-desktop.png", alt: "SchoolKick classes screen", w: 1440, h: 900 },
  { id: "audit", name: "Audit log", what: "Every correction with who made it, when and why.", src: "/s/audit-desktop.png", alt: "SchoolKick audit log of attendance corrections", w: 1440, h: 900 },
  { id: "learner", name: "Learner profile", what: "Attendance, fees, guardians and report cards for one learner.", src: "/s/app-learner-desktop.webp", alt: "SchoolKick learner profile with thirty-day attendance, fees, guardians and staff notes", w: 1440, h: 948 },
  { id: "marks", name: "Marks", what: "Enter, approve and release marks per assessment.", src: "/s/app-marks-sheet-desktop.webp", alt: "SchoolKick mark sheet with a status and score for each learner", w: 1440, h: 900 },
  { id: "transport", name: "Transport", what: "Routes, stops, riders and expiring vehicle documents.", src: "/s/app-transport-routes-desktop.webp", alt: "SchoolKick transport routes with timings and rider counts", w: 1440, h: 900 },
  { id: "library", name: "Library", what: "Catalogue, issue and return, fines and reservations.", src: "/s/app-library-desktop.webp", alt: "SchoolKick library catalogue with copies on the shelf", w: 1440, h: 900 },
  { id: "events", name: "Events", what: "School events and who is coming.", src: "/s/app-events-desktop.webp", alt: "SchoolKick school events with answer counts", w: 1440, h: 900 },
];

const PHONE: Screen[] = [
  { id: "roster", name: "Take attendance", what: "Mark the usual case, then handle the exceptions.", src: "/s/teacher-roster-mobile.webp", alt: "SchoolKick teacher attendance register on a phone", w: 375, h: 1204 },
  { id: "guardian", name: "Family view", what: "Guardians check linked learners in a browser.", src: "/s/guardian-mobile.webp", alt: "SchoolKick family view of linked learner attendance", w: 375, h: 812 },
  { id: "fees", name: "Fees", what: "Parents see what is due and what is paid.", src: "/s/fees-parent-mobile.webp", alt: "SchoolKick parent fee view on a phone", w: 375, h: 1365 },
  { id: "upi", name: "UPI payment", what: "A QR that carries the exact amount due.", src: "/s/upi-checkout-mobile.webp", alt: "SchoolKick UPI payment screen on a phone", w: 375, h: 1165 },
  { id: "receipt", name: "Receipt", what: "A receipt once the office confirms payment.", src: "/s/receipt-mobile.webp", alt: "SchoolKick fee receipt on a phone", w: 375, h: 1139 },
  { id: "exams", name: "Exams", what: "Registration windows and hall tickets.", src: "/s/exams-parent-mobile.webp", alt: "SchoolKick exam registration view on a phone", w: 375, h: 812 },
];

export function ScreenshotGallery() {
  const [tab, setTab] = useState<"computer" | "phone">("computer");
  const [active, setActive] = useState(DESKTOP[0].id);
  return (
    <section id="screenshots" className="sg" aria-labelledby="sg-title">
      <div className="sg-wrap">
        <div className="sg-head">
          <h2 id="sg-title">See it in action</h2>
          <p>Current SchoolKick screens with fictional records: in any browser on a computer, and on a phone.</p>
        </div>
        <div className="sg-tabs" role="tablist" aria-label="Device">
          <button type="button" role="tab" id="sg-t-computer" aria-controls="sg-p-computer" aria-selected={tab === "computer"} onClick={() => setTab("computer")}>Computer &amp; browser</button>
          <button type="button" role="tab" id="sg-t-phone" aria-controls="sg-p-phone" aria-selected={tab === "phone"} onClick={() => setTab("phone")}>Phone browser</button>
        </div>
        <div id="sg-p-computer" role="tabpanel" aria-labelledby="sg-t-computer" hidden={tab !== "computer"} className="sg-desk">
          <ul className="sg-list">
            {DESKTOP.map((s) => (
              <li key={s.id}>
                <button type="button" aria-pressed={active === s.id} onClick={() => setActive(s.id)}>
                  <strong>{s.name}</strong><span>{s.what}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="sg-stage">
            {DESKTOP.map((s) => (
              <figure key={s.id} hidden={active !== s.id} className="sg-browser">
                <div className="sg-bar" aria-hidden="true"><i /><i /><i /><span>schoolkick.local/{s.id}</span></div>
                <img src={s.src} alt={s.alt} width={s.w} height={s.h} loading="lazy" decoding="async" />
                <figcaption><strong>{s.name}.</strong> {s.what}</figcaption>
              </figure>
            ))}
          </div>
        </div>
        <div id="sg-p-phone" role="tabpanel" aria-labelledby="sg-t-phone" hidden={tab !== "phone"} className="sg-phone">
          <ul className="sg-phones">
            {PHONE.map((s) => (
              <li key={s.id}>
                <figure>
                  <div className="sg-device"><img src={s.src} alt={s.alt} width={s.w} height={s.h} loading="lazy" decoding="async" /></div>
                  <figcaption><strong>{s.name}</strong><span>{s.what}</span></figcaption>
                </figure>
              </li>
            ))}
          </ul>
          <p className="sg-note">SchoolKick runs in the browser on your school&rsquo;s server, so there is no app to install. <a href="/screenshots/">See all screens</a>.</p>
        </div>
      </div>
    </section>
  );
}
