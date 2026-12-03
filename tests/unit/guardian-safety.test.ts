// Abuse and request-forgery protections of the guardian API: faucet rules, document downloads, document headers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import { Keypair } from "@solana/web3.js";
import type { AddressInfo } from "net";
import { addressKey, Faucet, solGrant } from "../../src/guardian/faucet.ts";
import { downloadDocument, isPublicAddress } from "../../src/guardian/download.ts";
import { checkAdminToken, documentHeaders } from "../../src/guardian/api.ts";
import { FAUCET } from "../../src/config.ts";
import type { Chain } from "../../src/chain.ts";
import type { Deployment } from "../../src/deployment.ts";
import type { Store } from "../../src/guardian/store.ts";

const SOL = 1_000_000_000n;
const base = { local: false, drip: 20_000_000n, receivedBefore: false, walletLamports: 0n, adminLamports: 10n * SOL, solGrantsLastHour: 0, cfg: { solOnlyBelowLamports: 10_000_000n, adminReserveLamports: 3n * SOL, solPerHour: 25 } };

test("devnet SOL: once per wallet, only below 0.01 SOL, within the hourly cap, never below the admin reserve", () => {
  assert.deepEqual(solGrant(base), { lamports: 20_000_000n, skipped: null });
  assert.equal(solGrant({ ...base, receivedBefore: true }).skipped, "already_received");
  assert.equal(solGrant({ ...base, walletLamports: 10_000_000n }).skipped, "wallet_has_sol");
  assert.equal(solGrant({ ...base, solGrantsLastHour: 25 }).skipped, "hourly_cap");
  assert.equal(solGrant({ ...base, adminLamports: 3n * SOL + 19_999_999n }).skipped, "admin_reserve");
  assert.equal(solGrant({ ...base, adminLamports: 3n * SOL + 20_000_000n }).skipped, null);
  assert.deepEqual(solGrant({ ...base, local: true, receivedBefore: true, walletLamports: 5n * SOL }), { lamports: 20_000_000n, skipped: null }, "localnet airdrops without the rules");
  assert.equal(solGrant({ ...base, drip: 0n }).skipped, "disabled");
});

test("faucet limits: per wallet cooldown, per client address and in all, per rolling hour", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "faucet-")), mint = Keypair.generate().publicKey, now = Date.parse("2026-12-03T12:00:00Z");
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const grants = Array.from({ length: 5 }, (_, n) => ({ owner: Keypair.generate().publicKey.toBase58(), mint: mint.toBase58(), at: at(50 - n), usdc: "1", solLamports: "0", signatures: [], ip: "1.2.3.4" }));
  fs.writeFileSync(path.join(dir, "faucet.localnet.json"), JSON.stringify(grants));
  const f = new Faucet({} as Chain, { mint } as Deployment, Keypair.generate(), dir, {} as Store, { ...FAUCET, cooldownSeconds: 3600, perIpPerHour: 5, globalPerHour: 6 });
  const fresh = Keypair.generate().publicKey;
  assert.equal(f.waitSeconds(fresh, "1.2.3.4", now), 10 * 60, "the address used its 5 grants; the oldest leaves the hour in 10 minutes");
  assert.equal(f.waitSeconds(fresh, "5.6.7.8", now), 0, "another address is not affected");
  const repeat = new Keypair().publicKey;
  grants.push({ owner: repeat.toBase58(), mint: mint.toBase58(), at: at(1), usdc: "1", solLamports: "0", signatures: [], ip: "9.9.9.9" });
  fs.writeFileSync(path.join(dir, "faucet.localnet.json"), JSON.stringify(grants));
  const g = new Faucet({} as Chain, { mint } as Deployment, Keypair.generate(), dir, {} as Store, { ...FAUCET, cooldownSeconds: 3600, perIpPerHour: 5, globalPerHour: 6 });
  assert.equal(g.waitSeconds(repeat, "5.6.7.8", now), 59 * 60, "the wallet's own cooldown");
  assert.equal(g.waitSeconds(fresh, "5.6.7.8", now), 10 * 60, "six grants in the hour reach the overall limit");
  const off = new Faucet({} as Chain, { mint } as Deployment, Keypair.generate(), dir, {} as Store, { ...FAUCET, cooldownSeconds: 3600, perIpPerHour: 0, globalPerHour: 100 });
  assert.equal(off.waitSeconds(fresh, "1.2.3.4", now), 0, "perIpPerHour 0: no per-address limit, the overall limit still applies");
});

test("addresses that are not on the public internet are recognized", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "not-an-ip"])
    assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPublicAddress(ip), true, ip);
});

test("document downloads: https only off localnet, no private targets, at most 3 redirects, at most the size limit", async () => {
  const opts = { allowPrivate: false, maxBytes: 100, timeoutMs: 5_000 };
  await assert.rejects(downloadDocument("http://example.com/doc.pdf", opts), /must be an https URL/);
  await assert.rejects(downloadDocument("https://127.0.0.1/doc", opts), /not public \(127\.0\.0\.1\)/);
  await assert.rejects(downloadDocument("https://[::1]/doc", opts), /not public/);
  await assert.rejects(downloadDocument("https://localhost/doc", opts), /resolves to an address that is not public/);
  let hops = 0;
  const server = http.createServer((req, res) => {
    if (req.url === "/big") { res.writeHead(200); return res.end("x".repeat(200)); }
    if (req.url === "/doc") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("filing"); }
    hops++;
    res.writeHead(302, { location: req.url === "/r3" ? "/doc" : `/r${Number(req.url!.slice(2)) + 1}` });
    res.end();
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, local = { ...opts, allowPrivate: true };
  try {
    assert.deepEqual(await downloadDocument(`${url}/r1`, local).then((d) => d.body.toString()), "filing", "three redirects are followed");
    await assert.rejects(downloadDocument(`${url}/r0`, local), /more than 3 redirects/);
    await assert.rejects(downloadDocument(`${url}/big`, local), /larger than/);
    assert.ok(hops >= 7);
  } finally { server.close(); }
});

test("stored documents never run as a page in the app's origin", () => {
  assert.deepEqual(documentHeaders("c1", "application/pdf"), { "content-type": "application/pdf", "x-content-type-options": "nosniff", "content-disposition": "inline" });
  assert.deepEqual(documentHeaders("c1", "image/png"), { "content-type": "image/png", "x-content-type-options": "nosniff", "content-disposition": "inline", "content-security-policy": "sandbox" });
  assert.deepEqual(documentHeaders("c1", "text/html; charset=utf-8"), { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff", "content-disposition": 'attachment; filename="c1.html"', "content-security-policy": "sandbox" });
  assert.equal(documentHeaders("c1", "application/x-unknown")["content-disposition"], 'attachment; filename="c1.bin"');
});

test("the admin token: empty, short and placeholder tokens are refused", () => {
  for (const bad of [undefined, "", "short-token", "change-me-change-me-change-me-change-me", "a".repeat(40), "YOUR_TOKEN_0123456789abcdef0123456789"])
    assert.throws(() => checkAdminToken(bad), /ADMIN_TOKEN/, String(bad));
  const good = "3f9c1e7a5b2d4c6e8f0a1b3c5d7e9f2a4b6c8d0e1f3a5b7c";
  assert.equal(checkAdminToken(good), good);
});

test("faucet clients: IPv4 as it is, IPv6 by its /64 network", () => {
  assert.equal(addressKey("1.2.3.4"), "1.2.3.4");
  assert.equal(addressKey("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(addressKey("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:0db8:0001:0002::9"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(addressKey("fe80::1%en0"), "fe80:0:0:0::/64");
});

test("devnet SOL: the reserve covers the whole grant, rent and fee included", () => {
  const rentAndFee = 2_039_280n + 5_000n;
  assert.equal(solGrant({ ...base, adminLamports: 3n * SOL + 20_000_000n + rentAndFee - 1n, baseCostLamports: rentAndFee }).skipped, "admin_reserve");
  assert.equal(solGrant({ ...base, adminLamports: 3n * SOL + 20_000_000n + rentAndFee, baseCostLamports: rentAndFee }).skipped, null);
});

test("faucet grants run one at a time, so each limit check sees the grants before it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "faucet-")), mint = Keypair.generate().publicKey;
  let inflight = 0, most = 0, n = 0;
  const chain = {
    slot: async () => 1n, airdrop: async () => "airdrop",
    conn: { getBalance: async () => 0, getAccountInfo: async () => null, getMinimumBalanceForRentExemption: async () => 2_039_280 },
    send: async () => { most = Math.max(most, ++inflight); await new Promise((r) => setTimeout(r, 20)); inflight--; return `sig${n++}`; },
  } as unknown as Chain;
  const f = new Faucet(chain, { mint } as Deployment, Keypair.generate(), dir, { addActivity: () => {} } as unknown as Store, { ...FAUCET, enabled: true, perIpPerHour: 0, globalPerHour: 1 });
  const results = await Promise.allSettled([f.grant(Keypair.generate().publicKey, "1.2.3.4"), f.grant(Keypair.generate().publicKey, "5.6.7.8")]);
  assert.equal(most, 1, "never two grants at once");
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected"], "the second grant sees the first and meets the hourly limit of 1");
});
