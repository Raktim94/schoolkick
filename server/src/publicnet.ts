/**
 * Outbound requests to an address a school typed in (webhooks): only public HTTPS hosts, checked again at the moment of
 * connecting, so a name that changes its answer between the check and the send cannot reach the server's own network.
 */
import { lookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { LookupFunction } from 'node:net';

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) blocked.addSubnet(net, bits, 'ipv4');
// IPv4 written inside IPv6 (::ffff:a.b.c.d) is matched against the IPv4 rules above by BlockList itself.
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net, bits, 'ipv6');
export const isPrivateAddress = (ip: string) => blocked.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

const publicOnly: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (err, found) => {
    const list = found as LookupAddress[];
    if (!err && (!list.length || list.some((a) => isPrivateAddress(a.address)))) err = new Error('That address is not allowed');
    if (err) return done(err, '', 4);
    if (options.all) (done as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    else done(null, list[0]!.address, list[0]!.family);
  });
};

/** POST without following redirects. Only the status is read. */
export const publicPost = (url: string, headers: Record<string, string>, body: string, timeoutMs = 5000) =>
  new Promise<{ ok: boolean; status: number }>((resolve, reject) => {
    const req = request(url, { method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) }, lookup: publicOnly, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      const status = res.statusCode ?? 0;
      res.destroy();
      resolve({ ok: status >= 200 && status < 300, status });
    });
    req.on('error', reject);
    req.end(body);
  });
