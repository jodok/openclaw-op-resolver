# openclaw-op-resolver

[![CI](https://github.com/jodok/openclaw-op-resolver/actions/workflows/ci.yml/badge.svg)](https://github.com/jodok/openclaw-op-resolver/actions/workflows/ci.yml)

An independent, MIT-licensed integration for the OpenClaw and 1Password
communities. It is maintained for real OpenClaw deployments that use
1Password service accounts.

A [1Password](https://developer.1password.com/docs/cli/) (`op`) secret resolver
for [OpenClaw](https://openclaw.ai)'s `source: exec` secret-provider protocol.

It reads a JSON request on **stdin** and writes a JSON response on **stdout**,
resolving each requested `item/field` from a 1Password vault via the `op` CLI and
a service-account token.

## Why this exists

OpenClaw's gateway resolves required secrets at startup. Two hard constraints
make a naive `op` wrapper fragile:

1. The gateway kills the exec provider after **~5 seconds** for the whole request
   and **aborts startup** if any required secret resolves to an empty/non-string
   value (`required secrets are unavailable`).
2. 1Password **service accounts are rate-limited per token**. A burst of reads or
   a crash-loop can exhaust the limit, after which `op` returns
   `Too many requests` for an extended period — long enough to wedge a daemon that
   restarts on failure.

This resolver is built so secret resolution **never blocks gateway startup**:

- reads run **in parallel**, each bounded by a short hard timeout (under the 5s
  ceiling);
- on any `op` failure it returns a **non-empty placeholder** (empty values are
  rejected by the gateway) so the gateway still starts — only the affected
  channel/provider degrades at runtime;
- results always go in `values`, never `errors`.

Once `op` recovers, **restart the gateway** to load the real values. There is no
disk cache by design.

## Protocol

**Request** (stdin):

```json
{ "protocolVersion": 1, "ids": ["telegram/botToken", "discord/token"] }
```

Each id is `item/field`, resolved as `op item get <item> --vault $OP_VAULT --fields label=<field> --reveal`.

**Response** (stdout):

```json
{ "protocolVersion": 1, "values": { "telegram/botToken": "…" }, "errors": {} }
```

On failure the value is a placeholder string `__openclaw_unresolved__<id>__`
(unless `OP_RESOLVER_PLACEHOLDER=0`). Diagnostics are written to **stderr**.

## Configuration

All configuration is via environment variables, so the binary stays
config-agnostic:

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `OP_VAULT` | yes | — | Vault **name or ID** passed to `op --vault`. Use the ID to avoid name-resolution surprises. |
| `OP_SERVICE_ACCOUNT_TOKEN` | yes | — | 1Password service-account token. |
| `HOME` | recommended | inherited | Point this at a directory **without** a 1Password desktop container (see [Avoiding the macOS dialog](#avoiding-the-macos-data-access-dialog)). On a typical setup, your OpenClaw config dir (`~/.openclaw`) is a good choice. **Do not** let `op` run with your real `$HOME`. |
| `OP_RESOLVER_OP_BIN` | no | `op` | Path to the `op` binary (resolved via the resolver's own `PATH` by default). |
| `OP_RESOLVER_PATH` | no | `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin` | `PATH` the resolver hands to the `op` subprocess. Because this is set internally, the OpenClaw provider does **not** need to set `PATH`. |
| `OP_RESOLVER_TIMEOUT_S` | no | `3.5` | Per-read hard timeout (seconds). |
| `OP_RESOLVER_DEADLINE_S` | no | `4.0` | Overall budget ceiling (seconds). |
| `OP_RESOLVER_PLACEHOLDER` | no | `1` | Set `0`/`false` to return empty instead of a placeholder on failure. |

## Install

Via the Homebrew tap:

```sh
brew install jodok/tap/openclaw-op-resolver
```

The formula depends on `node`. It also needs the 1Password CLI, which ships as a
cask:

```sh
brew install --cask 1password-cli
```

The installed binary lands at `/opt/homebrew/bin/openclaw-op-resolver` (a symlink
into the Cellar). Homebrew rewrites its shebang to an absolute `node` path, so it
runs without needing `node` on `PATH`.

## Usage in OpenClaw

In `openclaw.json`, point an exec secret provider at the installed binary:

```json
{
  "secrets": {
    "providers": {
      "op": {
        "source": "exec",
        "command": "/opt/homebrew/bin/openclaw-op-resolver",
        "allowSymlinkCommand": true,
        "trustedDirs": ["/opt/homebrew"],
        "env": {
          "OP_VAULT": "<your-vault-id>",
          "HOME": "/Users/<you>/.openclaw"
        },
        "passEnv": ["OP_SERVICE_ACCOUNT_TOKEN"],
        "jsonOnly": true
      }
    }
  }
}
```

Then reference secrets as `{ "source": "exec", "provider": "op", "id": "item/field" }`.

Notes on the config above:

- **`allowSymlinkCommand: true`** — required because the Homebrew `bin` entry is a
  symlink into the Cellar; OpenClaw refuses to exec a symlinked command otherwise.
- **`trustedDirs: ["/opt/homebrew"]`** — defense in depth: the symlink-resolved
  command must live under Homebrew, so the entry can't be repointed elsewhere.
- **no `PATH`** — not needed. The shebang is an absolute `node` path and the
  resolver locates `op` via its own internal `PATH` (`OP_RESOLVER_PATH`). OpenClaw
  builds the child environment from **only** `passEnv` + `env` (it does not inherit
  the gateway's environment), so if you fork this with a relative `#!/usr/bin/env
  node` shebang you would need to provide `PATH` yourself.
- **`HOME`** — set to a directory without a 1Password desktop container (here,
  `~/.openclaw`). See below.
- **`OP_SERVICE_ACCOUNT_TOKEN`** comes in via `passEnv` from the gateway
  environment; keep it out of the config file.

## Avoiding the macOS data-access dialog

On macOS, `op` **unconditionally** reads
`$HOME/Library/Group Containers/2BUA8C4S2C.com.1password/.../settings.json` on
every invocation to detect the 1Password desktop app — there is no flag to disable
this probe (`OP_BIOMETRIC_UNLOCK_ENABLED=false`, `OP_CACHE=false`, and
`OP_NO_AUTO_SIGNIN` do **not**). If `$HOME` is your real home, that container
exists, so the process reads into 1Password's data and macOS shows the system
dialog **"<app> would like to access data from other apps"** — on every gateway
restart.

The fix is to give `op` a `HOME` that has no such container. Your OpenClaw config
dir (`~/.openclaw`) works well and avoids creating a throwaway directory; `op`
then finds no desktop settings, skips the integration entirely, and uses the
service-account token only. (It writes its minimal state under
`$HOME/.config/op/`.)

## Quick test

```sh
echo '{"protocolVersion":1,"ids":["telegram/botToken"]}' \
  | OP_VAULT=<vault-id> OP_SERVICE_ACCOUNT_TOKEN=<token> openclaw-op-resolver
```

## Development

The project has no runtime npm dependencies. Run its integration-style test
suite with a recent supported Node.js release:

```sh
npm test
```

The tests use a local stand-in for the `op` executable. They never contact
1Password and never require a service-account token.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and
[SECURITY.md](SECURITY.md) for responsible disclosure.

## License

MIT © Jodok Batlogg
