# effect-ui-agent

Production end-user agent bridge and WebMCP (`document.modelContext`) layer for `effect/ui`.

## Reference docs

Before editing Effect 4 or Effect UI code in this package, read:

- `node_modules/effect/AGENTS.md`

## Verification

Use Bun 1.4.5 for development and verification. Run `bun run verify` for the full local check or see `package.json` for individual steps.

For release staging, follow the `stage` job in `.github/workflows/release.yml`. It uses Node and npm for staged publishing and provenance.
