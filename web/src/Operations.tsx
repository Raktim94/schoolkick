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

const beds = { path: '/hostel/beds', key: 'beds', value: 'id', label: 'label' };
const HOSTEL: Section[] = [
  { id: 'beds', label: 'Rooms and beds', list: '/hostel/beds', listKey: 'beds',
    create: { path: '/hostel/allocations', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'bedId', label: 'Bed', type: 'select', optionsFrom: { ...beds, label: 'label' } }], button: 'Allocate' },
    cols: [{ key: 'block', label: 'Block' }, { key: 'room', label: 'Room' }, { key: 'label', label: 'Bed' }, { key: 'learner', label: 'Boarder' }, { key: 'since', label: 'Since' }] },
  { id: 'setup', label: 'Add block / room', list: '/hostel/beds', listKey: 'beds',
    create: { path: '/hostel/blocks', fields: [{ name: 'name', label: 'New block' }], button: 'Add block' },
    cols: [{ key: 'block', label: 'Block' }, { key: 'room', label: 'Room' }, { key: 'label', label: 'Bed' }] },
  { id: 'outpass', label: 'Outpasses', hint: 'For a minor, approval tells the guardian. It is refused if there is nobody to tell.', list: '/hostel/outpasses', listKey: 'outpasses',
    create: { path: '/hostel/outpasses', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'leaveAt', label: 'Leaves', type: 'datetime-local' }, { name: 'returnBy', label: 'Back by', type: 'datetime-local' }, { name: 'reason', label: 'Reason' }], button: 'Request' },
    cols: [{ key: 'learner', label: 'Learner' }, { key: 'leaveAt', label: 'Leaves', kind: 'time' }, { key: 'returnBy', label: 'Back by', kind: 'time' }, { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status' }],
    actions: [{ label: 'Approve', path: (r) => `/hostel/outpasses/${r.id}/decide`, body: () => ({ decision: 'approve' }), when: (r) => r.status === 'pending' },
      { label: 'Reject', path: (r) => `/hostel/outpasses/${r.id}/decide`, body: () => ({ decision: 'reject' }), when: (r) => r.status === 'pending' },
      { label: 'Back', path: (r) => `/hostel/outpasses/${r.id}/returned`, when: (r) => r.status === 'approved' }] },
  { id: 'mess', label: 'Mess menu', list: '/hostel/mess/menu', listKey: 'menus',
    create: { path: '/hostel/mess/menu', fields: [{ name: 'day', label: 'Day', type: 'date' }, { name: 'meal', label: 'Meal', type: 'select', options: [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['snacks', 'Snacks'], ['dinner', 'Dinner']] }, { name: 'menu', label: 'Menu' }], button: 'Save' },
    cols: [{ key: 'day', label: 'Day' }, { key: 'meal', label: 'Meal' }, { key: 'menu', label: 'Menu' }] },
  { id: 'visitors', label: 'Visitors', list: '/hostel/visitors', listKey: 'visitors',
    create: { path: '/hostel/visitors', fields: [{ name: 'learnerId', label: 'Visiting', type: 'select', optionsFrom: learnerSel }, { name: 'visitorName', label: 'Visitor' }, { name: 'relation', label: 'Relation', required: false }], button: 'Sign in' },
    cols: [{ key: 'learner', label: 'Boarder' }, { key: 'visitorName', label: 'Visitor' }, { key: 'inAt', label: 'In', kind: 'time' }, { key: 'outAt', label: 'Out', kind: 'time' }],
    actions: [{ label: 'Sign out', path: (r) => `/hostel/visitors/${r.id}/out`, when: (r) => !r.outAt }] },
  { id: 'complaints', label: 'Complaints', list: '/hostel/complaints', listKey: 'complaints',
    create: { path: '/hostel/complaints', fields: [{ name: 'learnerId', label: 'Boarder', type: 'select', required: false, optionsFrom: learnerSel }, { name: 'body', label: 'Complaint', type: 'textarea' }], button: 'Log' },
    cols: [{ key: 'learner', label: 'Boarder' }, { key: 'body', label: 'Complaint' }, { key: 'status', label: 'Status' }, { key: 'resolution', label: 'Resolution' }],
    actions: [{ label: 'Resolve', path: (r) => `/hostel/complaints/${r.id}/resolve`, body: () => ({ resolution: 'Resolved by warden' }), when: (r) => r.status === 'open' }] },
];
export const HostelScreen = () => <RecordsScreen title="Hostel" sub="Beds, outpasses, mess, visitors and complaints." sections={HOSTEL} />;

const WELFARE: Section[] = [
  { id: 'incidents', label: 'Incidents and discipline', hint: 'Only owners and registrars can open this. Every view is recorded in the audit log.', list: '/welfare/incidents', listKey: 'incidents',
    create: { path: '/welfare/incidents', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'kind', label: 'Kind', type: 'select', options: [['incident', 'Incident'], ['discipline', 'Discipline']] }, { name: 'severity', label: 'Severity', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] }, { name: 'description', label: 'What happened', type: 'textarea' }, { name: 'notifyGuardian', label: 'Tell the family', type: 'checkbox' }], button: 'Log' },
    cols: [{ key: 'learner', label: 'Learner' }, { key: 'kind', label: 'Kind' }, { key: 'severity', label: 'Severity' }, { key: 'description', label: 'Details' }, { key: 'status', label: 'Status' }],
    actions: [{ label: 'Close', path: (r) => `/welfare/incidents/${r.id}/action`, body: () => ({ actionTaken: 'Reviewed and closed' }), when: (r) => r.status === 'open' }] },
  { id: 'clinic', label: 'Clinic visits', list: '/welfare/clinic-visits', listKey: 'visits',
    create: { path: '/welfare/clinic-visits', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'complaint', label: 'Complaint' }, { name: 'action', label: 'Action', required: false }], button: 'Record' },
    cols: [{ key: 'learner', label: 'Learner' }, { key: 'visitedAt', label: 'When', kind: 'time' }, { key: 'complaint', label: 'Complaint' }, { key: 'action', label: 'Action' }] },
  { id: 'alerts', label: 'Health alerts', hint: 'Teachers see only this short list. Details stay with owners and registrars.', list: '/welfare/alerts', listKey: 'alerts',
    create: { path: '/welfare/health-notes', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'kind', label: 'Kind', type: 'select', options: [['allergy', 'Allergy'], ['condition', 'Condition'], ['note', 'Note']] }, { name: 'body', label: 'Detail', type: 'textarea' }, { name: 'alert', label: 'Show as alert to teachers', type: 'checkbox' }], button: 'Save' },
    cols: [{ key: 'learner', label: 'Learner' }, { key: 'kind', label: 'Warning' }] },
];
export const WelfareScreen = () => <RecordsScreen title="Health and conduct" sub="Clinic, allergies and incident records, with restricted access." sections={WELFARE} />;

const INVENTORY: Section[] = [
  { id: 'items', label: 'Stock', list: '/inventory/items', listKey: 'items',
    create: { path: '/inventory/items', fields: [{ name: 'name', label: 'Item' }, { name: 'unit', label: 'Unit', required: false }, { name: 'reorderLevel', label: 'Reorder at', type: 'number', required: false }], button: 'Add item' },
    cols: [{ key: 'name', label: 'Item' }, { key: 'onHand', label: 'On hand' }, { key: 'unit', label: 'Unit' }, { key: 'low', label: 'Low', kind: 'bool' }],
    actions: [{ label: '+10', path: () => '/inventory/moves', body: (r) => ({ itemId: r.id, qty: 10, reason: 'Stock received' }) }, { label: '−1', path: () => '/inventory/moves', body: (r) => ({ itemId: r.id, qty: -1, reason: 'Issued' }), when: (r) => r.onHand > 0 }] },
  { id: 'assets', label: 'Assets', list: '/inventory/assets', listKey: 'assets',
    create: { path: '/inventory/assets', fields: [{ name: 'tag', label: 'Tag' }, { name: 'name', label: 'Asset' }, { name: 'assignedTo', label: 'Assigned to', required: false }, { name: 'location', label: 'Location', required: false }], button: 'Register' },
    cols: [{ key: 'tag', label: 'Tag' }, { key: 'name', label: 'Asset' }, { key: 'assignedTo', label: 'With' }, { key: 'location', label: 'Where' }, { key: 'status', label: 'Status' }, { key: 'lastService', label: 'Last service' }] },
  { id: 'vendors', label: 'Vendors', list: '/inventory/vendors', listKey: 'vendors',
    create: { path: '/inventory/vendors', fields: [{ name: 'name', label: 'Vendor' }, { name: 'phone', label: 'Phone', required: false }], button: 'Add' },
    cols: [{ key: 'name', label: 'Vendor' }, { key: 'phone', label: 'Phone' }] },
  { id: 'purchases', label: 'Purchases', hint: 'A different owner than the requester must approve.', list: '/inventory/purchase-requests', listKey: 'requests',
    create: { path: '/inventory/purchase-requests', fields: [{ name: 'description', label: 'What' }, { name: 'qty', label: 'Quantity', type: 'number' }, { name: 'estCostMinor', label: 'Estimated cost (minor units)', type: 'number' }], button: 'Request' },
    cols: [{ key: 'description', label: 'What' }, { key: 'qty', label: 'Qty' }, { key: 'estCostMinor', label: 'Estimate', kind: 'money' }, { key: 'vendor', label: 'Vendor' }, { key: 'status', label: 'Status' }],
    actions: [{ label: 'Approve', path: (r) => `/inventory/purchase-requests/${r.id}/decide`, body: () => ({ decision: 'approve' }), when: (r) => r.status === 'pending' },
      { label: 'Reject', path: (r) => `/inventory/purchase-requests/${r.id}/decide`, body: () => ({ decision: 'reject' }), when: (r) => r.status === 'pending' },
      { label: 'Next step', path: (r) => `/inventory/purchase-requests/${r.id}/advance`, when: (r) => r.status === 'approved' || r.status === 'ordered' }] },
];
export const InventoryScreen = () => <RecordsScreen title="Inventory" sub="Stock, assets, vendors and purchase approvals." sections={INVENTORY} />;

const CERTS: Section[] = [
  { id: 'certs', label: 'Certificates', hint: 'Issued certificates cannot be edited. Anyone can check one by its code.', list: '/certificates', listKey: 'certificates',
    create: { path: '/certificates', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'kind', label: 'Kind', type: 'select', options: [['bonafide', 'Bonafide'], ['transfer', 'Transfer'], ['character', 'Character'], ['participation', 'Participation']] }, { name: 'detail', label: 'Activity (participation only)', required: false }], button: 'Issue' },
    cols: [{ key: 'number', label: 'Number' }, { key: 'kind', label: 'Kind' }, { key: 'learner', label: 'Learner' }, { key: 'code', label: 'Check code' }, { key: 'issuedAt', label: 'Issued', kind: 'time' }] },
  { id: 'clubs', label: 'Clubs and sports', list: '/activities/clubs', listKey: 'clubs',
    create: { path: '/activities/clubs', fields: [{ name: 'name', label: 'Name' }, { name: 'kind', label: 'Kind', type: 'select', options: [['club', 'Club'], ['sport', 'Sport']] }], button: 'Add' },
    cols: [{ key: 'name', label: 'Name' }, { key: 'kind', label: 'Kind' }, { key: 'members', label: 'Members' }] },
  { id: 'members', label: 'Join / achievements', list: '/activities/clubs', listKey: 'clubs',
    create: { path: '/activities/achievements', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'clubId', label: 'Club or sport', type: 'select', required: false, optionsFrom: { path: '/activities/clubs', key: 'clubs', value: 'id', label: 'name' } }, { name: 'title', label: 'Achievement' }, { name: 'achievedOn', label: 'Date', type: 'date' }], button: 'Record' },
    cols: [{ key: 'name', label: 'Name' }, { key: 'members', label: 'Members' }] },
];
export const CertificatesScreen = () => <RecordsScreen title="Certificates and activities" sub="Verifiable certificates, clubs, sports and achievements." sections={CERTS} />;

const userSel = { path: '/users', key: 'users', value: 'id', label: 'name' };
const BASE_OPTS: [string, string][] = [['owner', 'Owner (everything)'], ['registrar', 'Registrar'], ['teacher', 'Teacher'], ['finance', 'Finance']];
const ROLES: Section[] = [
  { id: 'roles', label: 'Custom roles', hint: 'A role is a named bundle of the base roles. People get it at their next sign-in. Nobody can change their own role, and the last owner cannot be removed.', list: '/roles', listKey: 'roles',
    create: { path: '/roles', fields: [{ name: 'name', label: 'Role name' }, { name: 'base', label: 'Grants', type: 'select', options: BASE_OPTS, asList: 'baseRoles' }, { name: 'description', label: 'What it is for', required: false }], button: 'Create role' },
    cols: [{ key: 'name', label: 'Role' }, { key: 'baseRoles', label: 'Grants' }, { key: 'description', label: 'About' }, { key: 'members', label: 'People' }] },
  { id: 'assign', label: 'Give a role', list: '/roles', listKey: 'roles',
    create: { path: '/roles/assign', fields: [{ name: 'userId', label: 'Person', type: 'select', optionsFrom: userSel }, { name: 'roleId', label: 'Role', type: 'select', optionsFrom: { path: '/roles', key: 'roles', value: 'id', label: 'name' } }], button: 'Assign' },
    cols: [{ key: 'name', label: 'Role' }, { key: 'members', label: 'People' }] },
];
export const RolesScreen = () => <RecordsScreen title="Roles and access" sub="Who can do what. Every change is recorded in the audit log." sections={ROLES} />;

const CAMPUS: Section[] = [
  { id: 'overview', label: 'Campuses', list: '/campuses/overview', listKey: 'campuses',
    create: { path: '/campuses', fields: [{ name: 'name', label: 'New campus' }], button: 'Add campus' },
    cols: [{ key: 'name', label: 'Campus' }, { key: 'learners', label: 'Learners' }, { key: 'classes', label: 'Classes' }, { key: 'staff', label: 'Staff' }] },
  { id: 'departments', label: 'Departments', list: '/departments', listKey: 'departments',
    create: { path: '/departments', fields: [{ name: 'name', label: 'Department' }, { name: 'campusId', label: 'Campus', type: 'select', required: false, optionsFrom: { path: '/campuses', key: 'campuses', value: 'id', label: 'name' } }], button: 'Add' },
    cols: [{ key: 'name', label: 'Department' }, { key: 'campus', label: 'Campus' }] },
  { id: 'staff', label: 'Limit a person to a campus', hint: 'Campus administrators see only their campus’s learners and classes.', list: '/campuses', listKey: 'campuses',
    create: { path: '/campuses/assign-user', fields: [{ name: 'userId', label: 'Person', type: 'select', optionsFrom: userSel }, { name: 'campusId', label: 'Campus', type: 'select', optionsFrom: { path: '/campuses', key: 'campuses', value: 'id', label: 'name' } }], button: 'Limit' },
    cols: [{ key: 'name', label: 'Campus' }] },
  { id: 'transfer', label: 'Transfer a learner', list: '/campuses', listKey: 'campuses',
    create: { path: '/campuses/transfer', fields: [{ name: 'learnerId', label: 'Learner', type: 'select', optionsFrom: learnerSel }, { name: 'toCampusId', label: 'To campus', type: 'select', optionsFrom: { path: '/campuses', key: 'campuses', value: 'id', label: 'name' } }, { name: 'reason', label: 'Reason', required: false }], button: 'Transfer' },
    cols: [{ key: 'name', label: 'Campus' }] },
];
export const CampusScreen = () => <RecordsScreen title="Campuses" sub="Campuses and departments, scoped views and transfers." sections={CAMPUS} />;
