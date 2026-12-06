// Run the guardian service against an existing deployment. Usage: pnpm guardian
// With GUARDIAN_CHECK_CONFIG=1 it only loads and checks the configuration (src/guardian/check-config.ts), prints which
// checks passed and which failed, never a value, and exits 0 or 1 without starting anything. The deployment tool runs
// this mode with the server's environment before it switches to a new release.
if (process.env.GUARDIAN_CHECK_CONFIG === "1") {
  const { checkConfig } = await import("../src/guardian/check-config.ts");
  process.exit(await checkConfig());
}
await import("./guardian-service.ts");
export {};
