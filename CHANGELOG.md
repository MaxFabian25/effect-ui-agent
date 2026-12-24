# Changelog

## Unreleased

### Fixed

- **Malformed steps in the `act` tool:** a step without a string `ref` or `action`, or with an unknown key, now refuses the whole batch before any step runs. Earlier, the tool skipped such a step, ran the others and answered `ok: true`.
- **Arguments for an action that takes none:** an action with `args: Schema.Struct({})` now refuses any argument. Earlier it ignored them, so `deleteProject` with `{ dryRun: true }` asked for approval and then deleted the project. Missing, `null` and `{}` still mean no arguments, and `snapshot()` now advertises a schema without properties.

## 0.1.0 — 2026-12-07

First public npm release of `effect-ui-agent`, the production end-user agent bridge and WebMCP (`document.modelContext`) layer for `effect/ui`.

### Added

- **Fail-closed component contracts (`effect-ui-agent`):** opt-in `expose(Component, spec)` with projected `state(model)`, `hidden(model)`, `enabled(model)`, Schema-validated `actions` (`{ onExcessProperty: "error" }`), and `layer()` chaining cleanly with `@effect/ui-devtools`.
- **Secrets, confirmation gates, and pre-dispatch checks:** write-only `Schema.Redacted` secret scrubbing with static decode-failure messages (`secret: true`), live-Model `confirm(model, args)` gates failing closed without `allow`, and pre-dispatch `check(model, args)` validation.
- **Closed-container auto-reveal and row search:** `revealedBy` multi-step auto-reveal with cycle and depth guards, and `rows(model)` + `queryRows` pagination for searchable lists.
- **Scoped WebMCP registration:** `registerWebMcp(document.modelContext, { prefix, allow })` exposing `snapshot`, `query`, `act`, and `query_rows` tools tied to an Effect `Scope`.
- **Testing helpers (`effect-ui-agent/testing`):** `assertActionDiscoverable` and `assertActionNotDiscoverable` for synchronous snapshot assertions under any test runner.
- **Release packing and CI staging pipeline (`#28`, `#15`):** `bun run pack`, `check:tarball`, `check:consumer` (git-source + packed tarball + browser-only), and `.github/workflows/release.yml` for 2FA-gated staged npm releases.
