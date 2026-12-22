/** The public demo: one fictional US school with published sign-ins. Only used when DEMO_MODE=1 (see main.ts). Never real data, reset every few hours. */
export const DEMO_PASSWORD = 'demo-schoolkick-2026';
export const DEMO_ACCOUNTS = [
  { role: 'Owner (principal)', email: 'owner@demo.schoolkick.example', name: 'Dana Whitfield' },
  { role: 'Teacher', email: 'teacher@demo.schoolkick.example', name: 'Taylor Brooks' },
  { role: 'Finance office', email: 'finance@demo.schoolkick.example', name: 'Fiona Reyes' },
  { role: 'Parent', email: 'parent@demo.schoolkick.example', name: 'Grace Carter' },
] as const;
