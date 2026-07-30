# Contributing

Bug reports, documentation improvements, tests, and small, focused changes are
welcome. Please open an issue before proposing a behavioural change so we can
agree on the OpenClaw and 1Password CLI contracts first.

## Development

The resolver is deliberately a dependency-free Node.js executable. Use Node.js
20 or newer and run:

```sh
npm test
```

The test suite supplies a local fake `op` command. Do not add real credentials
or service-account tokens to tests, fixtures, examples, issues, or pull
requests.

## Change guidelines

- Preserve the stdin JSON / stdout JSON contract. Diagnostics belong on stderr.
- Keep startup bounded. The resolver must not let a slow 1Password CLI call
  wedge an OpenClaw gateway restart.
- Add or update a regression test for every behavioural change.
- Keep pull requests narrow and explain operational impact in the description.
