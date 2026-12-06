import { RecordsScreen } from './Records';
import type { Section } from './Records';

const learnerSel = { path: '/learners', key: 'learners', value: 'id', label: 'name' };

const TRANSPORT: Section[] = [
  { id: 'routes', label: 'Routes', list: '/transport/routes', listKey: 'routes',
    create: { path: '/transport/routes', fields: [{ name: 'name', label: 'Route name' }, { name: 'morningTime', label: 'Morning (HH:MM)', required: false }, { name: 'eveningTime', label: 'Evening (HH:MM)', required: false }] },
    cols: [{ key: 'name', label: 'Route' }, { key: 'morningTime', label: 'Morning' }, { key: 'eveningTime', label: 'Evening' }, { key: 'stops', label: 'Stops' }, { key: 'riders', label: 'Riders' }] },
  { id: 'stops', label: 'Stops', list: '/transport/stops', listKey: 'stops',
    create: { path: '/transport/stops', fields: [{ name: 'routeId', label: 'Route', type: 'select', optionsFrom: { path: '/transport/routes', key: 'routes', value: 'id', label: 'name' } }, { name: 'name', label: 'Stop' }, { name: 'seq', label: 'Order', type: 'number' }, { name: 'pickupTime', label: 'Pickup (HH:MM)', required: false }] },
    cols: [{ key: 'route', label: 'Route' }, { key: 'seq', label: '#' }, { key: 'name', label: 'Stop' }, { key: 'pickupTime', label: 'Pickup' }] },
  { id: 'vehicles', label: 'Vehicles', list: '/transport/vehicles', listKey: 'vehicles',
    create: { path: '/transport/vehicles', fields: [{ name: 'regNo', label: 'Registration' }, { name: 'capacity', label: 'Seats', type: 'number' }, { name: 'routeId', label: 'Route', type: 'select', required: false, optionsFrom: { path: '/transport/routes', key: 'routes', value: 'id', label: 'name' } }] },
    cols: [{ key: 'regNo', label: 'Vehicle' }, { key: 'capacity', label: 'Seats' }, { key: 'route', label: 'Route' }, { key: 'seatsLeft', label: 'Seats left' }] },
  { id: 'riders', label: 'Riders', list: '/transport/assignments', listKey: 'assignments',
    create: { path: '/transport/assignments', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'routeId', label: 'Route', type: 'select', optionsFrom: { path: '/transport/routes', key: 'routes', value: 'id', label: 'name' } }], button: 'Assign' },
    cols: [{ key: 'learner', label: 'Learner' }, { key: 'route', label: 'Route' }, { key: 'stop', label: 'Stop' }] },
  { id: 'expiry', label: 'Expiring documents', hint: 'Insurance, fitness, permits and driving licences due in the next 30 days.', list: '/transport/expiring', listKey: 'items',
    create: { path: '/transport/vehicle-documents', fields: [{ name: 'vehicleId', label: 'Vehicle', type: 'select', optionsFrom: { path: '/transport/vehicles', key: 'vehicles', value: 'id', label: 'regNo' } }, { name: 'kind', label: 'Kind', type: 'select', options: [['insurance', 'Insurance'], ['fitness', 'Fitness'], ['permit', 'Permit'], ['pollution', 'Pollution'], ['other', 'Other']] }, { name: 'expiresOn', label: 'Expires', type: 'date' }], button: 'Record' },
    cols: [{ key: 'subject', label: 'Vehicle / driver' }, { key: 'what', label: 'Document' }, { key: 'expiresOn', label: 'Expires' }] },
];
export const TransportScreen = () => <RecordsScreen title="Transport" sub="Routes, vehicles, riders and the documents that must not lapse." sections={TRANSPORT} />;

const LIBRARY: Section[] = [
  { id: 'books', label: 'Catalogue', list: '/library/books', listKey: 'books',
    create: { path: '/library/books', fields: [{ name: 'title', label: 'Title' }, { name: 'author', label: 'Author', required: false }, { name: 'isbn', label: 'ISBN', required: false }, { name: 'barcode', label: 'First copy barcode', required: false }] },
    cols: [{ key: 'title', label: 'Title' }, { key: 'author', label: 'Author' }, { key: 'isbn', label: 'ISBN' }, { key: 'available', label: 'On shelf' }, { key: 'copies', label: 'Copies' }] },
  { id: 'issue', label: 'Issue', list: '/library/loans', listKey: 'loans',
    create: { path: '/library/issue', fields: [{ name: 'barcode', label: 'Barcode' }, { name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }], button: 'Issue' },
    cols: [{ key: 'title', label: 'Title' }, { key: 'barcode', label: 'Copy' }, { key: 'learner', label: 'Borrower' }, { key: 'dueOn', label: 'Due' }, { key: 'overdue', label: 'Overdue', kind: 'bool' }],
    actions: [{ label: 'Return', path: () => '/library/return', body: (r) => ({ barcode: r.barcode }) }] },
  { id: 'reservations', label: 'Reservations', list: '/library/reservations', listKey: 'reservations',
    create: { path: '/library/reservations', fields: [{ name: 'bookId', label: 'Title', type: 'select', optionsFrom: { path: '/library/books', key: 'books', value: 'id', label: 'title' } }, { name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }], button: 'Reserve' },
    cols: [{ key: 'title', label: 'Title' }, { key: 'learner', label: 'Learner' }, { key: 'createdAt', label: 'Since', kind: 'time' }] },
  { id: 'stock', label: 'Stock check', hint: 'Every copy and where it should be.', list: '/library/stock', listKey: 'copies',
    cols: [{ key: 'barcode', label: 'Barcode' }, { key: 'title', label: 'Title' }, { key: 'state', label: 'State' }],
    actions: [{ label: 'Mark lost', path: (r) => `/library/copies/${encodeURIComponent(r.barcode)}/lost`, when: (r) => r.state !== 'lost' }] },
];
export const LibraryScreen = () => <RecordsScreen title="Library" sub="Catalogue, issue and return, fines and reservations." sections={LIBRARY} />;
