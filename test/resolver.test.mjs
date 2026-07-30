import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import test from "node:test";

const testDir = dirname(fileURLToPath(import.meta.url));
const resolver = resolve(testDir, "../bin/openclaw-op-resolver");
const fakeOp = resolve(testDir, "fake-op.mjs");

function runResolver(request, env = {}) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [resolver], {
      env: {
        ...process.env,
        OP_RESOLVER_OP_BIN: fakeOp,
        OP_RESOLVER_PATH: process.env.PATH,
        OP_VAULT: "test-vault",
        OP_SERVICE_ACCOUNT_TOKEN: "test-token",
        ...env
      }
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`resolver exited ${code}: ${stderr}`));
        return;
      }
      resolveResult({ response: JSON.parse(stdout), stderr });
    });
    child.stdin.end(JSON.stringify(request));
  });
}

test("resolves every requested item/field through the configured op executable", async () => {
  const { response } = await runResolver({
    protocolVersion: 1,
    ids: ["telegram/botToken", "discord/token"]
  });

  assert.deepEqual(response, {
    protocolVersion: 1,
    values: {
      "telegram/botToken": "secret-for-botToken",
      "discord/token": "secret-for-token"
    },
    errors: {}
  });
});

test("returns non-empty placeholders for malformed ids and failed reads", async () => {
  const { response, stderr } = await runResolver({
    protocolVersion: 1,
    ids: ["not-a-reference", "fails/token"]
  });

  assert.equal(
    response.values["not-a-reference"],
    "__openclaw_unresolved__not-a-reference__"
  );
  assert.equal(response.values["fails/token"], "__openclaw_unresolved__fails_token__");
  assert.deepEqual(response.errors, {});
  assert.match(stderr, /simulated 1Password failure/);
});

test("rejects an invalid provider request without emitting secret values", async () => {
  const { response, stderr } = await runResolver({ protocolVersion: 2, ids: [] });

  assert.deepEqual(response, { protocolVersion: 1, values: {}, errors: {} });
  assert.match(stderr, /invalid OpenClaw secret provider request/);
});
