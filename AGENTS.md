# effect-ui-agent

Production end-user agent bridge and WebMCP (`document.modelContext`) layer for `effect/ui`.

## Reference docs

Before editing Effect 4 or Effect UI code in this package, read:

- `node_modules/effect/AGENTS.md`

## Verification

Use Bun 1.4.5 for development and verification. From an installed package, use `repository.url` in `package.json` to find the source at the matching version. Run `bun run verify` there. Its `package.json` lists the steps and arguments under `scripts.verify`.

To check a specific archive, pass the path on the first line of `bun run pack` to both `bun run check:tarball "<path>"` and `bun run check:consumer --tarball "<path>"`. Without `--tarball`, the consumer check repacks local `dist/`.

For releases, see [Releasing](README.md#releasing) and the source workflow's `stage` job in `.github/workflows/release.yml`. It uses Node and npm because Bun 1.4.5 lacks staged publishing and provenance.

## Design principles

[PRINCIPLES.md](https://github.com/MaxFabian25/effect-config/blob/main/PRINCIPLES.md) says what this project builds and what it gives up for that. Read it before you choose between two ways or propose new work.
