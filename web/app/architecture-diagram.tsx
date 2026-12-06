// "How it works": who connects to what. Pure HTML + CSS (strict CSP: no inline styles or scripts); the moving dots
// are CSS animations that stop under prefers-reduced-motion. The same information is in the list below for screen readers.
const CLIENTS: [string, string][] = [['Teachers', 'Phone browser: take the register'], ['Families', 'Any browser: check linked learners'], ['School office', 'Computer browser: overview, fees, exams']];
const STORES: [string, string][] = [['PostgreSQL', 'All records, with row-level security'], ['Your backups', 'Database dumps you schedule']];

export function ArchitectureDiagram() {
  return (
    <div className="sk-arch" role="group" aria-label="Diagram: browsers connect over HTTPS to one SchoolKick server that stores everything in PostgreSQL">
      <ul className="sk-arch-col" aria-label="Browsers">
        {CLIENTS.map(([h, p]) => (<li key={h}><strong>{h}</strong><span>{p}</span></li>))}
      </ul>
      <div className="sk-arch-flow" aria-hidden="true"><i /><i /><i /><b>HTTPS</b></div>
      <div className="sk-arch-core"><strong>SchoolKick server</strong><span>One app on a machine you run. Checks roles, saves corrections as new entries, writes the audit log.</span></div>
      <div className="sk-arch-flow sk-arch-flow-b" aria-hidden="true"><i /><i /><b>SQL</b></div>
      <ul className="sk-arch-col" aria-label="Storage">
        {STORES.map(([h, p]) => (<li key={h}><strong>{h}</strong><span>{p}</span></li>))}
      </ul>
    </div>
  );
}
