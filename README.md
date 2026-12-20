# effect-ui-agent

A production end-user agent bridge and WebMCP layer for `effect/ui`.

`@effect/ui-devtools` gives developer agents access to raw message logs and time-travel debugging on loopback. `effect-ui-agent` solves the production counterpart: letting an embedded assistant or a browser agent (via WebMCP `document.modelContext`) read safe component state and run allow-listed, Schema-validated user actions with human confirmation gates and `Schema.Redacted` secret protection.

## Properties

- **Fail-closed component contracts.** Components opt in via `expose(Component, spec)` with a label, optional `hidden(model)` predicate, projected `state(model)`, and an explicit `actions` map. Internal messages such as popup toggles are never exposed.
- **Schema boundary validation and JSON Schema.** Each action declares an Effect `Schema`. `snapshot()` generates draft-2020-12 JSON Schemas via `Schema.toJsonSchemaDocument`, and `act()` decodes inputs with `{ onExcessProperty: "error" }`.
- **Write-only secrets with `Schema.Redacted`.** Actions that accept secrets use `Schema.RedactedFromValue(Schema.String)` and `secret: true`. `AgentBridge` recursively scrubs any `Redacted` value in `snapshot()`, redacts secret arguments in its audit log, and returns a fixed decode-failure message for `secret: true` actions without forwarding schema error details.
- **Live-Model confirmation gates.** `confirm: (model, args) => string` computes confirmation text from the current Model. Confirmed actions fail closed when no `allow` callback is supplied and abort cleanly when the user declines.
- **Pre-dispatch argument checks.** Optional `check: (model, args) => string | undefined` validates decoded arguments against the live Model immediately before dispatch (and again after a pending `allow` approval, alongside visibility, `enabled`, label, and confirmation text). Returning a refusal string stops the batch, records the failure in the audit log, and preserves the count of earlier completed steps. Refusal strings are returned to the caller and recorded in the audit log, so return safe public text without secrets.
- **Immediate results.** Add `verify(model, args)` when the next step depends on the result. For example, `verify: (model) => !model.open` accepts a panel that closed or was already closed. If the panel stays open, the bridge stops the batch and reports the failed step.
- **Keep refusals independent of secret state.** For `secret: true` actions, keep
  `enabled(model)`, the outcome and refusal text of `check(model, args)`,
  the result of `verify(model, args)`, component labels, and `confirm` prompts
  independent of the current hidden value, including
  which disabled options are selected in a secret group. Base refusals on public
  conditions, such as a read-only workspace. A change in whether or how an action
  is refused can reveal secret state even when its arguments are redacted.
- **Agent edits.** Actions pass `{ source: "agent" }` into `toMessage` so `update` can enforce workspace policy while human interactions still work. Use `enabled` or `check` to refuse a step before dispatch.
- **Explicit navigation discovery.** Plain `<a href>` elements remain normal accessible links and are not added to `snapshot()` automatically. Expose a navigation action through a component contract when an agent should discover and trigger it through the bridge.
- **Coexistence with `@effect/ui-devtools`.** `layer()` chains onto any upstream `MessageLog.MessageLog` (via `MessageLog.fanoutAll`) and `BrowserHost.Controllables`, so both `AgentBridge` and `DevTools.layer()` receive every mounted root and log entry.
- **Scoped WebMCP registration.** `registerWebMcp(document.modelContext, { prefix, allow })` registers `snapshot`, `query`, and `act` tools and aborts every registration when the Effect `Scope` closes.

## Usage

```ts
import { BrowserHost } from "effect/ui/html";
import { Effect, Layer, Redacted, Schema } from "effect";
import * as AgentBridge from "effect-ui-agent";
import {
  ProjectSettings,
  SettingsMessage,
  Visibility,
} from "./ProjectSettings.ts";

const ProjectSettingsAgent = AgentBridge.expose(ProjectSettings, {
  label: "Project settings",
  hidden: (model) => model.showingRecoveryCodes,
  state: (model) => ({
    name: model.name,
    visibility: model.visibility,
    hasApiKey: Redacted.value(model.apiKey).length > 0,
  }),
  actions: {
    setName: {
      description: "Rename the project",
      args: Schema.Struct({ name: Schema.String.check(Schema.isMinLength(1)) }),
      toMessage: ({ name }, { source }) =>
        SettingsMessage.UpdatedName({ name, source }),
      verify: (model, { name }) => model.name === name,
    },
    setVisibility: {
      description: "Change project visibility",
      args: Schema.Struct({ visibility: Visibility }),
      toMessage: ({ visibility }, { source }) =>
        SettingsMessage.PickedVisibility({ visibility, source }),
    },
    setApiKey: {
      description: "Update the project API key (write-only secret)",
      secret: true,
      args: Schema.Struct({ apiKey: Schema.RedactedFromValue(Schema.String) }),
      toMessage: ({ apiKey }, { source }) =>
        SettingsMessage.UpdatedApiKey({ apiKey, source }),
    },
    deleteProject: {
      description: "Permanently delete the project and all its files",
      confirm: (model) => `Deletes "${model.name}" and all its files`,
      enabled: (model) => !model.deleted,
      args: Schema.Struct({}),
      toMessage: (_args, { source }) =>
        SettingsMessage.DeletedProject({ source }),
    },
  },
});

const Main = BrowserHost.mount(
  ProjectSettings,
  {},
  document.getElementById("app")!,
).pipe(
  Layer.provide(
    AgentBridge.layer({
      contracts: [ProjectSettingsAgent],
      allow: (request) => window.confirm(request.confirm),
    }),
  ),
);

Effect.runFork(Layer.launch(Main));
```

To expose the bridge to browser agents through WebMCP:

```ts
const bridge = yield * AgentBridge.AgentBridgeService;
if ("modelContext" in document && document.modelContext) {
  yield *
    bridge.registerWebMcp(document.modelContext, {
      prefix: "app_",
      allow: (request) => askUser(request.confirm),
    });
}
```

## Check an immediate result

By default, `act()` counts each requested step in `completed` once the app accepts its dispatch, even if the app ignores the message. With `verify`, the bridge checks the same mounted component's updated model and the decoded arguments immediately after dispatch. Only `true` counts the step and lets the batch continue.

If the check returns `false` or throws, or if the component unmounts, the bridge records a failed audit entry and returns `ok: false`. `error.step` is the zero-based index of the failed step. `completed` counts only earlier successful steps. The app has already received the message, so inspect the returned public `state` before retrying. For work that finishes later, check the application's eventual result separately.

## Act on controls in closed containers

Keep the target mounted and return `true` from `hidden(model)` while its
container is closed. Register both contracts. Set `revealedBy` on the target
contract using the container's exact `ref` or unique label. For an accordion in
the Security tab:

```ts
const revealedBy: AgentBridge.AgentRevealSpec = {
  container: "Settings Tabs",
  action: "select",
  args: { tab: "security" },
};
```

By default, `snapshot()` and `query()` list the target with `hidden: true` and
`state: {}`. Use its `ref` in `act({ steps: [{ ref, action: "expand" }] })`. The
bridge selects the tab, then runs `expand` once the accordion is visible. Both
actions go through the usual checks and any required confirmation. See the
repository source [nested auto-reveal test](tests/AutoReveal.test.ts).

## Find rows in one visible list

Add `rows(model)` to a component contract to make its list searchable. Return only public string `id` and `label` values with `status: "ready"`. Use each record's stable ID, so rows with the same label remain distinct. For a list that is not ready, return `status: "loading"`, `"refreshing"`, or `"failed"` without rows.

```ts
const ReviewQueueAgent = AgentBridge.expose(ReviewQueue, {
  label: "Review queue",
  state: () => ({}),
  rows: ({ status, reviews }) =>
    status === "ready"
      ? { status, rows: reviews.map(({ id, name }) => ({ id, label: name })) }
      : { status },
  actions: {},
});

bridge.queryRows({ ref: "Review queue", text: "Payroll", limit: 5 });
```

`queryRows` requires an exact component path or an exact unique visible label. A caller that knows the label can search without taking a snapshot. For a label shared by several lists, use the exact `ref` from `snapshot()` or `query()`. An absent, hidden, ambiguous, or non-opted-in component returns `{ status: "unavailable" }`.

Text matches a case-insensitive substring of the row's ID or label. Results stay in the order supplied by the contract. `offset` counts matching rows and defaults to `0`. `limit` defaults to `10` and accepts integers from `1` to `50`. Invalid inputs raise a `SchemaError`. For a ready result, `more` indicates whether another page of matches exists. When `more` is true, add the number of returned rows to `offset` for the next request. Each request reads the current list. A successful search with no matches returns `{ status: "ready", rows: [], more: false }`.

When at least one contract opts in, WebMCP adds the read-only `ui_query_rows` tool with the same input and result. A configured tool prefix replaces `ui_`. Looking up rows does not dispatch an action or change what `snapshot()` and `query()` return. Use `act()` separately if the component exposes an action for a row.

## Testing

Under `TestHost` and `HtmlPlay`, attach the mounted test root with `attachTestRoot(bridge, play.root)` to run `snapshot()`, `query()`, `act()`, and WebMCP tests without a browser.

Use `effect-ui-agent/testing` to assert what the mounted bridge advertises in a given screen state:

```ts
import {
  assertActionDiscoverable,
  assertActionNotDiscoverable,
} from "effect-ui-agent/testing";

assertActionDiscoverable(bridge, {
  label: "Project settings",
  action: "setName",
});
assertActionNotDiscoverable(bridge, {
  label: "Project settings",
  action: "showRecoveryCodes",
});
```

The assertions require exactly one match or zero matches, respectively. The action name and
target are exact and case-sensitive. If multiple targets share a label, use the full snapshot
`ref` in place of `label`, for example `{ ref: "/Workspace/ProjectSettings[beta]", action: "setName" }`.
Supply the expected target and action from the test scenario. Pair an absence check with a
positive check when you also need to verify that the intended component is mounted and visible.

The helpers work with any test runner. They read `snapshot()` synchronously and distinguish
missing actions, ambiguous matches, and unexpected exposure without printing snapshot contents.
A confirmation-gated action can still be discoverable. Test dispatch, authorisation, and the
resulting UI separately with `act()`.

The test adapter dispatches to the root and reads its current model directly. It discovers nested controls from the test log. Keep the default unbounded log when testing child state. A bounded log can drop an update before the bridge reads it, leaving the last observed value. To dispatch to a nested child, mount with `BrowserHost.mountEffect` in `happy-dom` (see `tests/BrowserHost.test.ts`).

## Development

```sh
bun install
bun run verify
```

## Releasing

Wait for the full CI run on `main` to move `tested` to the release commit before you push a tag or start a manual release. The tag or branch you select must still match `tested` when the workflow uploads the tarball and when it stages it on npm. A tag on `tested` remains eligible while CI checks a newer commit on `main`.

`bun run pack` stages `files` with `publishConfig.exports` rewritten onto the top-level manifest (dropping `publishConfig`, `scripts`, `devDependencies`, `overrides`, and `packageManager`), packs a single `.tgz` into `artifacts/`, and prints its SHA-256. Pushing a `v<version>` tag (or running `.github/workflows/release.yml` manually) runs `bun run verify`, checks any tag against `package.json`, packs and checks the tarball, installs it into a fresh consumer project, and uploads the `.tgz` and `.sha256` artifact.

### First release (hand-staged with 2FA)

1. Bump `package.json` if needed and merge to `main`. Once CI passes, tag the commit on `tested` with the matching `v<version>` and push the tag.
2. Download the `npm-tarball` artifact from the `Release` workflow run and confirm its checksum with `sha256sum --check effect-ui-agent-<version>.tgz.sha256`.
3. Stage the checked tarball on npm with Node `22.14.0+` and npm `11.15.0+`: `npm stage publish ./effect-ui-agent-<version>.tgz --access public`.
4. Review the staged package and approve it with 2FA using `npm stage approve <stage-id>`.

### Subsequent releases (trusted publishing from CI)

1. In npm package settings, add a GitHub Actions trusted publisher for `MaxFabian25/effect-ui-agent` with workflow `release.yml` restricted to staged publishing (`npm stage publish`).
2. Set the repository variable `NPM_TRUSTED_PUBLISHER` to `true` and push the next `v<version>` tag within two days (npm expires an unused trusted-publisher configuration after two days).
3. Approve each CI-staged release with 2FA, and enable "Require two-factor authentication and disallow tokens" on npm.

## License

MIT
