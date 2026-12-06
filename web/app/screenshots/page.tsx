import type { Metadata } from 'next';
export const metadata:Metadata={title:'Product screenshots',description:'See SchoolKick attendance, family access, fees, exams, marks, transport, library and events screens on phone and desktop. Every screenshot uses fictional demonstration records.',alternates:{canonical:'/screenshots/'}};
const shots=[
 ['dashboard-desktop.webp','School overview','Attendance today, recent changes, class register and items needing attention.'],
 ['teacher-roster-mobile.webp','Teacher register','A phone-sized class roster with status controls and a clear save action.'],
 ['guardian-mobile.webp','Guardian view','Linked learner attendance in a browser, without a separate family app.'],
 ['import-check-desktop.webp','CSV import preview','Validation results by row before any learners are saved.'],
 ['fees-staff-desktop.webp','Fee management','Invoice totals and payment status for school finance staff.'],
 ['fees-parent-mobile.webp','Family fee view','A guardian’s fee status and payment information for linked learners.'],
 ['reconcile-desktop.webp','Payment reconciliation','Unresolved provider events ready for staff review.'],
 ['receipt-mobile.webp','Receipt','A readable payment receipt on a phone.'],
 ['upi-checkout-mobile.webp','UPI QR payment','A guardian scans a QR code; the school office confirms receipt of payment.'],
 ['exams-parent-mobile.webp','Exam registration','A guardian reviews exam subjects, eligibility, fees and the hall ticket.'],
 ['app-learner-desktop.webp','Learner profile','Thirty-day attendance, fees, guardians and report cards for one learner, with append-only staff notes.'],
 ['app-marks-sheet-desktop.webp','Marks entry','A released mark sheet with a status and score for each learner.'],
 ['app-transport-routes-desktop.webp','Transport','Routes with timings, stop and rider counts, and a fee run for every rider.'],
 ['app-library-desktop.webp','Library','Titles, authors and copies on the shelf, with issue, return and reservations.'],
 ['app-events-desktop.webp','School events','Events for everyone or chosen classes, with yes, maybe and no answers counted.'],
];
const clips=[
 ['attendance.gif','Teacher: take attendance and keep a correction',390,780,'A teacher marks a class register on a phone, saves it, then corrects one mark with a reason that stays in the history.'],
 ['family.gif','Family: today, fees and exams',390,780,'A guardian signs in on a phone and sees only their own learner, a corrected mark, fees and exam registration.'],
 ['upi-payment.gif','Fees: UPI payment confirmed by the office',1100,640,'A guardian pays with a UPI QR code and enters the transaction ID; finance confirms it against the bank statement and a receipt is issued.'],
 ['csv-import.gif','Import: check a CSV before saving',1100,640,'The owner pastes a CSV, sees the problem row in the preview, fixes it and imports two learners.'],
 ['overview-palette.gif','Overview, Ctrl+K search and dark theme',1100,640,'The owner overview, a command palette to jump to Fees, then the dark theme.'],
] as const;
export default function Screenshots(){return <main id="main" className="screenshots-page"><section className="docs-hero"><div className="wrap"><p className="crumbs"><a href="/">Home</a> / Screenshots</p><p className="eyebrow">Real screens · fictional records</p><h1>See the school work inside SchoolKick.</h1><p className="lede">Attendance, family access, imports, fees and exams on phone and desktop.</p></div></section><section className="wrap screenshot-gallery" aria-label="SchoolKick product screenshots">{shots.map(([file,title,description])=><figure className="screenshot-card" key={file}><img src={`/s/${file}`} alt={`${title}: ${description}`} loading="lazy"/><figcaption><b>{title}</b><span>{description}</span></figcaption></figure>)}</section><section className="wrap" aria-labelledby="clips-h"><h2 id="clips-h">See it work</h2><p className="lede">Short recordings of real workflows, with fictional records.</p><div className="screenshot-gallery">{clips.map(([file,title,w,h,desc])=><figure className="screenshot-card" key={file}><img src={`/s/clips/${file}`} alt={`${title}: ${desc}`} width={w} height={h} loading="lazy" decoding="async"/><figcaption><b>{title}</b><span>{desc}</span></figcaption></figure>)}</div></section><section className="wrap screenshots-note"><p className="eyebrow">For privacy</p><p>All names and records shown here are fictional. Do not upload real learner screenshots to public reports or issues.</p></section></main>}
