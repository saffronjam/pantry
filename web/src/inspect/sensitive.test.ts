import { expect, test } from "bun:test";
import { protectedFile, sensitiveText } from "./sensitive";

test("the grid and preview guard common keys, containers and secret files", () => {
  for (const id of [
    "media/service.CRT",
    "media/key.p12",
    "media/key.pem.bak",
    "media/backup.AGE",
    "media/host.key",
    "media/id_ed25519_sk",
    "media/id_rsa.pub",
    "media/.ssh/config",
    "media/.env.local",
    "media/.aws/credentials",
    "media/.kube/config",
    "media/app.secrets.json",
    "media/.docker/config.json",
    "media/private-key.txt",
  ]) {
    expect(protectedFile({ id, name: id.split("/").at(-1)! })).toBe(true);
  }
  for (const name of [
    "keynote.txt",
    "monkey.js",
    "environment.md",
    "public.png",
  ])
    expect(protectedFile({ id: "media/" + name, name })).toBe(false);
});

test("recognize private content markers even after a rename", () => {
  for (const text of [
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "notes\n-----BEGIN ENCRYPTED PRIVATE KEY-----",
    "-----BEGIN CERTIFICATE-----",
    "-----BEGIN AGE ENCRYPTED FILE-----",
    "age-encryption.org/v1\n-> example",
    "PuTTY-User-Key-File-3: ssh-ed25519",
    "ssh-ed25519 AAAA",
    '{"privateKey": "example"}',
    "TOKEN=example",
    "password: example",
    "api_key = example",
  ])
    expect(sensitiveText(text)).toBe(true);
  expect(sensitiveText('{"name":"Pantry","other":"password"}')).toBe(false);
});
