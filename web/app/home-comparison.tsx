import { rows } from './compare-rows';

// A short version of /compare/: the rows that decide most choices. The full table, with the honest "not available yet" row, is one click away.
const PICK = ['Where records live', 'Cost model', 'Attendance history', 'Family access', 'Not available yet', 'Maturity and review'];

export function HomeComparison() {
  const shown = rows.filter((r) => PICK.includes(r[0]));
  return (
    <div>
      <div className="info-table-wrap sk-compare"><table className="info-table">
        <caption className="sr-only">SchoolKick compared with hosted school software and spreadsheets</caption>
        <thead><tr><th scope="col">Question</th><th scope="col">SchoolKick</th><th scope="col">Hosted school software</th><th scope="col">Spreadsheet or paper</th></tr></thead>
        <tbody>{shown.map((r) => (<tr key={r[0]}><th scope="row">{r[0]}</th><td data-label="SchoolKick">{r[1]}</td><td data-label="Hosted">{r[2]}</td><td data-label="Spreadsheet or paper">{r[3]}</td></tr>))}</tbody>
      </table></div>
      <p className="sk-footnote">Written by the SchoolKick project, so weigh it accordingly. It compares kinds of tools rather than named products. <a href="/compare/">Read the full comparison</a>.</p>
    </div>
  );
}
