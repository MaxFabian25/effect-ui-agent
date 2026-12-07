# effect-ui-agent

Production end-user agent bridge and WebMCP (`document.modelContext`) layer for `effect/ui`.

## Reference docs

Before editing Effect 4 or Effect UI code in this package, read:

- `node_modules/effect/AGENTS.md`

## Verification

Run commands with Bun (`bun@1.4.5`):

- `bun run check` — type-check with `effect-tsgo tsc --noEmit`
- `bun run lint` — type-aware Oxlint + `@effect/tsgo` + anti-slop rules
- `bun run build` — emit declaration and JS files into `dist/`
- `bun test` — run unit and DOM tests under `bun:test`
- `bun run pack` — build and pack the release tarball with rewritten `dist/` exports into `artifacts/`
- `bun run check:tarball artifacts/*.tgz` — verify every `exports` target is inside the tarball and repository-only manifest fields are stripped
- `bun run check:consumer --tarball artifacts/*.tgz` — install and type-check `.` and `./testing` in both `git-source` and `tarball` modes (plus a browser-only bundle)
- `bun run verify` — run check, format, build, tests, pack, tarball check, consumer check, `effect-doctor --strict .`, and `verify:faults`

## Release staging exception

Run all local development and CI verification with Bun (`bun@1.4.5`). The one exception is `.github/workflows/release.yml`'s `stage` job, which uses Node `22.14.0+` and npm `11.15.0+` for `npm stage publish` with npm trusted publishing, because `bun publish` 1.4.5 does not support staged publishing or provenance.
