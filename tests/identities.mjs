import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

export async function identityPreviews({
  dir,
  p,
  click,
  btn,
  shot,
  call,
  setTheme,
}) {
  const cwd = dir + "/media/Projects/Identities";
  mkdirSync(cwd);
  const run = (...args) => {
    const proc = Bun.spawnSync(args, { cwd });
    assert.equal(proc.exitCode, 0, args[0] + " fixture creation failed");
    return proc.stdout.toString();
  };
  run(
    "openssl",
    "req",
    "-new",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-keyout",
    "service.key",
    "-subj",
    "/CN=storage.example.test/O=Pantry",
    "-out",
    "service.csr",
  );
  run(
    "openssl",
    "req",
    "-x509",
    "-key",
    "service.key",
    "-in",
    "service.csr",
    "-days",
    "2",
    "-addext",
    "subjectAltName=DNS:storage.example.test,IP:127.0.0.1",
    "-out",
    "service.crt",
  );
  run(
    "openssl",
    "x509",
    "-in",
    "service.crt",
    "-outform",
    "DER",
    "-out",
    "service.der",
  );
  run(
    "ssh-keygen",
    "-q",
    "-t",
    "ed25519",
    "-f",
    "id_ed25519",
    "-N",
    "",
    "-C",
    "fixture",
  );
  const fingerprint = run("ssh-keygen", "-lf", "id_ed25519.pub").split(" ")[1];
  const cert = readFileSync(cwd + "/service.crt", "utf8");
  const key = readFileSync(cwd + "/service.key", "utf8");
  writeFileSync(cwd + "/chain.pem", cert + cert);
  writeFileSync(cwd + "/mixed.pem", cert + key);
  writeFileSync(cwd + "/notes.txt", key);
  writeFileSync(cwd + "/.env", "TOKEN=synthetic-secret");
  const age = Buffer.from("age-encryption.org/v1\n-> example\n\0test-payload");
  writeFileSync(cwd + "/binary.age", age);
  writeFileSync(
    cwd + "/armored.age",
    `-----BEGIN AGE ENCRYPTED FILE-----\n${age.toString("base64")}\n-----END AGE ENCRYPTED FILE-----\n`,
  );
  writeFileSync(
    cwd + "/bad.key",
    "-----BEGIN PRIVATE KEY-----\nmalformed-test-key",
  );
  const privateContent = [];
  const onRequest = (r) => {
    const u = new URL(r.url());
    if (
      u.pathname === "/api/v1/content" &&
      /\/(service\.key|mixed\.pem|id_ed25519|bad\.key|\.env|armored\.age|binary\.age)$/.test(
        u.searchParams.get("path"),
      )
    )
      privateContent.push(u.pathname);
  };
  p.on("request", onRequest);
  await click("Open Projects");
  await click("Open Identities");
  await btn("Open service.crt").waitFor();
  const dark = (await p.locator("html").getAttribute("data-theme")) === "dark";
  if (!dark) await setTheme("dark");
  const container = p.locator(".identity-preview");
  const open = async (name) => {
    await click("Open " + name);
    await container.waitFor();
  };
  const close = async () => {
    await click("Close preview");
    await container.waitFor({ state: "detached" });
  };
  for (const name of ["service.crt", "service.der", "chain.pem"]) {
    await open(name);
    assert.equal(
      await container.locator("article").count(),
      name === "chain.pem" ? 2 : 1,
    );
    assert.equal(await container.locator(".identity-date").count(), 0);
    const text = await container.innerText();
    for (const field of [
      "X.509",
      "Issuer",
      "Serial number",
      "Validity",
      "SHA-256",
      "storage.example.test",
      "127.0.0.1",
    ])
      assert(text.includes(field), field);
    const raw = name === "service.der" ? "Hex" : "PEM";
    const modes = container.locator(".inspect-bar .modes");
    assert.deepEqual(await modes.locator("button").allTextContents(), [
      "Details",
      raw,
    ]);
    assert.equal(await btn("Details").getAttribute("aria-pressed"), "true");
    if (name === "service.crt") await shot("certificate");
    await click(raw);
    await container.locator(".code-frame code").waitFor();
    assert.equal(await container.locator(".inspect-bar").count(), 1);
    assert.equal(await btn(raw).getAttribute("aria-pressed"), "true");
    if (raw === "PEM") {
      assert((await container.innerText()).includes("BEGIN CERTIFICATE"));
      await click("Wrap lines");
    }
    await click("Details");
    assert.equal(await container.locator(".code-frame").count(), 0);
    await close();
  }
  // Simulate dates outside the validity window without changing the app clock.
  for (const expired of [true, false]) {
    await p.route(
      "**/api/v1/inspect?*",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        const shift = (expired ? -1 : 1) * 7 * 86400;
        json.blocks[0].from += shift;
        json.blocks[0].until += shift;
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await open("service.crt");
    assert.deepEqual(
      await container.locator(".identity-date").allTextContents(),
      expired ? ["Expired"] : [],
    );
    if (expired) await shot("certificate-expired");
    await close();
  }
  await p.setViewportSize({ width: 390, height: 840 });
  await open("service.crt");
  assert(
    await container.evaluate(
      (el) =>
        el.scrollWidth === el.clientWidth &&
        el.querySelector(".identity-scroll").scrollWidth === el.clientWidth,
    ),
  );
  await shot("certificate-mobile");
  await close();
  await p.setViewportSize({ width: 1344, height: 824 });
  await open("service.csr");
  await container.getByText("Certificate signing request").waitFor();
  await close();
  for (const [name, encoding] of [
    ["armored.age", "ASCII armor"],
    ["binary.age", "Binary"],
  ]) {
    if (name === "binary.age") {
      const release = Promise.withResolvers();
      await p.route(
        "**/api/v1/inspect?*",
        async (route) => {
          await release.promise;
          await route.continue();
        },
        { times: 1 },
      );
      await click("Open " + name);
      try {
        await p.getByText("Reading details…").waitFor();
      } finally {
        release.resolve();
      }
    } else {
      await open(name);
    }
    await container
      .getByRole("heading", { name: "Encrypted with age" })
      .waitFor();
    assert.deepEqual(await container.locator("dd").allTextContents(), [
      "age v1",
      encoding,
    ]);
    assert.equal(await btn("Details").getAttribute("aria-pressed"), "true");
    await btn("Reveal").waitFor();
    assert.equal(privateContent.length, 0);
    if (name === "armored.age") await shot("age");
    await close();
  }
  for (const name of ["id_ed25519", "id_ed25519.pub"]) {
    await open(name);
    await container.getByText(fingerprint, { exact: true }).waitFor();
    assert(!(await container.innerText()).includes("BEGIN"));
    if (name === "id_ed25519") await shot("ssh");
    await close();
  }
  for (const name of [
    "mixed.pem",
    "bad.key",
    "notes.txt",
    ".env",
    "service.key",
  ]) {
    await open(name);
    await btn("Reveal").waitFor();
    assert(
      !/BEGIN PRIVATE KEY|synthetic-secret|malformed-test-key/.test(
        await p.locator("body").innerText(),
      ),
    );
    if (name === "service.key") break;
    await close();
  }
  assert.equal(privateContent.length, 0);
  const metadata = await call(
    p,
    "inspect?path=media/Projects/Identities/service.key",
  );
  assert.equal(metadata.status, 200);
  assert(!JSON.stringify(metadata.data).includes(key.split("\n")[1]));
  await container.getByText("PKCS #8").waitFor();
  await click("Reveal");
  await container
    .locator(".code-frame code")
    .filter({ hasText: "BEGIN PRIVATE KEY" })
    .waitFor();
  assert(privateContent.length > 0);
  await click("Details");
  assert.equal(await container.locator(".code-frame").count(), 0);
  await click("Reveal");
  await container.locator(".code-frame").waitFor();
  await click("Next file");
  await container.waitFor();
  assert.equal(await container.locator(".code-frame").count(), 0);
  await click("Previous file");
  await container.getByText("PKCS #8").waitFor();
  assert.equal(await container.locator(".code-frame").count(), 0);
  await click("Reveal");
  await container.locator(".code-frame").waitFor();
  await close();
  await open("service.key");
  assert.equal(await container.locator(".code-frame").count(), 0);
  await close();
  if (!dark) await setTheme("light");
  p.off("request", onRequest);
  await p
    .locator(".sidebar")
    .getByRole("button", { name: "My files", exact: true })
    .click();
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Certificate, DER, chain, CSR, SSH fingerprints and protected previews passed",
  );
}
