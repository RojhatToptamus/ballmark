// Download of a proposal's official document, guarded against server-side request forgery. Anyone may propose a
// claim, so the URL is untrusted: only https (http as well on a local validator), only public addresses (private ones
// only on a local validator), at most 3 redirects with every hop checked again, at most 10 MB and 15 s. The address
// check runs inside the socket's DNS lookup, so the address that is checked is the address that is connected to.
import http from "http";
import https from "https";
import dns from "dns";
import net from "net";
import { RequestError } from "./request-error.ts";

const BLOCKED = new net.BlockList();
// unspecified, private, CGNAT, loopback, link-local, IETF and documentation ranges, benchmarking, multicast, reserved
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) BLOCKED.addSubnet(a, p, "ipv4");
// unspecified, loopback, NAT64, discard, documentation, unique local (ULA), link-local, multicast. IPv4-mapped
// addresses are converted first: a ::ffff:0:0/96 rule would also match every plain IPv4 address in a BlockList.
for (const [a, p] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const)
  BLOCKED.addSubnet(a, p, "ipv6");

/** The IPv4 address inside an IPv4-mapped IPv6 address (::ffff:a.b.c.d or ::ffff:hhhh:hhhh), or the input. */
function unmapped(ip: string): string {
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (!hex) return ip;
  const [a, b] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}

/** True for an address on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const addr = unmapped(ip), family = net.isIP(addr);
  return family !== 0 && !BLOCKED.check(addr, family === 4 ? "ipv4" : "ipv6");
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;
function guardedLookup(allowPrivate: boolean) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, list: dns.LookupAddress[]) => {
      if (err) return callback(err, "");
      const bad = allowPrivate ? undefined : list.find((a) => !isPublicAddress(a.address));
      if (bad || !list.length) return callback(new RequestError(`documentUrl resolves to an address that is not public (${bad?.address ?? "none"})`), "");
      if (options.all) callback(null, list);
      else callback(null, list[0].address, list[0].family);
    });
  };
}

interface Hop { status: number; location?: string; contentType?: string | null; body?: Buffer }
function get(u: URL, allowPrivate: boolean, maxBytes: number, deadline: number): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    const fail = (e: Error) => reject(e instanceof RequestError ? e : new RequestError(`could not download the document: ${e.message}`, 502));
    const tooLarge = () => new RequestError(`the document is larger than ${maxBytes / (1024 * 1024)} MB`, 413);
    const req = lib.get(u, { lookup: guardedLookup(allowPrivate) as never, headers: { "user-agent": "ballmark-guardian" } }, (res) => {
      res.on("error", fail);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, location: res.headers.location }); }
      if (Number(res.headers["content-length"] ?? 0) > maxBytes) return res.destroy(tooLarge());
      const chunks: Buffer[] = [];
      let n = 0;
      res.on("data", (c: Buffer) => { n += c.length; if (n > maxBytes) res.destroy(tooLarge()); else chunks.push(c); });
      res.on("end", () => resolve({ status, contentType: res.headers["content-type"] ?? null, body: Buffer.concat(chunks) }));
    });
    const timer = setTimeout(() => req.destroy(new RequestError("could not download the document: timed out", 502)), Math.max(1, deadline - Date.now()));
    req.on("close", () => clearTimeout(timer));
    req.on("error", fail);
  });
}

export async function downloadDocument(url: string, opts: { allowPrivate: boolean; maxBytes: number; timeoutMs: number; maxRedirects?: number }): Promise<{ body: Buffer; contentType: string | null }> {
  const deadline = Date.now() + opts.timeoutMs, maxRedirects = opts.maxRedirects ?? 3;
  let u: URL;
  try { u = new URL(url); } catch { throw new RequestError("documentUrl is not a valid URL"); }
  for (let hop = 0; ; hop++) {
    if (u.protocol !== "https:" && !(opts.allowPrivate && u.protocol === "http:"))
      throw new RequestError(opts.allowPrivate ? "documentUrl must be an http or https URL" : "documentUrl must be an https URL");
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && !opts.allowPrivate && !isPublicAddress(host)) throw new RequestError(`documentUrl points to an address that is not public (${host})`);
    const r = await get(u, opts.allowPrivate, opts.maxBytes, deadline);
    if (r.status >= 300 && r.status < 400 && r.location) {
      if (hop >= maxRedirects) throw new RequestError(`could not download the document: more than ${maxRedirects} redirects`, 502);
      u = new URL(r.location, u);
      continue;
    }
    if (r.status !== 200 || !r.body) throw new RequestError(`could not download the document: HTTP ${r.status}`, 502);
    return { body: r.body, contentType: r.contentType ?? null };
  }
}
