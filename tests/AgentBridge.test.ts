import { describe, expect, test } from "bun:test";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Effect, Layer, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";
import * as AgentBridge from "../src/index.ts";
import {
  assertActionDiscoverable,
  assertActionNotDiscoverable,
} from "../src/testing.ts";
import {
  ProjectSettings,
  ProjectSettingsAgent,
  SettingsMessage,
} from "./fixtures/ProjectSettings.ts";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

describe("Native Effect UI AgentBridge", () => {
  test("snapshot, query, and act drive the live UI and never leak Schema.Redacted secrets", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const snap = bridge.snapshot();
          expect(snap).toHaveLength(1);
          expect(snap[0]?.label).toBe("Project settings");
          // Defense-in-depth: Redacted field returned by state() is scrubbed automatically
          expect(snap[0]?.state.apiKey).toBe("[Redacted]");
          expect(JSON.stringify(snap)).not.toContain("sk-initial-super-secret");
          expect(snap[0]?.actions.map((a) => a.name)).toContain(
            "setVisibility",
          );
          assertActionDiscoverable(bridge, {
            label: "Project settings",
            action: "setVisibility",
          });

          const queried = bridge.query({ text: "visibility" });
          expect(queried).toHaveLength(1);

          const result = yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setName",
                args: { name: "Atlas" },
              },
              {
                ref: "Project settings",
                action: "setVisibility",
                args: { visibility: "internal" },
              },
              {
                ref: "Project settings",
                action: "setWeeklyDigest",
                args: { enabled: true },
              },
            ],
          });
          expect(result).toEqual({
            ok: true,
            completed: 3,
            state: [
              {
                ref: "/ProjectSettings",
                label: "Project settings",
                state: {
                  name: "Atlas",
                  visibility: "internal",
                  weeklyDigest: true,
                  deleted: false,
                  hasApiKey: true,
                  apiKey: "[Redacted]",
                },
              },
            ],
          });
          expect(JSON.stringify(result)).not.toContain(
            "sk-initial-super-secret",
          );

          yield* play.expect(Locator.tag("h1")).toHaveText("Atlas");
          yield* play
            .expect(HtmlLocator.role("textbox", { name: "Project name" }))
            .toHaveValue("Atlas");
          expect(bridge.snapshot()[0]?.state.visibility).toBe("internal");
          expect(bridge.snapshot()[0]?.state.weeklyDigest).toBe(true);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("Schema boundary rejects closed-set enum mismatches and excess properties", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const badEnum = yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setVisibility",
                args: { visibility: "worldwide" },
              },
            ],
          });
          expect(badEnum.ok).toBe(false);
          expect(badEnum.error?.message).toContain("Invalid args");

          const excess = yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setName",
                args: { name: "Ok", sneaky: true },
              },
            ],
          });
          expect(excess.ok).toBe(false);
          expect(excess.error?.message).toContain("Invalid args");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("a human-only action still works in the UI and is absent from discovery", () => {
    const { deleteProject: _humanOnly, ...actions } =
      ProjectSettingsAgent.actions;
    return run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          assertActionDiscoverable(bridge, {
            label: "Project settings",
            action: "setName",
          });
          assertActionNotDiscoverable(bridge, {
            label: "Project",
            action: "setName",
          });
          assertActionNotDiscoverable(bridge, {
            label: "Project settings",
            action: "SetName",
          });
          const selector = {
            label: "Project settings",
            action: "deleteProject",
          };
          assertActionNotDiscoverable(bridge, selector);
          expect(() => assertActionDiscoverable(bridge, selector)).toThrow(
            /^Missing action: .*found 0\.$/,
          );

          yield* play.click(
            HtmlLocator.role("button", { name: "Delete project" }),
          );
          yield* play.expect(Locator.tag("h1")).toHaveText("Deleted");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({
                contracts: [{ ...ProjectSettingsAgent, actions }],
              }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    );
  });

  test("secret actions fill Schema.Redacted fields without leaking to snapshot or audit log", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const result = yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setApiKey",
                args: { apiKey: "sk-live-98765" },
              },
            ],
          });
          expect(result.ok).toBe(true);
          expect(JSON.stringify(result)).not.toContain("sk-live-98765");
          expect(result.state[0]?.state.apiKey).toBe("[Redacted]");
          const updatedModel = play.root.model();
          if (updatedModel === undefined) {
            return yield* Effect.fail("Expected mounted model");
          }
          expect(Redacted.value(updatedModel.apiKey)).toBe("sk-live-98765");
          expect(JSON.stringify(bridge.snapshot())).not.toContain(
            "sk-live-98765",
          );
          expect(JSON.stringify(bridge.audit())).not.toContain("sk-live-98765");
          expect(bridge.audit()[0]?.args).toBe("[Redacted]");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("confirm gate fails closed without allow, refuses on deny, and runs on approval with live Model text", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const selector = {
            label: "Project settings",
            action: "deleteProject",
          };
          assertActionDiscoverable(bridge, selector);
          expect(() => assertActionNotDiscoverable(bridge, selector)).toThrow(
            /^Unexpected exposure: expected no advertised matches by exact label; found 1\.$/,
          );
          expect(bridge.audit()).toEqual([]);

          yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setName",
                args: { name: "Atlas" },
              },
            ],
          });

          // No allow callback => fails closed
          const blocked = yield* bridge.act({
            steps: [{ ref: "Project settings", action: "deleteProject" }],
          });
          expect(blocked.ok).toBe(false);
          expect(blocked.error?.message).toBe(
            'Needs a person: Deletes "Atlas" and all its files',
          );
          expect(play.root.model()?.deleted).toBe(false);

          // allow returns false => refused
          const prompts: Array<string> = [];
          const denied = yield* bridge.act(
            { steps: [{ ref: "Project settings", action: "deleteProject" }] },
            {
              allow: (req) => {
                prompts.push(req.confirm);
                return false;
              },
            },
          );
          expect(denied.ok).toBe(false);
          expect(prompts).toEqual(['Deletes "Atlas" and all its files']);
          expect(play.root.model()?.deleted).toBe(false);

          // deleteProject takes no args, so it refuses any before it asks for approval
          for (const args of [
            { dryRun: true },
            { force: undefined },
            "x",
            [],
          ]) {
            const misfit = yield* bridge.act(
              {
                steps: [
                  { ref: "Project settings", action: "deleteProject", args },
                ],
              },
              {
                allow: (req) => {
                  prompts.push(req.confirm);
                  return true;
                },
              },
            );
            expect(misfit).toMatchObject({ ok: false, completed: 0 });
            expect(misfit.error?.message).toStartWith(
              'Invalid args for "deleteProject"',
            );
            expect(prompts).toHaveLength(1);
            expect(play.root.model()?.deleted).toBe(false);
          }
          expect(
            bridge
              .snapshot()[0]
              ?.actions.find((action) => action.name === "deleteProject")
              ?.inputSchema,
          ).toEqual({ type: "object", additionalProperties: false });

          // allow returns true => runs and disables deleteProject afterwards
          const approved = yield* bridge.act(
            { steps: [{ ref: "Project settings", action: "deleteProject" }] },
            { allow: () => true },
          );
          expect(approved.ok).toBe(true);
          expect(play.root.model()?.deleted).toBe(true);
          assertActionNotDiscoverable(bridge, selector);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("hidden controls vanish from snapshot and act, and source='agent' lets update enforce policy", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {
            lockedForAgents: true,
          });
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          // Agent edit blocked by component policy, human edit still works
          yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setName",
                args: { name: "Hijacked" },
              },
            ],
          });
          expect(play.root.model()?.name).toBe("Default project");
          yield* play
            .expect(HtmlLocator.role("status"))
            .toHaveText("Agent edits are blocked by workspace policy");

          yield* play.type(
            HtmlLocator.role("textbox", { name: "Project name" }),
            "Human edit",
          );
          expect(play.root.model()?.name).toBe("Human edit");

          // Showing recovery codes hides the component from agents completely
          play.root.send(SettingsMessage.ToggledRecoveryCodes());
          yield* TestHost.settle;
          expect(bridge.snapshot()).toEqual([]);
          const hiddenAttempt = yield* bridge.act({
            steps: [
              {
                ref: "Project settings",
                action: "setWeeklyDigest",
                args: { enabled: true },
              },
            ],
          });
          expect(hiddenAttempt.ok).toBe(false);
          expect(hiddenAttempt.state).toEqual([]);
          expect(hiddenAttempt.error?.message).toContain("No visible control");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("registerWebMcp registers tools on ModelContext, runs act through WebMCP, and cleans up on Scope close", async () => {
    const registered: Array<{
      tool: AgentBridge.ModelContextTool;
      signal?: AbortSignal | undefined;
    }> = [];
    const fakeContext: AgentBridge.ModelContext = {
      registerTool: (tool, opts) => {
        registered.push({ tool, signal: opts?.signal });
      },
    };

    await run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          yield* bridge.registerWebMcp(fakeContext, {
            prefix: "app_",
            allow: () => true,
          });

          expect(registered.map((r) => r.tool.name)).toEqual([
            "app_snapshot",
            "app_query",
            "app_act",
          ]);
          expect(registered.every((r) => r.signal?.aborted === false)).toBe(
            true,
          );

          const actTool = registered.find(
            (r) => r.tool.name === "app_act",
          )?.tool;
          if (actTool === undefined) {
            return yield* Effect.fail("Expected app_act tool to be registered");
          }
          const res = yield* Effect.promise(() =>
            actTool.execute({
              steps: [
                {
                  ref: "Project settings",
                  action: "setName",
                  args: { name: "Via WebMCP" },
                },
              ],
            }),
          );
          expect(res).toMatchObject({
            ok: true,
            completed: 1,
            state: [
              {
                ref: "/ProjectSettings",
                label: "Project settings",
                state: { name: "Via WebMCP", apiKey: "[Redacted]" },
              },
            ],
          });
          expect(play.root.model()?.name).toBe("Via WebMCP");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    );

    // Scope closed => every registered WebMCP tool aborted cleanly
    expect(registered.every((r) => r.signal?.aborted === true)).toBe(true);
  });

  test("the act tool refuses a batch with a malformed step before any step runs", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);
          const actTool = bridge.tools().find((tool) => tool.name === "ui_act");
          if (actTool === undefined) {
            return yield* Effect.fail("Expected a ui_act tool");
          }
          const before = play.root.model()?.name;
          const rename = (name: string) => ({
            ref: "Project settings",
            action: "setName",
            args: { name },
          });
          const secret = "sk-malformed-step-secret";

          const malformedSteps: ReadonlyArray<unknown> = [
            { action: "setName", args: { name: secret } },
            { ref: "Project settings", args: { name: secret } },
            { ref: 7, action: "setName", args: { name: secret } },
            { ref: "Project settings", action: null },
            {
              ref: "Project settings",
              action: "setName",
              arguments: { name: secret },
            },
            secret,
            null,
          ];
          for (const malformed of malformedSteps) {
            const result = yield* Effect.promise(() =>
              actTool.execute({
                steps: [rename("Must not run"), malformed, rename("Nor this")],
              }),
            );
            expect(result).toMatchObject({
              ok: false,
              completed: 0,
              state: [{ label: "Project settings", state: { name: before } }],
              error: {
                step: 1,
                message:
                  'Expected a step with a string "ref", a string "action", optional "args" and nothing else. No step ran.',
              },
            });
            expect(JSON.stringify(result)).not.toContain(secret);
            expect(play.root.model()?.name).toBe(before);
          }

          const malformedInputs: ReadonlyArray<unknown> = [
            undefined,
            {},
            { steps: rename("Not in an array") },
            { steps: [rename("Must not run")], step: rename(secret) },
          ];
          for (const malformed of malformedInputs) {
            const result = yield* Effect.promise(() =>
              actTool.execute(malformed),
            );
            expect(result).toMatchObject({
              ok: false,
              completed: 0,
              error: {
                step: 0,
                message:
                  'Expected an object with only "steps", an array of steps. No step ran.',
              },
            });
            expect(JSON.stringify(result)).not.toContain(secret);
            expect(play.root.model()?.name).toBe(before);
          }

          const accepted = yield* Effect.promise(() =>
            actTool.execute({ steps: [rename("First"), rename("Second")] }),
          );
          expect(accepted).toMatchObject({ ok: true, completed: 2 });
          expect(play.root.model()?.name).toBe("Second");

          const emptyBatch = yield* Effect.promise(() =>
            actTool.execute({ steps: [] }),
          );
          expect(emptyBatch).toMatchObject({ ok: true, completed: 0 });

          // Missing and null args reach the action, whose own schema and gate then decide.
          for (const args of [{}, { args: null }]) {
            const gated = yield* Effect.promise(() =>
              actTool.execute({
                steps: [
                  { ref: "Project settings", action: "deleteProject", ...args },
                ],
              }),
            );
            expect(gated).toMatchObject({
              ok: false,
              completed: 0,
              error: {
                step: 0,
                message: 'Needs a person: Deletes "Second" and all its files',
              },
            });
          }
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ProjectSettingsAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("secret actions return a fixed decode error without forwarding schema details in visible and hidden paths", () =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const secretFail = yield* bridge.act({
            steps: [
              {
                ref: "Secret settings",
                action: "setCustomSecret",
                args: { token: "bad" },
              },
            ],
          });
          expect(secretFail.ok).toBe(false);
          expect(secretFail.error?.message).toBe(
            'Invalid args for "setCustomSecret"',
          );
          expect(secretFail.error?.message).not.toContain(
            "CANARY_VISIBLE_SECRET",
          );

          const publicFail = yield* bridge.act({
            steps: [
              {
                ref: "Secret settings",
                action: "setPublicName",
                args: { name: "bad" },
              },
            ],
          });
          expect(publicFail.ok).toBe(false);
          expect(publicFail.error?.message).toContain("CANARY_PUBLIC_DETAIL");

          play.root.send(SettingsMessage.ToggledRecoveryCodes());
          yield* TestHost.settle;
          const hiddenFail = yield* bridge.act({
            steps: [
              {
                ref: "Secret settings",
                action: "setHiddenSecret",
                args: { token: "bad" },
              },
            ],
          });
          expect(hiddenFail.ok).toBe(false);
          expect(hiddenFail.revealed).toBeUndefined();
          expect(hiddenFail.error?.message).toBe(
            'Invalid args for "setHiddenSecret"',
          );
          expect(hiddenFail.error?.message).not.toContain(
            "CANARY_HIDDEN_SECRET",
          );
          expect(play.root.model()?.showingRecoveryCodes).toBe(true);

          const hiddenPublicFail = yield* bridge.act({
            steps: [
              {
                ref: "Secret settings",
                action: "setPublicName",
                args: { name: "bad" },
              },
            ],
          });
          expect(hiddenPublicFail.ok).toBe(false);
          expect(hiddenPublicFail.revealed).toBeUndefined();
          expect(hiddenPublicFail.error?.message).toContain(
            "CANARY_PUBLIC_DETAIL",
          );
          expect(play.root.model()?.showingRecoveryCodes).toBe(true);

          const audit = bridge.audit();
          expect(JSON.stringify(audit)).not.toContain("CANARY_VISIBLE_SECRET");
          expect(JSON.stringify(audit)).not.toContain("CANARY_HIDDEN_SECRET");
          expect(audit[0]).toMatchObject({
            action: "setCustomSecret",
            secret: true,
            args: "[Redacted]",
            ok: false,
            error: 'Invalid args for "setCustomSecret"',
          });
          expect(audit[1]).toMatchObject({
            action: "setPublicName",
            secret: false,
            ok: false,
          });
          expect(audit[1]?.error).toContain("CANARY_PUBLIC_DETAIL");
          expect(audit[2]).toMatchObject({
            action: "setHiddenSecret",
            secret: true,
            args: "[Redacted]",
            ok: false,
            error: 'Invalid args for "setHiddenSecret"',
          });
          expect(audit[3]).toMatchObject({
            action: "setPublicName",
            secret: false,
            ok: false,
          });
          expect(audit[3]?.error).toContain("CANARY_PUBLIC_DETAIL");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({
                contracts: [
                  AgentBridge.expose(ProjectSettings, {
                    label: "Secret settings",
                    hidden: (model) => model.showingRecoveryCodes,
                    revealedBy: {
                      container: "Secret settings",
                      action: "setPublicName",
                    },
                    state: () => ({}),
                    actions: {
                      setCustomSecret: {
                        description: "Update secret token",
                        secret: true,
                        args: Schema.Struct({
                          token: Schema.RedactedFromValue(
                            Schema.String.check(
                              Schema.isMinLength(12, {
                                message: "CANARY_VISIBLE_SECRET",
                              }),
                            ),
                          ),
                        }),
                        toMessage: ({ token }, { source }) =>
                          SettingsMessage.UpdatedApiKey({
                            apiKey: token,
                            source,
                          }),
                      },
                      setHiddenSecret: {
                        description: "Update hidden secret token",
                        secret: true,
                        args: Schema.Struct({
                          token: Schema.RedactedFromValue(
                            Schema.String.check(
                              Schema.isMinLength(12, {
                                message: "CANARY_HIDDEN_SECRET",
                              }),
                            ),
                          ),
                        }),
                        toMessage: ({ token }, { source }) =>
                          SettingsMessage.UpdatedApiKey({
                            apiKey: token,
                            source,
                          }),
                      },
                      setPublicName: {
                        description: "Update public name",
                        args: Schema.Struct({
                          name: Schema.String.check(
                            Schema.isMinLength(12, {
                              message: "CANARY_PUBLIC_DETAIL",
                            }),
                          ),
                        }),
                        toMessage: ({ name }, { source }) =>
                          SettingsMessage.UpdatedName({ name, source }),
                      },
                    },
                  }),
                ],
              }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    ));

  test("snapshot keeps exact dynamic confirm for no-arg actions and advertises a generic prompt when an action takes args", () => {
    let argConfirmCalls = 0;
    const ConfirmSnapshotAgent = AgentBridge.expose(ProjectSettings, {
      label: "Confirm settings",
      state: (model) => ({ name: model.name }),
      actions: {
        deleteById: {
          description: "Delete an item by ID",
          args: Schema.Struct({ id: Schema.String }),
          confirm: (_model, { id }) => {
            argConfirmCalls++;
            return `Delete ${id}`;
          },
          toMessage: (_args, { source }) =>
            SettingsMessage.DeletedProject({ source }),
        },
        deleteCurrent: {
          description: "Delete the current project",
          args: Schema.Struct({}),
          confirm: (model) => `Deletes "${model.name}"`,
          toMessage: (_args, { source }) =>
            SettingsMessage.DeletedProject({ source }),
        },
        deleteThrowing: {
          description: "Delete with a failing dynamic confirm",
          args: Schema.Struct({}),
          confirm: () => {
            throw new Error("confirm-failed");
          },
          toMessage: (_args, { source }) =>
            SettingsMessage.DeletedProject({ source }),
        },
        renameStatic: {
          description: "Rename with static confirmation",
          args: Schema.Struct({ name: Schema.String }),
          confirm: "Rename project?",
          toMessage: ({ name }, { source }) =>
            SettingsMessage.UpdatedName({ name, source }),
        },
      },
    });

    return run(
      Effect.scoped(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(ProjectSettings, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const actions = bridge.snapshot()[0]?.actions ?? [];
          const confirmOf = (name: string) =>
            actions.find((action) => action.name === name)?.confirm;

          expect(confirmOf("deleteById")).toBe("Confirmation required");
          expect(argConfirmCalls).toBe(0);
          expect(confirmOf("deleteCurrent")).toBe('Deletes "Default project"');
          expect(confirmOf("deleteThrowing")).toBe("Confirmation required");
          expect(confirmOf("renameStatic")).toBe("Rename project?");

          const blocked = yield* bridge.act({
            steps: [
              {
                ref: "Confirm settings",
                action: "deleteById",
                args: { id: "item-7" },
              },
            ],
          });
          expect(blocked.ok).toBe(false);
          expect(blocked.error?.message).toBe("Needs a person: Delete item-7");
          expect(argConfirmCalls).toBe(1);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              AgentBridge.layer({ contracts: [ConfirmSnapshotAgent] }),
              TestHost.layer(),
              TestClock.layer(),
            ),
          ),
        ),
      ),
    );
  });
});
