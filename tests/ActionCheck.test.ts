import { describe, expect, test } from "vite-plus/test";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import type { Redacted } from "effect";
import { Effect, Exit, Layer, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";
import * as AgentBridge from "../src/index.ts";

const Row = Schema.Struct({ id: Schema.String, label: Schema.String });
const QueueMsg = UiSchema.TaggedEnum({
  SetRows: { rows: Schema.Array(Row) },
  SetHidden: { hidden: Schema.Boolean },
  SetEnabled: { enabled: Schema.Boolean },
  Opened: { id: Schema.String },
  Deleted: { id: Schema.String },
  SavedToken: { token: Schema.Redacted(Schema.String) },
  NoopPing: {},
});

const QueueWidget = Html.component({
  name: "QueueWidget",
  model: Schema.Struct({
    rows: Schema.Array(Row),
    hidden: Schema.Boolean,
    enabled: Schema.Boolean,
    selectedId: Schema.NullOr(Schema.String),
    deletedIds: Schema.Array(Schema.String),
    dispatches: Schema.Finite,
  }),
  message: QueueMsg,
}).make({
  init: () => ({
    rows: [
      { id: "gone", label: "Payroll reviewer" },
      { id: "live", label: "Payroll reviewer" },
    ],
    hidden: false,
    enabled: true,
    selectedId: null,
    deletedIds: [],
    dispatches: 0,
  }),
  update: {
    SetRows: ($, { rows }) => $.evolve({ rows }),
    SetHidden: ($, { hidden }) => $.evolve({ hidden }),
    SetEnabled: ($, { enabled }) => $.evolve({ enabled }),
    Opened: ($, { id }) =>
      $.model.rows.some((row) => row.id === id)
        ? $.evolve({ selectedId: id, dispatches: $.model.dispatches + 1 })
        : $,
    Deleted: ($, { id }) =>
      $.evolve({
        rows: $.model.rows.filter((row) => row.id !== id),
        deletedIds: [...$.model.deletedIds, id],
        dispatches: $.model.dispatches + 1,
      }),
    SavedToken: ($) => $.evolve({ dispatches: $.model.dispatches + 1 }),
    NoopPing: ($) => $,
  },
  view: (h, model) =>
    h.p.attr("role", "status").children(model.selectedId ?? "none"),
});

const QueueContract = AgentBridge.expose(QueueWidget, {
  label: "Review queue",
  hidden: (model) => model.hidden,
  rows: (model) => ({ status: "ready", rows: model.rows }),
  state: (model) => ({
    selectedId: model.selectedId,
    deletedIds: model.deletedIds,
  }),
  actions: {
    openRow: {
      description: "Open a row from the queue",
      args: Schema.Struct({ id: Schema.String }),
      enabled: (model) => model.enabled && model.rows.length > 0,
      check: (model, { id }: { id: string }) =>
        model.rows.some((row) => row.id === id)
          ? undefined
          : "This review is no longer in the queue. Search again.",
      toMessage: ({ id }: { id: string }) => QueueMsg.Opened({ id }),
    },
    selectRow: {
      description: "Select a row and verify the selection",
      args: Schema.Struct({ id: Schema.Trim }),
      toMessage: ({ id }) => QueueMsg.Opened({ id }),
      verify: (model, { id }) => model.selectedId === id,
    },
    hideQueue: {
      description: "Hide the queue with no active selection",
      args: Schema.Struct({}),
      toMessage: () => QueueMsg.SetHidden({ hidden: true }),
      verify: (model) => model.hidden && model.selectedId === null,
    },
    deleteRow: {
      description: "Delete a row from the queue",
      args: Schema.Struct({ id: Schema.String }),
      enabled: (model) => model.enabled && model.rows.length > 0,
      confirm: (model, { id }: { id: string }) => {
        const match = model.rows.find((row) => row.id === id);
        return `Delete ${match?.label ?? id}`;
      },
      check: (model, { id }: { id: string }) =>
        model.rows.some((row) => row.id === id)
          ? undefined
          : "This review is no longer in the queue. Search again.",
      toMessage: ({ id }: { id: string }) => QueueMsg.Deleted({ id }),
    },
    setSecretToken: {
      description: "Save a secret token for a live row",
      secret: true,
      confirm: "Save the token?",
      args: Schema.Struct({
        id: Schema.String,
        token: Schema.RedactedFromValue(Schema.String),
      }),
      check: (model, { id }: { id: string }) =>
        model.rows.some((row) => row.id === id)
          ? undefined
          : "Unknown target row.",
      toMessage: ({ token }: { token: Redacted.Redacted<string> }) =>
        QueueMsg.SavedToken({ token }),
      verify: () => {
        throw new Error("private verification detail");
      },
    },
    blankRejection: {
      description: "Action whose check returns whitespace",
      args: Schema.Struct({}),
      check: () => "   ",
      toMessage: () => QueueMsg.NoopPing(),
    },
    ping: {
      description: "Legitimate repeat with no check",
      args: Schema.Struct({}),
      toMessage: () => QueueMsg.NoopPing(),
    },
  },
});

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const provideQueue = <A, E, R>(
  effect: Effect.Effect<
    A,
    E,
    R | AgentBridge.AgentBridgeService | TestHost.TestHost | TestClock.TestClock
  >,
  logSize?: number,
) =>
  Effect.scoped(effect).pipe(
    Effect.provide(
      Layer.mergeAll(
        AgentBridge.layer({ contracts: [QueueContract] }),
        TestHost.layer({ logSize }),
        TestClock.layer(),
      ),
    ),
  );

describe("AgentActionSpec.verify", () => {
  const select = (id: string) => ({
    ref: "Review queue",
    action: "selectRow",
    args: { id },
  });

  test("checks the decoded ID after dispatch and stops before the next selection when the app ignores a row", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const result = yield* bridge.act({
            steps: [select(" live "), select("missing"), select("gone")],
          });
          const message = 'Could not verify the result of action "selectRow"';
          expect(result).toMatchObject({
            ok: false,
            completed: 1,
            error: { step: 1, message },
            state: [{ state: { selectedId: "live" } }],
          });
          expect(play.root.model()?.selectedId).toBe("live");
          expect(bridge.audit()).toMatchObject([
            { action: "selectRow", args: { id: "live" }, ok: true },
            {
              action: "selectRow",
              args: { id: "missing" },
              ok: false,
              error: message,
            },
          ]);
        }),
      ),
    ));

  test("checks the live selection after updates fall out of the test log", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);
          const first = yield* bridge.act({ steps: [select("live")] });
          expect(first.completed).toBe(1);

          play.root.send(QueueMsg.Opened({ id: "gone" }));
          play.root.send(QueueMsg.Deleted({ id: "live" }));
          yield* TestHost.settle;
          yield* HtmlPlay.make(QueueWidget, {});
          expect(play.root.log()).toHaveLength(0);
          expect(bridge.snapshot()[0]?.state).toMatchObject({
            selectedId: "gone",
            deletedIds: ["live"],
          });

          const result = yield* bridge.act({
            steps: [select("gone"), select("live"), select("gone")],
          });
          expect(result).toMatchObject({
            ok: false,
            completed: 1,
            error: { step: 1 },
            state: [{ state: { selectedId: "gone", deletedIds: ["live"] } }],
          });
          expect(bridge.audit().map(({ ok }) => ok)).toEqual([
            true,
            true,
            false,
          ]);
        }),
        2,
      ),
    ));

  test("verifies a control that hid itself without returning its state", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const result = yield* bridge.act({
            steps: [{ ref: "Review queue", action: "hideQueue" }],
          });
          expect(result).toEqual({ ok: true, completed: 1, state: [] });
          expect(play.root.model()?.hidden).toBe(true);
        }),
      ),
    ));

  test("stops when a hidden queue still has a selection", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);
          const result = yield* bridge.act({
            steps: [
              select("live"),
              { ref: "Review queue", action: "hideQueue" },
            ],
          });
          expect(result).toMatchObject({
            ok: false,
            completed: 1,
            error: { step: 1 },
            state: [],
          });
          expect(play.root.model()?.hidden).toBe(true);
        }),
      ),
    ));

  test.each(["together", "separate", "same-session dispatcher"])(
    "rejects a removed control (%s)",
    (lifetime) =>
      run(
        provideQueue(
          Effect.gen(function* () {
            const bridge = yield* AgentBridge.AgentBridgeService;
            const scope = yield* Scope.fork(yield* Scope.Scope);
            const play = yield* HtmlPlay.make(QueueWidget, {}).pipe(
              Scope.provide(scope),
            );
            play.root.send(QueueMsg.Opened({ id: "live" }));
            yield* TestHost.settle;
            expect(play.root.model()?.selectedId).toBe("live");
            bridge.attachDispatcher({
              session:
                lifetime === "same-session dispatcher"
                  ? play.root.session
                  : undefined,
              dispatch: () =>
                Scope.close(scope, Exit.void).pipe(Effect.as(true)),
            });
            const attach = AgentBridge.attachTestRoot(bridge, play.root);
            yield* lifetime === "separate"
              ? attach
              : attach.pipe(Scope.provide(scope));

            const result = yield* bridge.act({ steps: [select("live")] });
            expect(result).toEqual({
              ok: false,
              completed: 0,
              error: {
                step: 0,
                message: 'Could not verify the result of action "selectRow"',
              },
              state: [],
            });
            expect(bridge.audit()).toMatchObject([{ ok: false }]);
          }),
        ),
      ),
  );

  test("ignores a closed queue even when its unmount has left the log", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const scope = yield* Scope.fork(yield* Scope.Scope);
          const old = yield* HtmlPlay.make(QueueWidget, {}).pipe(
            Scope.provide(scope),
          );
          yield* AgentBridge.attachTestRoot(bridge, old.root);
          yield* Scope.close(scope, Exit.void);
          const current = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, current.root);
          expect(old.root.log()).toHaveLength(0);
          const result = yield* bridge.act({ steps: [select("live")] });
          expect(result.completed).toBe(1);
          expect(current.root.model()?.selectedId).toBe("live");
        }),
        2,
      ),
    ));

  test("reattaches a live queue after its entire history has expired", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const scope = yield* Scope.fork(yield* Scope.Scope);
          const { root } = yield* HtmlPlay.make(QueueWidget, {}).pipe(
            Scope.provide(scope),
          );
          const attach = AgentBridge.attachTestRoot(bridge, root);
          yield* Effect.scoped(attach);
          expect(bridge.snapshot()).toEqual([]);

          root.send(QueueMsg.Opened({ id: "gone" }));
          yield* TestHost.settle;
          yield* HtmlPlay.make(QueueWidget, {});
          expect(root.log()).toHaveLength(0);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* attach;
              expect(bridge.snapshot()[0]?.state).toMatchObject({
                selectedId: "gone",
              });
              const result = yield* bridge.act({
                steps: [
                  { ref: root.path, action: "openRow", args: { id: "live" } },
                  select("gone"),
                ],
              });
              expect(result.completed).toBe(2);
              expect(root.model()?.dispatches).toBe(3);
              expect(root.model()?.selectedId).toBe("gone");
            }),
          );
          expect(bridge.snapshot()).toEqual([]);
          yield* Scope.close(scope, Exit.void);
          yield* HtmlPlay.make(QueueWidget, {});
          yield* attach;
          expect(bridge.snapshot()).toEqual([]);
        }),
        2,
      ),
    ));

  test("only live roots compete for the same ref after a queue reopens", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const mount = Effect.gen(function* () {
            const play = yield* HtmlPlay.make(QueueWidget, {});
            yield* AgentBridge.attachTestRoot(bridge, play.root);
            return play.root;
          });
          yield* Effect.scoped(mount);
          const current = yield* mount;
          yield* Effect.scoped(AgentBridge.attachTestRoot(bridge, current));
          const ping = { ref: current.path, action: "ping" };
          expect(yield* bridge.act({ steps: [ping] })).toMatchObject({
            ok: true,
            completed: 1,
          });
          yield* mount;
          const result = yield* bridge.act({ steps: [ping] });
          expect(result).toMatchObject({ ok: false, completed: 0 });
          expect(result.error?.step).toBe(0);
          expect(result.error?.message).toMatch(/ambiguous/i);
        }),
      ),
    ));

  test("keeps a thrown verification private and audits the approved dispatch as failed", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const result = yield* bridge.act(
            {
              steps: [
                {
                  ref: "Review queue",
                  action: "setSecretToken",
                  args: { id: "live", token: "private token" },
                },
                select("live"),
              ],
            },
            { allow: () => true },
          );
          const message =
            'Could not verify the result of action "setSecretToken"';
          expect(result).toMatchObject({
            ok: false,
            completed: 0,
            error: { step: 0, message },
            state: [{ state: { selectedId: null } }],
          });
          expect(play.root.model()?.dispatches).toBe(1);
          expect(bridge.audit()).toMatchObject([
            {
              action: "setSecretToken",
              secret: true,
              args: "[Redacted]",
              confirmed: true,
              ok: false,
              error: message,
            },
          ]);
          expect(JSON.stringify([result, bridge.audit()])).not.toContain(
            "private",
          );
        }),
      ),
    ));
});

describe("AgentActionSpec.check", () => {
  test("refuses a removed row ID, stops the batch before the live ID, and accepts a fresh live call", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          expect(
            bridge.queryRows({ ref: "Review queue", text: "Payroll" }),
          ).toEqual({
            status: "ready",
            rows: [
              { id: "gone", label: "Payroll reviewer" },
              { id: "live", label: "Payroll reviewer" },
            ],
            more: false,
          });

          play.root.send(
            QueueMsg.SetRows({
              rows: [{ id: "live", label: "Payroll reviewer" }],
            }),
          );
          yield* TestHost.settle;

          const batch = yield* bridge.act({
            steps: [
              { ref: "Review queue", action: "openRow", args: { id: "gone" } },
              { ref: "Review queue", action: "openRow", args: { id: "live" } },
            ],
          });
          expect(batch).toMatchObject({
            ok: false,
            completed: 0,
            error: {
              step: 0,
              message: "This review is no longer in the queue. Search again.",
            },
          });
          expect(play.root.model()?.selectedId).toBeNull();
          expect(play.root.model()?.dispatches).toBe(0);
          expect(bridge.audit()).toEqual([
            {
              ref: "/QueueWidget",
              label: "Review queue",
              action: "openRow",
              secret: false,
              args: { id: "gone" },
              confirmed: false,
              ok: false,
              error: "This review is no longer in the queue. Search again.",
            },
          ]);

          const fresh = yield* bridge.act({
            steps: [
              { ref: "Review queue", action: "openRow", args: { id: "live" } },
            ],
          });
          expect(fresh).toMatchObject({
            ok: true,
            completed: 1,
            state: [
              {
                ref: "/QueueWidget",
                label: "Review queue",
                state: { selectedId: "live", deletedIds: [] },
              },
            ],
          });
          expect(play.root.model()?.selectedId).toBe("live");
          expect(play.root.model()?.dispatches).toBe(1);
        }),
      ),
    ));

  test("counts earlier accepted steps when a later step fails check and skips subsequent steps", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          play.root.send(
            QueueMsg.SetRows({
              rows: [{ id: "live", label: "Payroll reviewer" }],
            }),
          );
          yield* TestHost.settle;

          const result = yield* bridge.act({
            steps: [
              { ref: "Review queue", action: "openRow", args: { id: "live" } },
              { ref: "Review queue", action: "openRow", args: { id: "gone" } },
              { ref: "Review queue", action: "openRow", args: { id: "live" } },
            ],
          });
          expect(result).toMatchObject({
            ok: false,
            completed: 1,
            error: {
              step: 1,
              message: "This review is no longer in the queue. Search again.",
            },
            state: [
              {
                ref: "/QueueWidget",
                label: "Review queue",
                state: { selectedId: "live", deletedIds: [] },
              },
            ],
          });
          expect(play.root.model()?.selectedId).toBe("live");
          expect(play.root.model()?.dispatches).toBe(1);
          expect(bridge.audit()).toEqual([
            {
              ref: "/QueueWidget",
              label: "Review queue",
              action: "openRow",
              secret: false,
              args: { id: "live" },
              confirmed: false,
              ok: true,
            },
            {
              ref: "/QueueWidget",
              label: "Review queue",
              action: "openRow",
              secret: false,
              args: { id: "gone" },
              confirmed: false,
              ok: false,
              error: "This review is no longer in the queue. Search again.",
            },
          ]);
        }),
      ),
    ));

  test("runs check before human confirmation and rechecks row, enabled, and hidden state after async approval", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const services = yield* Effect.context<TestHost.TestHost>();
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const settle = () => Effect.runPromiseWith(services)(TestHost.settle);

          play.root.send(
            QueueMsg.SetRows({
              rows: [{ id: "live", label: "Payroll reviewer" }],
            }),
          );
          yield* TestHost.settle;

          let allowCalls = 0;
          const rejectedBeforeConfirm = yield* bridge.act(
            {
              steps: [
                {
                  ref: "Review queue",
                  action: "deleteRow",
                  args: { id: "gone" },
                },
              ],
            },
            {
              allow: () => {
                allowCalls++;
                return true;
              },
            },
          );
          expect(rejectedBeforeConfirm).toMatchObject({
            ok: false,
            completed: 0,
            error: {
              step: 0,
              message: "This review is no longer in the queue. Search again.",
            },
          });
          expect(allowCalls).toBe(0);

          const vanishedDuringApproval = yield* bridge.act(
            {
              steps: [
                {
                  ref: "Review queue",
                  action: "deleteRow",
                  args: { id: "live" },
                },
                {
                  ref: "Review queue",
                  action: "openRow",
                  args: { id: "other" },
                },
              ],
            },
            {
              allow: async () => {
                allowCalls++;
                play.root.send(
                  QueueMsg.SetRows({
                    rows: [{ id: "other", label: "Other row" }],
                  }),
                );
                await settle();
                return true;
              },
            },
          );
          expect(allowCalls).toBe(1);
          expect(vanishedDuringApproval).toMatchObject({
            ok: false,
            completed: 0,
            error: {
              step: 0,
              message: "This review is no longer in the queue. Search again.",
            },
          });
          expect(play.root.model()?.deletedIds).toEqual([]);
          expect(play.root.model()?.selectedId).toBeNull();
          expect(bridge.audit().at(-1)).toMatchObject({
            action: "deleteRow",
            confirmed: true,
            ok: false,
            error: "This review is no longer in the queue. Search again.",
          });

          const disabledDuringApproval = yield* bridge.act(
            {
              steps: [
                {
                  ref: "Review queue",
                  action: "deleteRow",
                  args: { id: "other" },
                },
              ],
            },
            {
              allow: async () => {
                play.root.send(QueueMsg.SetEnabled({ enabled: false }));
                await settle();
                return true;
              },
            },
          );
          expect(disabledDuringApproval).toMatchObject({
            ok: false,
            completed: 0,
            error: {
              step: 0,
              message: 'Action "deleteRow" is currently disabled',
            },
          });
          expect(play.root.model()?.deletedIds).toEqual([]);
          expect(bridge.audit().at(-1)).toMatchObject({
            action: "deleteRow",
            confirmed: true,
            ok: false,
            error: 'Action "deleteRow" is currently disabled',
          });

          play.root.send(QueueMsg.SetEnabled({ enabled: true }));
          yield* TestHost.settle;
          const hiddenDuringApproval = yield* bridge.act(
            {
              steps: [
                {
                  ref: "Review queue",
                  action: "deleteRow",
                  args: { id: "other" },
                },
              ],
            },
            {
              allow: async () => {
                play.root.send(QueueMsg.SetHidden({ hidden: true }));
                await settle();
                return true;
              },
            },
          );
          expect(hiddenDuringApproval).toEqual({
            ok: false,
            completed: 0,
            state: [],
            error: {
              step: 0,
              message: 'No visible control matches ref "Review queue"',
            },
          });
          expect(play.root.model()?.deletedIds).toEqual([]);
          expect(bridge.audit().at(-1)).toMatchObject({
            action: "deleteRow",
            confirmed: true,
            ok: false,
            error: 'No visible control matches ref "Review queue"',
          });
        }),
      ),
    ));

  test("redacts secret args on check failure, fails closed on blank check string, and keeps unchecked repeats working", () =>
    run(
      provideQueue(
        Effect.gen(function* () {
          const bridge = yield* AgentBridge.AgentBridgeService;
          const play = yield* HtmlPlay.make(QueueWidget, {});
          yield* AgentBridge.attachTestRoot(bridge, play.root);

          const secretFail = yield* bridge.act({
            steps: [
              {
                ref: "Review queue",
                action: "setSecretToken",
                args: { id: "missing", token: "sk-must-never-leak" },
              },
            ],
          });
          expect(secretFail).toMatchObject({
            ok: false,
            completed: 0,
            error: { step: 0, message: "Unknown target row." },
          });
          expect(JSON.stringify(secretFail)).not.toContain(
            "sk-must-never-leak",
          );
          expect(JSON.stringify(bridge.audit())).not.toContain(
            "sk-must-never-leak",
          );
          expect(bridge.audit().at(-1)).toMatchObject({
            action: "setSecretToken",
            secret: true,
            args: "[Redacted]",
            ok: false,
            error: "Unknown target row.",
          });

          const blankFail = yield* bridge.act({
            steps: [{ ref: "Review queue", action: "blankRejection" }],
          });
          expect(blankFail).toMatchObject({
            ok: false,
            completed: 0,
            error: {
              step: 0,
              message:
                'Action "blankRejection" cannot run with these arguments',
            },
          });

          const repeats = yield* bridge.act({
            steps: [
              { ref: "Review queue", action: "ping" },
              { ref: "Review queue", action: "ping" },
            ],
          });
          expect(repeats).toMatchObject({ ok: true, completed: 2 });
        }),
      ),
    ));

  test("refuses dispatch when target label or confirmation text changes independently during async approval, and checks hidden before reading label", () => {
    const LabelOnlyContract = AgentBridge.expose(QueueWidget, {
      label: (model) => {
        const first = model.rows[0];
        if (first === undefined)
          throw new Error("label must not be read when hidden");
        return first.label;
      },
      hidden: (model) => model.rows.length === 0,
      state: (model) => ({ deletedIds: model.deletedIds }),
      actions: {
        deleteActive: {
          description: "Delete the active project",
          args: Schema.Struct({}),
          confirm: "Delete the active project",
          toMessage: () => QueueMsg.Deleted({ id: "live" }),
        },
      },
    });
    const ConfirmOnlyContract = AgentBridge.expose(QueueWidget, {
      label: "Project panel",
      state: (model) => ({ deletedIds: model.deletedIds }),
      actions: {
        deleteActive: {
          description: "Delete the active project",
          args: Schema.Struct({}),
          confirm: (model) => `Delete ${model.rows[0]?.label ?? "unknown"}`,
          toMessage: () => QueueMsg.Deleted({ id: "live" }),
        },
      },
    });

    return run(
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const bridge = yield* AgentBridge.AgentBridgeService;
            const services = yield* Effect.context<TestHost.TestHost>();
            const play = yield* HtmlPlay.make(QueueWidget, {});
            yield* AgentBridge.attachTestRoot(bridge, play.root);

            const settle = () =>
              Effect.runPromiseWith(services)(TestHost.settle);

            play.root.send(
              QueueMsg.SetRows({ rows: [{ id: "live", label: "Project A" }] }),
            );
            yield* TestHost.settle;

            const labelChanged = yield* bridge.act(
              { steps: [{ ref: "Project A", action: "deleteActive" }] },
              {
                allow: async (request) => {
                  expect(request.label).toBe("Project A");
                  expect(request.confirm).toBe("Delete the active project");
                  play.root.send(
                    QueueMsg.SetRows({
                      rows: [{ id: "live", label: "Project B" }],
                    }),
                  );
                  await settle();
                  return true;
                },
              },
            );
            expect(labelChanged).toMatchObject({
              ok: false,
              completed: 0,
              error: {
                step: 0,
                message:
                  'Approval for "deleteActive" on "Project A" is stale because the target changed. Ask the person again.',
              },
            });
            expect(play.root.model()?.deletedIds).toEqual([]);
            expect(bridge.audit().at(-1)).toMatchObject({
              label: "Project A",
              action: "deleteActive",
              confirmed: true,
              ok: false,
              error:
                'Approval for "deleteActive" on "Project A" is stale because the target changed. Ask the person again.',
            });

            const hiddenWhileApproving = yield* bridge.act(
              { steps: [{ ref: "Project B", action: "deleteActive" }] },
              {
                allow: async () => {
                  play.root.send(QueueMsg.SetRows({ rows: [] }));
                  await settle();
                  return true;
                },
              },
            );
            expect(hiddenWhileApproving).toEqual({
              ok: false,
              completed: 0,
              state: [],
              error: {
                step: 0,
                message: 'No visible control matches ref "Project B"',
              },
            });
            expect(play.root.model()?.deletedIds).toEqual([]);
            expect(bridge.audit().at(-1)).toMatchObject({
              label: "Project B",
              action: "deleteActive",
              confirmed: true,
              ok: false,
              error: 'No visible control matches ref "Project B"',
            });
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                AgentBridge.layer({ contracts: [LabelOnlyContract] }),
                TestHost.layer(),
                TestClock.layer(),
              ),
            ),
          ),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const bridge = yield* AgentBridge.AgentBridgeService;
            const services = yield* Effect.context<TestHost.TestHost>();
            const play = yield* HtmlPlay.make(QueueWidget, {});
            yield* AgentBridge.attachTestRoot(bridge, play.root);

            const settle = () =>
              Effect.runPromiseWith(services)(TestHost.settle);

            play.root.send(
              QueueMsg.SetRows({ rows: [{ id: "live", label: "Project A" }] }),
            );
            yield* TestHost.settle;

            const confirmChanged = yield* bridge.act(
              { steps: [{ ref: "Project panel", action: "deleteActive" }] },
              {
                allow: async (request) => {
                  expect(request.label).toBe("Project panel");
                  expect(request.confirm).toBe("Delete Project A");
                  play.root.send(
                    QueueMsg.SetRows({
                      rows: [{ id: "live", label: "Project B" }],
                    }),
                  );
                  await settle();
                  return true;
                },
              },
            );
            expect(confirmChanged).toMatchObject({
              ok: false,
              completed: 0,
              error: {
                step: 0,
                message:
                  'Approval for "deleteActive" on "Project panel" is stale because the target changed. Ask the person again.',
              },
            });
            expect(play.root.model()?.deletedIds).toEqual([]);
            expect(bridge.audit().at(-1)).toMatchObject({
              label: "Project panel",
              action: "deleteActive",
              confirmed: true,
              ok: false,
              error:
                'Approval for "deleteActive" on "Project panel" is stale because the target changed. Ask the person again.',
            });
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                AgentBridge.layer({ contracts: [ConfirmOnlyContract] }),
                TestHost.layer(),
                TestClock.layer(),
              ),
            ),
          ),
        );
      }),
    );
  });
});
