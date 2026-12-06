// Prints the argon2id hash of the operator's password for ADMIN_PASSWORD_HASH. Usage: pnpm admin:hash
// The password is read from the terminal without echo, twice, and must have at least 16 characters. The script
// prints only the hash; the password is never written anywhere.
import { hashPassword, MIN_PASSWORD_LENGTH } from "../src/guardian/password.ts";

function readHidden(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) throw new Error("run pnpm admin:hash in a terminal: the password is read from the keyboard only");
  process.stderr.write(prompt);
  input.setRawMode(true);
  input.resume();
  input.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const done = (err?: Error) => {
      input.setRawMode(false);
      input.pause();
      input.off("data", onData);
      process.stderr.write("\n");
      if (err) reject(err); else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done();
        if (ch === "\u0003" || ch === "\u0004") return done(new Error("cancelled"));
        if (ch === "\u007f" || ch === "\b") value = [...value].slice(0, -1).join("");
        else if (ch >= " ") value += ch;
      }
    };
    input.on("data", onData);
  });
}

try {
  const password = await readHidden(`Operator password (at least ${MIN_PASSWORD_LENGTH} characters): `);
  if ([...password].length < MIN_PASSWORD_LENGTH) throw new Error(`the password has fewer than ${MIN_PASSWORD_LENGTH} characters`);
  if (await readHidden("Repeat the password: ") !== password) throw new Error("the two entries differ");
  const hash = await hashPassword(password);
  process.stderr.write("Put this line into the server's guardian.env (with ADMIN_USER=<your username>):\n");
  // single quotes: the hash contains $ characters, and neither systemd nor a shell may expand them
  process.stdout.write(`ADMIN_PASSWORD_HASH='${hash}'\n`);
} catch (e) {
  process.stderr.write(`admin:hash: ${(e as Error).message}\n`);
  process.exit(1);
}
