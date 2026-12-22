import type { Metadata } from 'next';
import { faqs } from '../faq-data';

export const metadata: Metadata = {
  title: 'Frequently asked questions',
  description: 'Twelve plain answers about SchoolKick: cost, where data lives, installing, ports, signup, attendance corrections, tuition and fee payments, security and what is not built yet.',
  alternates: { canonical: '/faq/' },
};


export default function Faq() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
  };
  return (
    <main id="main" className="wrap policy-page">
      <p className="crumbs"><a href="/">Home</a> / FAQ</p>
      <p className="eyebrow">Before you try it</p>
      <h1>Questions before you try SchoolKick.</h1>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      {faqs.map(([q, a]) => (
        <section key={q}>
          <h2>{q}</h2>
          <p className="lede">{a}</p>
        </section>
      ))}
      <p>Something missing? <a href="/contact/">Ask us</a> or <a href="https://github.com/Raktim94/schoolkick/issues">open an issue</a>. Never include real learner data.</p>
    </main>
  );
}
