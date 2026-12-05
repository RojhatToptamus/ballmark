// Error messages of RPC libraries (ethers, web3.js, fetch) can carry the endpoint's full address, and private
// endpoints put their API key in the path or the query. Everything the guardian logs or publishes (GET /health,
// GET /events) passes through here: each URL keeps its scheme and host only.
export function redactUrls(text: string): string {
  return text.replace(/\b(https?|wss?):\/\/([^\s/"'\\?#<>]+)[^\s"'\\<>]*/gi, (_m, scheme: string, host: string) => `${scheme}://${host.replace(/^[^@]*@/, "")}/…`);
}

/** A one-line, redacted description of an error: ethers' short message when it has one, else the message. */
export function errorText(e: unknown): string {
  const x = e as { shortMessage?: unknown; message?: unknown; info?: { responseBody?: unknown } };
  let text = typeof x?.shortMessage === "string" ? x.shortMessage : typeof x?.message === "string" ? x.message : String(e);
  // a JSON-RPC error body names the reason (for example a log query over too many blocks); keep its message only
  if (typeof x?.info?.responseBody === "string") {
    try { const m = (JSON.parse(x.info.responseBody) as { error?: { message?: unknown } }).error?.message; if (typeof m === "string") text += `: ${m}`; } catch { /* not JSON */ }
  }
  return redactUrls(text).slice(0, 500);
}
