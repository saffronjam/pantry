import { chromium } from "../web/node_modules/playwright-core/index.mjs";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const pantry = process.env.PANTRY_TEST_BIN || "target/debug/pantry";
export const dir = mkdtempSync(tmpdir() + "/pantry-check-");
for (const name of ["media", "files", "backups", "data"])
  mkdirSync(dir + "/" + name);
const port = process.env.TEST_PORT || "43172";
export const url = "http://localhost:" + port;
const config = dir + "/test.toml";
writeFileSync(
  config,
  readFileSync("dev.toml", "utf8")
    .replaceAll("ROOT", dir)
    .replaceAll("4174", port),
);
let server;
const env = { ...process.env, PANTRY_CONFIG: config };

export function cli(...args) {
  return Bun.spawnSync([pantry, ...args], { env });
}

export async function recovery(user) {
  const cmd = Bun.spawn([pantry, "recover", user], {
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = cmd.stdout.getReader();
  let output = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("Console closed before providing a link.");
    output += new TextDecoder().decode(value);
    const link = output
      .split("\n")
      .find((line) => line.startsWith(url + "/setup#passkey="));
    if (link && output.includes(link + "\n"))
      return {
        link,
        async finish(answer) {
          cmd.stdin.write(answer + "\n");
          await cmd.stdin.end();
          return cmd.exited;
        },
      };
  }
}

export async function start(setupOpen) {
  server = Bun.spawn([pantry], {
    env,
    stdout: "pipe",
    stderr: "inherit",
  });
  let out = "";
  for await (const b of server.stdout) {
    out += new TextDecoder().decode(b);
    if (out.includes("Pantry ready")) break;
  }
  assert(out.includes("Pantry ready"));
  assert(!/[a-zA-Z0-9]{48}/.test(out), "Startup exposed a possible key");
  assert.equal(out.includes("pantry reissue"), setupOpen);
}

export function reissue() {
  const result = cli("reissue");
  assert.equal(result.exitCode, 0);
  const key = result.stdout
    .toString()
    .match(/^Enrollment key \(15 minutes\): (\w{48})\n$/)?.[1];
  assert(key, "Expected a 15-minute enrollment key from the CLI");
  return key;
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
});
export const errors = [];
export async function device(options = {}) {
  const p = await browser.newPage({
    viewport: { width: 1344, height: 824 },
    ...options,
  });
  p.on("pageerror", (e) => {
    errors.push(e);
    console.error(e.message);
  });
  p.setDefaultTimeout(7500);
  const c = await p.context().newCDPSession(p);
  await c.send("WebAuthn.enable");
  await c.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return p;
}

export async function stop() {
  server?.kill();
  await server?.exited;
}

export async function cleanup() {
  await stop();
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
