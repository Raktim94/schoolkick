import { ME_KEY, clearOfflineData, flushDrafts, pendingDrafts, prefetchRosters, useInstall, useOnline } from './offline';
import { t, useLocale, setLocale, LOCALES } from './i18n';
import type { Locale } from './i18n';
import { Fragment, lazy, Suspense, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { api } from './api';
import type { Me, Role } from './api';
import { Link, navigate, usePath } from './router';
import { RiSearchLine, RiMoonLine, RiSunLine, RiComputerLine, RiLogoutBoxRLine, RiExchangeLine } from '@remixicon/react';
import { SegmentedControl, SegmentedControlItem } from '@/components/base/segmented-control/segmented-control';
import { Avatar } from '@/components/base/avatar/avatar';
import { CommandPalette, CommandPaletteItem, CommandPaletteSection } from '@/components/base/command-palette/command-palette';
import { Empty, Loading, PageHead, Status, useAction, useLoadFailed, useTheme, who } from './ui';
import type { Theme } from './ui';

// Each screen is its own chunk, so the first paint only loads the shell.
const Audit = lazy(() => import('./Admin').then((m) => ({ default: m.Audit })));
const Classes = lazy(() => import('./Admin').then((m) => ({ default: m.Classes })));
const Learners = lazy(() => import('./Admin').then((m) => ({ default: m.Learners })));
const People = lazy(() => import('./Admin').then((m) => ({ default: m.People })));
const AcademicYears = lazy(() => import('./Academic').then((m) => ({ default: m.AcademicYears })));
const LearnerHome = lazy(() => import('./LearnerHome').then((m) => ({ default: m.LearnerHome })));
const TransportScreen = lazy(() => import('./Operations').then((m) => ({ default: m.TransportScreen })));
const LibraryScreen = lazy(() => import('./Operations').then((m) => ({ default: m.LibraryScreen })));
const HostelScreen = lazy(() => import('./Operations').then((m) => ({ default: m.HostelScreen })));
const WelfareScreen = lazy(() => import('./Operations').then((m) => ({ default: m.WelfareScreen })));
const InventoryScreen = lazy(() => import('./Operations').then((m) => ({ default: m.InventoryScreen })));
const CertificatesScreen = lazy(() => import('./Operations').then((m) => ({ default: m.CertificatesScreen })));
const ImportCentreScreen = lazy(() => import('./ImportCentre').then((m) => ({ default: m.ImportCentreScreen })));
const IntegrationsScreen = lazy(() => import('./Integrations').then((m) => ({ default: m.IntegrationsScreen })));
const RolesScreen = lazy(() => import('./Operations').then((m) => ({ default: m.RolesScreen })));
const CampusScreen = lazy(() => import('./Operations').then((m) => ({ default: m.CampusScreen })));
const PayrollScreen = lazy(() => import('./Operations').then((m) => ({ default: m.PayrollScreen })));
const FacultyScreen = lazy(() => import('./Operations').then((m) => ({ default: m.FacultyScreen })));
const PlacementsScreen = lazy(() => import('./Operations').then((m) => ({ default: m.PlacementsScreen })));
const DataRightsScreen = lazy(() => import('./DataRights').then((m) => ({ default: m.DataRightsScreen })));
const ReportsScreen = lazy(() => import('./Reports').then((m) => ({ default: m.ReportsScreen })));
const CollegeScreen = lazy(() => import('./College').then((m) => ({ default: m.CollegeScreen })));
const TranscriptScreen = lazy(() => import('./College').then((m) => ({ default: m.TranscriptScreen })));
const ExamSchedule = lazy(() => import('./ExamSchedule').then((m) => ({ default: m.ExamSchedule })));
const GateScreen = lazy(() => import('./Gate').then((m) => ({ default: m.GateScreen })));
const GuardianGate = lazy(() => import('./Gate').then((m) => ({ default: m.GuardianGate })));
const GuardianHomework = lazy(() => import('./Homework').then((m) => ({ default: m.GuardianHomework })));
const GuardianNotices = lazy(() => import('./Homework').then((m) => ({ default: m.GuardianNotices })));
const HomeworkScreen = lazy(() => import('./Homework').then((m) => ({ default: m.HomeworkScreen })));
const NoticesScreen = lazy(() => import('./Homework').then((m) => ({ default: m.NoticesScreen })));
const EventsScreen = lazy(() => import('./Talk').then((m) => ({ default: m.EventsScreen })));
const ConversationsScreen = lazy(() => import('./Talk').then((m) => ({ default: m.ConversationsScreen })));
const LeaveScreen = lazy(() => import('./Staff').then((m) => ({ default: m.LeaveScreen })));
const StaffScreen = lazy(() => import('./Staff').then((m) => ({ default: m.StaffScreen })));
const Learner360 = lazy(() => import('./Learner').then((m) => ({ default: m.Learner360 })));
const TimetableScreen = lazy(() => import('./Timetable').then((m) => ({ default: m.TimetableScreen })));
const AdmissionsScreen = lazy(() => import('./Admissions').then((m) => ({ default: m.AdmissionsScreen })));
const FeePlansScreen = lazy(() => import('./FeePlans').then((m) => ({ default: m.FeePlansScreen })));
const DataSafety = lazy(() => import('./Care').then((m) => ({ default: m.DataSafety })));
const HouseholdScreen = lazy(() => import('./Care').then((m) => ({ default: m.HouseholdScreen })));
const NotificationsScreen = lazy(() => import('./Care').then((m) => ({ default: m.NotificationsScreen })));
const Marks = lazy(() => import('./Marks').then((m) => ({ default: m.Marks })));
const MarkSheet = lazy(() => import('./Marks').then((m) => ({ default: m.MarkSheet })));
const ReportCards = lazy(() => import('./Marks').then((m) => ({ default: m.ReportCards })));
const FamilyResults = lazy(() => import('./Marks').then((m) => ({ default: m.FamilyResults })));
const Attendance = lazy(() => import('./Attendance').then((m) => ({ default: m.Attendance })));
const Today = lazy(() => import('./Attendance').then((m) => ({ default: m.Today })));
const GuardianExams = lazy(() => import('./Exams').then((m) => ({ default: m.GuardianExams })));
const HallTicket = lazy(() => import('./Exams').then((m) => ({ default: m.HallTicket })));
const StaffExams = lazy(() => import('./Exams').then((m) => ({ default: m.StaffExams })));
const Checkout = lazy(() => import('./Fees').then((m) => ({ default: m.Checkout })));
const GuardianFees = lazy(() => import('./Fees').then((m) => ({ default: m.GuardianFees })));
const Receipt = lazy(() => import('./Fees').then((m) => ({ default: m.Receipt })));
const Reconciliation = lazy(() => import('./Fees').then((m) => ({ default: m.Reconciliation })));
const Refunds = lazy(() => import('./Fees').then((m) => ({ default: m.Refunds })));
const StaffFees = lazy(() => import('./Fees').then((m) => ({ default: m.StaffFees })));
const Guardian = lazy(() => import('./Guardian').then((m) => ({ default: m.Guardian })));
const StaffBrief = lazy(() => import('./Dashboard').then((m) => ({ default: m.StaffBrief })));
const Overview = lazy(() => import('./Overview').then((m) => ({ default: m.Overview })));
const PlaybooksScreen = lazy(() => import('./Playbooks').then((m) => ({ default: m.PlaybooksScreen })));
const SetupScreen = lazy(() => import('./Setup').then((m) => ({ default: m.SetupScreen })));
const Security = lazy(() => import('./Security').then((m) => ({ default: m.Security })));

const Logo = ({ size = 28 }: { size?: number }) => <img className="app-mark" src="/app/icon-192.png" width={size} height={size} alt="" />;
const ICONS: Record<string, string> = {
  overview: 'M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z',
  classes: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Zm2 14h13M8 7h7',
  learners: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0m1-9a3 3 0 1 0 0-6m3 15a5 5 0 0 0-3-4.6',
  audit: 'M6 3h9l4 4v14H6V3Zm8 0v5h5M9 13h7M9 17h7',
  fees: 'M3 7h18v12H3V7Zm0 4h18M7 15h4M7 3l-.01 4M17 3v4',
  recon: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5',
  exams: 'M6 3h9l4 4v14H6V3Zm8 0v5h5M9 12h7M9 16h5',
  refunds: 'M4 8h13a3 3 0 0 1 0 6H8m-4-6 3-3M4 8l3 3M20 18H7',
  marks: 'M6 3h9l4 4v14H6V3Zm8 0v5h5M9 13l2 2 4-4',
  timetable: 'M4 6h16M4 12h16M4 18h16M9 4v16',
  years: 'M5 5h14v15H5V5Zm0 5h14M9 3v4m6-4v4M8 14h3',
  today: 'M5 5h14v15H5V5Zm0 5h14M9 3v4m6-4v4',
  admissions: 'M12 5v14M5 12h14M4 4h16v16H4V4Z',
  household: 'M4 11 12 4l8 7v9H4v-9Zm6 9v-5h4v5',
  staff: 'M4 8h16v11H4V8Zm5 0V5h6v3M4 13h16',
  gate: 'M5 21V4h14v17M9 21v-6h6v6M9 8h6',
  notices: 'M4 10v4h3l7 4V6l-7 4H4Zm13-1a4 4 0 0 1 0 6',
  messages: 'M4 5h16v11H9l-5 4V5Z',
  leave: 'M5 5h14v15H5V5Zm0 5h14M9 15l2 2 4-4',
  reports: 'M5 20V10m5 10V4m5 16v-7m5 7H3',
  college: 'M2 9l10-5 10 5-10 5L2 9Zm5 3v5c0 1.5 2.5 3 5 3s5-1.5 5-3v-5',
  homework: 'M5 4h11l3 3v13H5V4Zm4 7h6M9 15h6',
  events: 'M5 5h14v15H5V5Zm0 5h14M9 3v4m6-4v4M12 12.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1.1-2 1.1.4-2.2-1.6-1.5 2.2-.3 1-2Z',
  talk: 'M4 5h12v8H9l-3 3v-3H4V5Zm8 11h4l3 3v-3h1V9h-3',
  setup: 'M5 12l4 4L19 6M4 4h16v16H4V4Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};
const Icon = ({ name }: { name: string }) => <svg className="ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  // The last known profile is kept on the device so a reload while offline still opens the app. It is only a display copy:
  // every request is still authorised by the server, and sign-out clears it.
  const refresh = () => api<{ me: Me | null }>('GET', '/session').then((r) => { try { if (r.me) localStorage.setItem(ME_KEY, JSON.stringify(r.me)); else localStorage.removeItem(ME_KEY); } catch { /* ignore */ } setMe(r.me); }, (e: { code?: string }) => {
    if (e?.code === 'offline') { try { const c = localStorage.getItem(ME_KEY); if (c) { setMe(JSON.parse(c) as Me); return; } } catch { /* ignore */ } }
    setMe(null);
  });
  useEffect(() => { refresh(); }, []);
  useTheme();
  if (me === undefined) return <main className="center"><Loading /></main>;
  return me ? <Shell me={me} refresh={refresh} onSignOut={() => { setMe(null); navigate('/', true); }} /> : <Auth onAuthed={refresh} />;
}

const ROLE_LABEL: Record<Role, string> = { owner: 'Administrator', registrar: 'Registrar', teacher: 'Teacher', finance: 'Finance', guardian: 'Parent or guardian', learner: 'Learner' };
const ORDER: Role[] = ['owner', 'registrar', 'teacher', 'guardian', 'finance', 'learner'];
type Item = { to: string; label: string; icon: string };
// The sidebar groups its links so a long menu stays scannable. A link not listed here lands in "More".
const GROUPS: [string, string[]][] = [
  ['Today', ['/', '/playbooks', '/setup']],
  ['People', ['/learners', '/classes', '/household', '/staff', '/admissions', '/people']],
  ['Teaching', ['/timetable', '/marks', '/homework', '/exams', '/exam-schedule', '/college', '/transcripts', '/report-cards', '/years']],
  ['Money', ['/fees', '/fee-plans', '/reconciliation', '/refunds']],
  ['School life', ['/notices', '/events', '/talk', '/messages', '/gate', '/transport', '/library', '/hostel', '/inventory', '/certificates', '/welfare']],
  ['Admin', ['/reports', '/leave', '/audit', '/data-safety', '/data-rights', '/imports', '/integrations', '/roles', '/campuses', '/payroll', '/faculty', '/placements']],
];
const groupItems = (list: Item[]) => {
  const out = GROUPS.map(([name, paths]) => ({ name, items: list.filter((i) => paths.includes(i.to)) })).filter((g) => g.items.length);
  const rest = list.filter((i) => !GROUPS.some(([, paths]) => paths.includes(i.to)));
  return rest.length ? [...out, { name: 'More', items: rest }] : out;
};

function navFor(role: Role): Item[] {
  if (role === 'owner' || role === 'registrar') return [
    { to: '/', label: 'Overview', icon: 'overview' }, { to: '/playbooks', label: 'Playbooks', icon: 'leave' }, { to: '/learners', label: 'Learners', icon: 'learners' }, { to: '/setup', label: 'Set up', icon: 'setup' }, { to: '/classes', label: 'Classes', icon: 'classes' },
    { to: '/fees', label: 'Fees', icon: 'fees' }, { to: '/exams', label: 'Exams', icon: 'exams' }, { to: '/people', label: 'People', icon: 'people' }, { to: '/years', label: 'Years', icon: 'years' }, { to: '/timetable', label: 'Timetable', icon: 'timetable' }, { to: '/admissions', label: 'Admissions', icon: 'admissions' }, { to: '/fee-plans', label: 'Fee plans', icon: 'fees' }, { to: '/household', label: 'Households', icon: 'household' }, { to: '/messages', label: 'Messages', icon: 'messages' }, { to: '/homework', label: 'Homework', icon: 'homework' }, { to: '/notices', label: 'Notices', icon: 'notices' }, { to: '/gate', label: 'Gate', icon: 'gate' }, { to: '/exam-schedule', label: 'Exam schedule', icon: 'exams' }, { to: '/reports', label: 'Reports', icon: 'reports' }, { to: '/college', label: 'College', icon: 'college' }, { to: '/transcripts', label: 'Transcripts', icon: 'exams' }, { to: '/staff', label: 'Staff', icon: 'staff' }, { to: '/leave', label: 'Leave', icon: 'leave' }, { to: '/marks', label: 'Marks', icon: 'marks' }, { to: '/report-cards', label: 'Report cards', icon: 'exams' }, { to: '/events', label: 'Events', icon: 'events' }, { to: '/talk', label: 'Conversations', icon: 'talk' }, { to: '/transport', label: 'Transport', icon: 'gate' }, { to: '/library', label: 'Library', icon: 'homework' }, { to: '/hostel', label: 'Hostel', icon: 'household' }, { to: '/welfare', label: 'Health and conduct', icon: 'staff' }, { to: '/inventory', label: 'Inventory', icon: 'people' }, { to: '/certificates', label: 'Certificates', icon: 'exams' }, { to: '/imports', label: 'Import centre', icon: 'people' }, { to: '/campuses', label: 'Campuses', icon: 'classes' }, { to: '/faculty', label: 'Faculty', icon: 'staff' }, { to: '/placements', label: 'Placements', icon: 'college' }, { to: '/integrations', label: 'Website and API', icon: 'messages' },
    ...(role === 'owner' ? [{ to: '/roles', label: 'Roles and access', icon: 'audit' }, { to: '/payroll', label: 'Payroll', icon: 'fees' }, { to: '/reconciliation', label: 'Reconcile', icon: 'recon' }, { to: '/refunds', label: 'Refunds', icon: 'refunds' }, { to: '/audit', label: 'Audit log', icon: 'audit' }, { to: '/data-safety', label: 'Data safety', icon: 'audit' }, { to: '/data-rights', label: 'Data rights', icon: 'audit' }] : []),
    ...(role === 'registrar' ? [{ to: '/data-rights', label: 'Data rights', icon: 'audit' }] : []),
  ];
  if (role === 'finance') return [{ to: '/', label: 'Fees', icon: 'fees' }, { to: '/playbooks', label: 'Playbooks', icon: 'leave' }, { to: '/reconciliation', label: 'Reconcile', icon: 'recon' }, { to: '/refunds', label: 'Refunds', icon: 'refunds' }, { to: '/fee-plans', label: 'Fee plans', icon: 'fees' }, { to: '/messages', label: 'Messages', icon: 'messages' }, { to: '/reports', label: 'Reports', icon: 'reports' }, { to: '/leave', label: 'Leave', icon: 'leave' }, { to: '/payroll', label: 'Payroll', icon: 'fees' }];
  if (role === 'learner') return [{ to: '/', label: 'Home', icon: 'today' }];
  if (role === 'guardian') return [{ to: '/', label: 'Today', icon: 'today' }, { to: '/fees', label: 'Fees', icon: 'fees' }, { to: '/exams', label: 'Exams', icon: 'exams' }, { to: '/report-cards', label: 'Report cards', icon: 'marks' }, { to: '/homework', label: 'Homework', icon: 'homework' }, { to: '/notices', label: 'Notices', icon: 'notices' }, { to: '/gate', label: 'Gate', icon: 'gate' }, { to: '/events', label: 'Events', icon: 'events' }, { to: '/talk', label: 'Conversations', icon: 'talk' }];
  return [{ to: '/', label: 'Today', icon: 'today' }, { to: '/timetable', label: 'Timetable', icon: 'timetable' }, { to: '/marks', label: 'Marks', icon: 'marks' }, { to: '/homework', label: 'Homework', icon: 'homework' }, { to: '/college', label: 'College', icon: 'college' }, { to: '/notices', label: 'Notices', icon: 'notices' }, { to: '/leave', label: 'Leave', icon: 'leave' }, { to: '/events', label: 'Events', icon: 'events' }, { to: '/talk', label: 'Conversations', icon: 'talk' }];
}

function Shell({ me, onSignOut, refresh }: { me: Me; onSignOut: () => void; refresh: () => void }) {
  const lang = useLocale();
  const roles = ORDER.filter((r) => me.roles.includes(r));
  const [active, setActive] = useState<Role>(() => { try { const s = localStorage.getItem('schoolkick:role') as Role; return roles.includes(s) ? s : roles[0]; } catch { return roles[0]; } });
  who.name = me.name;
  const [theme, setTheme] = useTheme();
  const [palette, setPalette] = useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('schoolkick:nav') ?? '{}'); } catch { return {}; } });
  const fold = (name: string, open: boolean) => setFolds((f) => { const n = { ...f, [name]: open }; try { localStorage.setItem('schoolkick:nav', JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const path = usePath();
  const items = navFor(active);
  const moreActive = items.slice(3).some((i) => i.to === '/' ? path === '/' : path.startsWith(i.to));
  const out = async () => { await api('POST', '/auth/logout').catch(() => {}); clearOfflineData(); onSignOut(); };
  const online = useOnline();
  const install = useInstall();
  const loadFailed = useLoadFailed();
  const [pageKey, setPageKey] = useState(0);
  useEffect(() => { if (me.roles.some((r) => r === 'teacher' || r === 'owner' || r === 'registrar')) void prefetchRosters(); }, [me.roles]);
  const [conflicts, setConflicts] = useState(0);
  useEffect(() => { const f = (e: Event) => setConflicts((e as CustomEvent<number>).detail); addEventListener('sk:conflicts', f); return () => removeEventListener('sk:conflicts', f); }, []);
  const [queued, setQueued] = useState(() => pendingDrafts().length);
  useEffect(() => {
    const sync = () => { void flushDrafts().then(() => setQueued(pendingDrafts().length)); };
    if (navigator.onLine) sync();
    addEventListener('online', sync); const tick = setInterval(() => setQueued(pendingDrafts().length), 3000);
    return () => { removeEventListener('online', sync); clearInterval(tick); };
  }, []);
  const switchRole = (r: Role) => { setActive(r); try { localStorage.setItem('schoolkick:role', r); } catch { /* ignore */ } navigate('/'); };
  const hallId = /^\/hall-ticket\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const payId = /^\/pay\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const receiptId = /^\/receipts\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const asmId = /^\/marks\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const learnerId = /^\/learners\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const classId = /^\/classes\/([0-9a-f-]{36})$/.exec(path)?.[1];

  const onSignOutOrRefresh = () => { refresh(); };
  let page: ReactNode, title = 'Not found';
  const staff = active === 'owner' || active === 'registrar';
  if (path === '/security' || me.mfaSetupRequired) { page = <Security mfaEnabled={!!me.mfaEnabled} setupRequired={!!me.mfaSetupRequired} onChanged={onSignOutOrRefresh} />; title = 'Security'; }
  else if (path === '/') {
    page = staff ? <Overview canAudit={active === 'owner'} /> : active === 'learner' ? <LearnerHome /> : active === 'teacher' ? <Today /> : active === 'guardian' ? <Guardian /> : <><PageHead title="Finance" sub="Collections, overdue fees and decisions waiting." /><StaffBrief role="finance" /><StaffFees canEdit currency={me.currency} head={false} /></>;
    title = items[0].label;
  } else if (path === '/fees' && active === 'guardian') { page = <GuardianFees />; title = 'Fees'; }
  else if (path === '/fees' && staff) { page = <StaffFees canEdit={active === 'owner'} currency={me.currency} />; title = 'Fees'; }
  else if (path === '/exams' && active === 'guardian') { page = <GuardianExams />; title = 'Exams'; }
  else if (path === '/exams' && staff) { page = <StaffExams currency={me.currency} />; title = 'Exams'; }
  else if (path === '/refunds' && (active === 'owner' || active === 'finance')) { page = <Refunds canDecide={active === 'owner'} />; title = 'Refunds'; }
  else if (hallId && active === 'guardian') { page = <HallTicket key={hallId} id={hallId} />; title = 'Hall ticket'; }
  else if (path === '/reconciliation' && (active === 'owner' || active === 'finance')) { page = <Reconciliation />; title = 'Reconciliation'; }
  else if (payId && active === 'guardian') { page = <Checkout key={payId} id={payId} />; title = 'Payment'; }
  else if (receiptId && active !== 'teacher') { page = <Receipt key={receiptId} id={receiptId} />; title = 'Receipt'; }
  else if (classId && (staff || active === 'teacher')) { page = <Attendance key={classId} classId={classId} back={staff ? '/classes' : '/'} />; title = 'Attendance'; }
  else if (learnerId && (staff || active === 'teacher')) { page = <Learner360 key={learnerId} id={learnerId} staff={staff} />; title = 'Learner'; }
  else if (staff && path === '/classes') { page = <Classes />; title = 'Classes'; }
  else if (staff && path === '/learners') { page = <Learners />; title = 'Learners'; }
  else if (staff && path === '/people') { page = <People canAdd={active === 'owner'} />; title = 'People'; }
  else if (asmId && (staff || active === 'teacher')) { page = <MarkSheet key={asmId} id={asmId} staff={staff} canApprove={staff} />; title = 'Marks'; }
  else if (path === '/marks' && (staff || active === 'teacher')) { page = <Marks staff={staff} />; title = 'Marks'; }
  else if (staff && path === '/report-cards') { page = <ReportCards />; title = 'Report cards'; }
  else if (active === 'guardian' && path === '/report-cards') { page = <FamilyResults />; title = 'Report cards'; }
  else if (path === '/timetable' && (staff || active === 'teacher')) { page = <TimetableScreen staff={staff} />; title = 'Timetable'; }
  else if (staff && path === '/admissions') { page = <AdmissionsScreen />; title = 'Admissions'; }
  else if (path === '/fee-plans' && (staff || active === 'finance')) { page = <FeePlansScreen currency={me.currency} canApprove={active === 'owner'} canEdit={active === 'owner' || active === 'finance'} />; title = 'Fee plans'; }
  else if (staff && path === '/household') { page = <HouseholdScreen />; title = 'Households'; }
  else if (path === '/messages' && (staff || active === 'finance')) { page = <NotificationsScreen />; title = 'Messages'; }
  else if ((active === 'owner' || active === 'registrar') && path === '/data-rights') { page = <DataRightsScreen owner={active === 'owner'} />; title = 'Data rights'; }
  else if (staff && path === '/transport') { page = <TransportScreen />; title = 'Transport'; }
  else if (staff && path === '/hostel') { page = <HostelScreen />; title = 'Hostel'; }
  else if (staff && path === '/welfare') { page = <WelfareScreen />; title = 'Health and conduct'; }
  else if (staff && path === '/inventory') { page = <InventoryScreen />; title = 'Inventory'; }
  else if (staff && path === '/certificates') { page = <CertificatesScreen />; title = 'Certificates'; }
  else if ((staff || active === 'finance') && path === '/playbooks') { page = <PlaybooksScreen />; title = 'Playbooks'; }
  else if (staff && path === '/setup') { page = <SetupScreen owner={active === 'owner'} />; title = 'Set up'; }
  else if (staff && path === '/imports') { page = <ImportCentreScreen owner={active === 'owner'} />; title = 'Import centre'; }
  else if (staff && path === '/integrations') { page = <IntegrationsScreen owner={active === 'owner'} />; title = 'Website and integrations'; }
  else if (active === 'owner' && path === '/roles') { page = <RolesScreen />; title = 'Roles and access'; }
  else if (staff && path === '/campuses') { page = <CampusScreen />; title = 'Campuses'; }
  else if ((active === 'owner' || active === 'finance') && path === '/payroll') { page = <PayrollScreen />; title = 'Payroll'; }
  else if (staff && path === '/faculty') { page = <FacultyScreen />; title = 'Faculty'; }
  else if (staff && path === '/placements') { page = <PlacementsScreen />; title = 'Placements'; }
  else if (staff && path === '/library') { page = <LibraryScreen />; title = 'Library'; }
  else if (active === 'owner' && path === '/data-safety') { page = <DataSafety />; title = 'Data safety'; }
  else if (staff && path === '/staff') { page = <StaffScreen />; title = 'Staff'; }
  else if (path === '/leave' && active !== 'guardian') { page = <LeaveScreen hr={staff} />; title = 'Leave'; }
  else if (path === '/events' && active !== 'learner' && active !== 'finance') { page = <EventsScreen guardian={active === 'guardian'} canRoutes={staff} />; title = 'Events'; }
  else if (path === '/talk' && (active === 'guardian' || active === 'teacher' || staff)) { page = <ConversationsScreen guardian={active === 'guardian'} staff={staff} />; title = 'Conversations'; }
  else if (path === '/homework' && active === 'guardian') { page = <GuardianHomework />; title = 'Homework'; }
  else if (path === '/homework' && (staff || active === 'teacher')) { page = <HomeworkScreen />; title = 'Homework'; }
  else if (path === '/notices' && active === 'guardian') { page = <GuardianNotices />; title = 'Notices'; }
  else if (path === '/notices' && (staff || active === 'teacher')) { page = <NoticesScreen staff={staff} />; title = 'Notices'; }
  else if (path === '/gate' && active === 'guardian') { page = <GuardianGate />; title = 'School gate'; }
  else if (path === '/gate' && staff) { page = <GateScreen />; title = 'Gate'; }
  else if (staff && path === '/exam-schedule') { page = <ExamSchedule />; title = 'Exam schedule'; }
  else if (path === '/college' && (staff || active === 'teacher')) { page = <CollegeScreen staff={staff} />; title = 'College'; }
  else if (staff && path === '/transcripts') { page = <TranscriptScreen />; title = 'Transcripts'; }
  else if (path === '/reports' && (staff || active === 'finance')) { page = <ReportsScreen role={active} />; title = 'Reports'; }
  else if (staff && path === '/years') { page = <AcademicYears canDecide={active === 'owner'} />; title = 'Academic years'; }
  else if (active === 'owner' && path === '/audit') { page = <Audit />; title = 'Audit log'; }
  else page = <Empty title="This page does not exist" hint="Use the menu to find what you need."><p><Link className="btn" to="/">Go to the start</Link></p></Empty>;
  useEffect(() => { document.title = `${title} | ${me.institution}`; }, [title, me.institution]);

  const account = (
    <div className="account">
      {roles.length > 1 && <label>{t('Viewing as')}<select value={active} onChange={(e) => switchRole(e.target.value as Role)}>{roles.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}</select></label>}
      <div className="theme-ctl"><span id="theme-l">{t('Theme')}</span>
        <SegmentedControl aria-labelledby="theme-l" selectedKeys={[theme]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setTheme(String(v) as Theme); }} className="w-full">
          <SegmentedControlItem id="auto" className="flex-1">{t('System')}</SegmentedControlItem>
          <SegmentedControlItem id="light" className="flex-1">{t('Light')}</SegmentedControlItem>
          <SegmentedControlItem id="dark" className="flex-1">{t('Dark')}</SegmentedControlItem>
        </SegmentedControl></div>
      <p className="who-row"><Avatar size="md" color="blue" initials={me.name.trim().charAt(0).toUpperCase()} aria-hidden="true" /><span className="who"><b>{me.name}</b><span className="muted">{t(ROLE_LABEL[active])}</span></span></p>
      <label>{t('Language')}<select value={lang} onChange={(e) => setLocale(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.label}</option>)}</select></label>
      {install && <button className="btn secondary" onClick={() => void install()}>{t('Install app')}</button>}
      <Link className="btn secondary" to="/security">{t('Security')}</Link>
      <button className="btn secondary" onClick={out}>{t('Sign out')}</button>
    </div>
  );
  const links = (cls: string, list = items) => list.map((i) => {
    const on = i.to === '/' ? path === '/' : path.startsWith(i.to);
    return <li key={i.to}><Link to={i.to} className={cls} aria-current={on ? 'page' : undefined}><Icon name={i.icon} />{t(i.label)}</Link></li>;
  });

  return (
    <div className="shell">
      <a className="skip" href="#main">{t('Skip to content')}</a>
      <aside className="side">
        <p className="inst"><Logo /><b>{me.institution}</b></p>
        <button type="button" className="search-trigger" onClick={() => setPalette(true)}><RiSearchLine className="size-4" aria-hidden /><span>{t('Search')}</span><kbd aria-hidden="true">Ctrl K</kbd></button>
        <nav aria-label={t('Main')}>{items.length > 8
          ? groupItems(items).map((g, gi) => {
            // The first two groups start open, the rest folded away; the group holding the current page is always open. Choices are remembered.
            const here = g.items.some((i) => (i.to === '/' ? path === '/' : path.startsWith(i.to)));
            const isOpen = here || (folds[g.name] ?? gi < 2);
            return <div key={g.name} className="nav-group"><h2 className="nav-head"><button type="button" aria-expanded={isOpen} aria-controls={`ng-${gi}`} onClick={() => fold(g.name, !isOpen)}><span>{t(g.name)}</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={isOpen ? 'chev open' : 'chev'}><path d="m9 6 6 6-6 6" /></svg></button></h2>
              <ul className="nav" id={`ng-${gi}`} hidden={!isOpen}>{links('nav-link', g.items)}</ul></div>;
          })
          : <ul className="nav">{links('nav-link')}</ul>}</nav>
        {account}
      </aside>
      <header className="mtop">
        <span className="inst"><Logo size={24} /><b>{me.institution}</b></span>
        <span className="mtop-actions">
          <button type="button" className="icon-btn" onClick={() => setPalette(true)} aria-label={t('Search pages and actions')}><RiSearchLine className="size-5" aria-hidden /></button>
          <details className="menu"><summary>{t('Account')}</summary>{account}</details>
        </span>
      </header>
      <CommandPalette isOpen={palette} onOpenChange={setPalette} aria-label={t('Search pages and actions')} placeholder={t('Go to a page or run an action…')}
        onAction={(k) => { const id = String(k);
          if (id.startsWith('go:')) navigate(id.slice(3));
          else if (id.startsWith('theme:')) setTheme(id.slice(6) as Theme);
          else if (id.startsWith('role:')) switchRole(id.slice(5) as Role);
          else if (id === 'out') void out(); }}>
        <CommandPaletteSection title="Pages">{items.map((i) => <CommandPaletteItem key={i.to} id={`go:${i.to}`}>{t(i.label)}</CommandPaletteItem>)}</CommandPaletteSection>
        {roles.length > 1 && <CommandPaletteSection title="View as">{roles.filter((r) => r !== active).map((r) => <CommandPaletteItem key={r} id={`role:${r}`} icon={RiExchangeLine}>{t(ROLE_LABEL[r])}</CommandPaletteItem>)}</CommandPaletteSection>}
        <CommandPaletteSection title="Appearance">
          <CommandPaletteItem id="theme:light" icon={RiSunLine}>Light theme</CommandPaletteItem>
          <CommandPaletteItem id="theme:dark" icon={RiMoonLine}>Dark theme</CommandPaletteItem>
          <CommandPaletteItem id="theme:auto" icon={RiComputerLine}>Match system theme</CommandPaletteItem>
        </CommandPaletteSection>
        <CommandPaletteSection title="Account"><CommandPaletteItem id="out" icon={RiLogoutBoxRLine}>Sign out</CommandPaletteItem></CommandPaletteSection>
      </CommandPalette>
      {conflicts > 0 && <p className="offline-bar" role="alert">{t('{n} marks you saved offline replaced a different mark that was recorded in the meantime. They are saved as corrections with a reason; check the class history.', { n: conflicts })} <button className="btn secondary" onClick={() => setConflicts(0)}>{t('Dismiss')}</button></p>}
      {(!online || queued > 0) && <p className="offline-bar" role="status">{!online ? t('You are offline. Attendance you save is kept on this device and sent when you reconnect.') : t('{n} saved attendance sheets are waiting to be sent.', { n: queued })}</p>}
      <main id="main" tabIndex={-1}>
        {loadFailed && <p className="status error" role="alert"><b>{t('Problem. ')}</b>{t('Some of this page could not be loaded. Your data is safe.')} <button type="button" className="btn small secondary" onClick={() => setPageKey((k) => k + 1)}>{t('Try again')}</button></p>}
        <Suspense fallback={<Loading />}><Fragment key={pageKey}>{page}</Fragment></Suspense></main>
      <nav className="tabbar" aria-label={t('Main')}><ul>
        {links('tab', items.slice(0, 3))}
        {items.length > 3 && <li className="more-item"><details className="more-nav" key={path}>
          <summary className={`tab${moreActive ? ' more-active' : ''}`} aria-label={t('More pages')} aria-current={moreActive ? 'page' : undefined}><Icon name="more" /><span>{t('More')}</span></summary>
          <ul aria-label={t('More pages')}>{links('more-link', items.slice(3))}</ul>
        </details></li>}
      </ul></nav>
    </div>
  );
}

function Auth({ onAuthed }: { onAuthed: () => void }) {
  const lang = useLocale();
  const resetToken = new URLSearchParams(location.search).get('reset') ?? '';
  const [mode, setMode] = useState<'signin' | 'create' | 'forgot' | 'reset'>(resetToken ? 'reset' : 'signin');
  const [needCode, setNeedCode] = useState(false);
  const [choices, setChoices] = useState<{ id: string; name: string }[] | null>(null);
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const g = (n: string) => ((e.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement | null)?.value ?? '';
    act.run(async () => {
      if (mode === 'forgot') return (await api<{ message: string }>('POST', '/auth/password/forgot', { email: g('email') })).message;
      if (mode === 'reset') {
        await api('POST', '/auth/password/reset', { token: resetToken, password: g('password') });
        history.replaceState(null, '', '/app/'); setMode('signin');
        return 'Password changed. Sign in with the new password.';
      }
      if (mode === 'signin') {
        try { await api('POST', '/auth/login', { email: g('email'), password: g('password'), ...(needCode && { code: g('code') }), ...(choices && { institutionId: g('institutionId') }) }); }
        catch (err: any) { if (err.code === 'choose_institution') { setChoices(err.details.institutions); return 'Choose which institution to open.'; } if (err.code === 'mfa_required') { setNeedCode(true); return 'Enter the 6-digit code from your authenticator app, or a recovery code.'; } throw err; }
      } else await api('POST', '/tenants', { institution: g('institution'), name: g('name'), email: g('email'), password: g('password'), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      onAuthed();
    });
  };
  const heading = { signin: 'Sign in', create: 'Set up your institution', forgot: 'Reset your password', reset: 'Choose a new password' }[mode];
  const heading_t = t(heading);
  return (
    <main className="auth" id="main">
      <p className="inst"><Logo /><b>SchoolKick</b></p>
      <form className="auth-card" onSubmit={submit} aria-labelledby="auth-h">
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'on' : ''} onClick={() => { setMode('signin'); act.clear(); }}>{t('Sign in')}</button>
          <button type="button" role="tab" aria-selected={mode === 'create'} className={mode === 'create' ? 'on' : ''} onClick={() => { setMode('create'); act.clear(); }}>{t('Create institution')}</button>
        </div>
        <h1 id="auth-h">{heading_t}</h1>
        {mode === 'create' && <><label>{t('Institution name')}<input name="institution" required minLength={2} maxLength={120} autoComplete="organization" /></label><label>{t('Your name')}<input name="name" required minLength={2} autoComplete="name" /></label></>}
        {mode !== 'reset' && <label>{t('Email')}<input name="email" type="email" required autoComplete="email" /></label>}
        {mode !== 'forgot' && <label>{t(mode === 'reset' ? 'New password' : 'Password')}{mode !== 'signin' && t(' (at least 10 characters)')}<input name="password" type="password" required minLength={mode === 'signin' ? 1 : 10} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} /></label>}
        {mode === 'signin' && choices && <label>Institution<select name="institutionId" required>{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        {mode === 'signin' && needCode && <label>Code<input name="code" required inputMode="numeric" autoComplete="one-time-code" autoFocus /></label>}
        {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
        <button className="btn" disabled={act.busy}>{act.busy ? t('Please wait…') : t({ signin: 'Sign in', create: 'Create institution', forgot: 'Email me a reset link', reset: 'Change password' }[mode])}</button>
        {mode === 'signin' && <button type="button" className="link" onClick={() => { setMode('forgot'); act.clear(); }}>{t('Forgot your password?')}</button>}
        {(mode === 'forgot' || mode === 'reset') && <button type="button" className="link" onClick={() => { setMode('signin'); act.clear(); }}>{t('Back to sign in')}</button>}
      </form>
      <p className="muted"><a href="/">{t('About SchoolKick')}</a> · <a href="/docs">{t('Documentation')}</a> · <a href="/license">AGPL-3.0</a></p>
      <p className="muted"><label className="lang-pick">{t('Language')} <select value={lang} onChange={(e) => setLocale(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.label}</option>)}</select></label></p>
      <p className="muted">Early release: review the security notes and your local privacy rules before using real learner data.</p>
    </main>
  );
}
