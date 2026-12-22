// Video tutorials are not recorded yet, so this section says so and offers the real thing available today:
// a lesson-by-lesson walkthrough, each with a real screen (fictional data) and the matching guide.
const LESSONS: { n: string; title: string; what: string; src: string; alt: string; w: number; h: number; href: string; cta: string }[] = [
  { n: '1', title: 'Take your first register', what: 'Open a class, tap “Mark unmarked as present”, change the exceptions and save.', src: '/s/teacher-roster-mobile.webp', alt: 'SchoolKick teacher register on a phone', w: 375, h: 2264, href: '/features/', cta: 'How attendance works' },
  { n: '2', title: 'Import learners from a CSV', what: 'Run “Check file”, fix every row it lists, then save the whole file in one step.', src: '/s/import-check-desktop.webp', alt: 'SchoolKick CSV import check listing problems by row', w: 1440, h: 919, href: '/docs/', cta: 'Open the documentation' },
  { n: '3', title: 'Record a fee payment', what: 'Create an invoice, record a check, ACH or cash payment and issue a numbered receipt.', src: '/s/fees-staff-desktop.webp', alt: 'SchoolKick school office fee records', w: 1440, h: 1768, href: '/docs/', cta: 'Open the documentation' },
];

export function Tutorials() {
  return (
    <div className="sk-lessons">
      {LESSONS.map((l) => (
        <article key={l.n} className="or-card sk-lesson">
          <img src={l.src} width={l.w} height={l.h} alt={l.alt} loading="lazy" decoding="async" />
          <div><span className="family-step-number">Lesson {l.n}</span><h3>{l.title}</h3><p>{l.what}</p><a href={l.href}>{l.cta}</a></div>
        </article>
      ))}
    </div>
  );
}
