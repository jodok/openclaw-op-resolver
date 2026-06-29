# openclaw-op-resolver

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
| `HOME` | recommended | inherited | An **isolated** home for `op` so it uses only the service account and never falls back to the desktop-app integration (which triggers an OS permission prompt). |
| `OP_RESOLVER_OP_BIN` | no | `op` | Path to the `op` binary (resolved via `PATH` by default). |
| `OP_RESOLVER_PATH` | no | `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin` | `PATH` handed to the `op` subprocess. |
| `OP_RESOLVER_TIMEOUT_S` | no | `3.5` | Per-read hard timeout (seconds). |
| `OP_RESOLVER_DEADLINE_S` | no | `4.0` | Overall budget ceiling (seconds). |
| `OP_RESOLVER_PLACEHOLDER` | no | `1` | Set `0`/`false` to return empty instead of a placeholder on failure. |

## Usage in OpenClaw

In `openclaw.json`, point an exec secret provider at the installed binary:

```json
{
  "secrets": {
    "providers": {
      "op": {
        "source": "exec",
        "command": "/opt/homebrew/bin/openclaw-op-resolver",
        "env": {
          "OP_VAULT": "<your-vault-id>",
          "PATH": "/opt/homebrew/bin:/usr/bin:/bin",
          "HOME": "/path/to/isolated/op-home"
        },
        "passEnv": ["OP_SERVICE_ACCOUNT_TOKEN"],
        "jsonOnly": true
      }
    }
  }
}
```

Then reference secrets as `{ "source": "exec", "provider": "op", "id": "item/field" }`.

## Install

Via the Homebrew tap:

```sh
brew install jodok/tap/openclaw-op-resolver
```

This pulls in `node` and `1password-cli` as dependencies.

## Quick test

```sh
echo '{"protocolVersion":1,"ids":["telegram/botToken"]}' \
  | OP_VAULT=<vault-id> OP_SERVICE_ACCOUNT_TOKEN=<token> openclaw-op-resolver
```

## License

MIT © Jodok Batlogg
