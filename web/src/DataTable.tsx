import type { ReactNode } from 'react';
import { Cell, Column, Row, Table, TableBody, TableHeader } from 'react-aria-components';
import { t } from './i18n';

/** A read-only list with optional buttons, as a react-aria table (arrow keys move between rows and cells). The first column names the row.
 *  `head` holds English column names; `actions` adds a last column whose header only screen readers see.
 *  Not for tables that are mostly form fields: arrow keys would move between cells while someone is typing. */
export function DataTable({ label, head, rows, actions }: { label: string; head: string[]; rows: { id: string; cells: ReactNode[]; action?: ReactNode }[]; actions?: boolean }) {
  return (
    <div className="scroll">
      <Table aria-label={label} className="table">
        <TableHeader>
          {head.map((h, i) => <Column key={h} id={h} isRowHeader={i === 0}>{t(h)}</Column>)}
          {actions && <Column id="_actions"><span className="sr">{t('Actions')}</span></Column>}
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <Row key={r.id} id={r.id}>
              {r.cells.map((c, i) => <Cell key={i}>{c}</Cell>)}
              {actions && <Cell>{r.action}</Cell>}
            </Row>))}
        </TableBody>
      </Table>
    </div>
  );
}
