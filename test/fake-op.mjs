#!/usr/bin/env node

// Small, deterministic stand-in for the 1Password CLI used by the test suite.
const args = process.argv.slice(2);
const item = args[2];
const fieldArg = args.find((arg) => arg.startsWith("label="));
const field = fieldArg?.slice("label=".length);

if (item === "fails") {
  process.stderr.write("simulated 1Password failure\n");
  process.exitCode = 1;
} else if (!field) {
  process.stderr.write("missing field selector\n");
  process.exitCode = 1;
} else {
  process.stdout.write(`secret-for-${field}\n`);
}
