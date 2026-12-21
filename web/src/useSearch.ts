import { useEffect, useState } from 'react';
import { api } from './api';

export type Hit = { id: string; title: string; subtitle?: string; matched: string; to: string };
export type Group = { type: 'learner' | 'staff' | 'invoice'; items: Hit[] };

/**
 * Record search for the command palette. Waits 200 ms after the last keystroke, cancels the request it replaces so a slow answer can never
 * overwrite a newer one, and does nothing below two characters. The server decides what this person may find.
 */
export function useRecordSearch(query: string, enabled: boolean) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  useEffect(() => {
    const q = query.trim();
    if (!enabled || q.length < 2) { setGroups([]); setState('idle'); return; }
    const ctl = new AbortController();
    setState('loading');
    const timer = setTimeout(() => {
      api<{ groups: Group[] }>('GET', `/search?q=${encodeURIComponent(q)}`, undefined, undefined, ctl.signal)
        .then((r) => { setGroups(r.groups); setState('idle'); })
        .catch((e) => { if (e?.name === 'AbortError') return; setGroups([]); setState('error'); });
    }, 200);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [query, enabled]);
  return { groups, state };
}
