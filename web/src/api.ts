import { saved } from './unsaved';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: any;
  constructor(status: number, code: string, message: string, details?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Anything removed on the server comes back with `recycleId` and a name; the toast layer registers here to offer Undo for it. */
let onRecycled: ((what: string, recycleId: string) => void) | null = null;
export const setOnRecycled = (f: typeof onRecycled) => { onRecycled = f; };

/** JSON API client. The x-requested-with header is the CSRF guard the server requires on writes. */
export async function api<T = any>(method: string, path: string, body?: unknown, contentType = 'application/json', signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      signal,
      headers: { 'x-requested-with': 'schoolkick', ...(body === undefined ? {} : { 'content-type': contentType }) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') throw e;      // a superseded request, not an outage
    throw new ApiError(0, 'offline', 'No connection, so this was not saved. Keep this page open and try again when you are back online.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`, data?.error);
  if (method !== 'GET') saved();
  if (data && typeof data === 'object' && typeof (data as any).recycleId === 'string') onRecycled?.(String((data as any).recycled ?? ''), (data as any).recycleId);
  return data as T;
}

export type Role = 'owner' | 'registrar' | 'teacher' | 'finance' | 'guardian' | 'learner';
export type Me = { name: string; roles: Role[]; institution: string; timezone: string; currency: string; mfaEnabled?: boolean; mfaSetupRequired?: boolean };
