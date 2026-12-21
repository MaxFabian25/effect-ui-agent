import { describe, expect, test } from "bun:test";
import { MessageLog, UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { TestClock } from "effect/testing";
import { Effect, Layer, Predicate, Schema } from "effect";
import { GlobalWindow } from "happy-dom";
import * as AgentBridge from "../src/index.ts";
import {
  assertActionDiscoverable,
  assertActionNotDiscoverable,
} from "../src/testing.ts";
import {
  ProjectSettings,
  ProjectSettingsAgent,
} from "./fixtures/ProjectSettings.ts";

const WorkspaceMessage = UiSchema.TaggedEnum({
  RemoveProject: { key: Schema.String },
});

const Workspace = Html.component({
  name: "Workspace",
  model: Schema.Struct({
    projects: Schema.Array(
      Schema.Struct({ key: Schema.String, locked: Schema.Boolean }),
    ),
  }),
  message: WorkspaceMessage,
}).make({
  init: () => ({
    projects: [
      { key: "alpha", locked: false },
      { key: "beta", locked: false },
    ],
  }),
  update: {
    RemoveProject: ($, { key }) =>
      $.model.projects.length === 1
        ? $
        : $.evolve({
            projects: $.model.projects.filter((p) => p.key !== key),
          }),
  },
  view: (h, model) =>
    h.main.children(
      model.projects.map((p) =>
        h.article
          .key(p.key)
          .attr("data-project", p.key)
          .children(
            ProjectSettings(h, {
              key: p.key,
              props: { lockedForAgents: p.locked },
            }),
          ),
      ),
    ),
});

const WorkspaceAgent = AgentBridge.expose(Workspace, {
  label: "Workspace",
  state: (model) => ({ projectKeys: model.projects.map((p) => p.key) }),
  actions: {
    removeProject: {
      description: "Unmount a project panel from the workspace",
      args: Schema.Struct({ key: Schema.String }),
      toMessage: ({ key }) => WorkspaceMessage.RemoveProject({ key }),
      verify: (model, { key }) => !model.projects.some((p) => p.key === key),
    },
  },
});

const ProjectRowsAgent = {
  ...ProjectSettingsAgent,
  rows: (model): AgentBridge.AgentRows => ({
    status: "ready",
    rows: [{ id: "project-name", label: model.name }],
  }),
} satisfies typeof ProjectSettingsAgent;

const withHappyDom = async <A>(
  fn: (win: GlobalWindow) => Promise<A>,
): Promise<A> => {
  const win = new GlobalWindow({ url: "http://localhost/" });
  const keys = [
    "window",
    "document",
    "DOMParser",
    "Node",
    "Element",
    "HTMLElement",
    "HTMLButtonElement",
    "HTMLInputElement",
    "HTMLDialogElement",
    "HTMLFormElement",
    "SVGElement",
    "Event",
    "CustomEvent",
    "KeyboardEvent",
    "MouseEvent",
    "FocusEvent",
    "MutationObserver",
    "ResizeObserver",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getComputedStyle",
    "queueMicrotask",
  ] as const;
  const prev: Record<string, unknown> = {};
  for (const k of keys) prev[k] = globalThis[k];
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    DOMParser: win.DOMParser,
    Node: win.Node,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLButtonElement: win.HTMLButtonElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLDialogElement: win.HTMLDialogElement,
    HTMLFormElement: win.HTMLFormElement,
    SVGElement: win.SVGElement,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    FocusEvent: win.FocusEvent,
    MutationObserver: win.MutationObserver,
    ResizeObserver: win.ResizeObserver,
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    getComputedStyle: win.getComputedStyle.bind(win),
  });
  try {
    return await fn(win);
  } finally {
    Object.assign(globalThis, prev);
    await win.happyDOM.close();
  }
};

const nextFrame = () => Bun.sleep(25);

test("reattaching a test workspace keeps live children and drops removed ones", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const bridge = AgentBridge.make({ contracts: [ProjectRowsAgent] });
        const play = yield* HtmlPlay.make(Workspace, {});
        const attach = AgentBridge.attachTestRoot(bridge, play.root);
        const alpha = {
          ref: "/Workspace/ProjectSettings[alpha]",
          action: "setName",
        };
        const beta = {
          ref: "/Workspace/ProjectSettings[beta]",
          action: "setName",
        };

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* attach;
            assertActionDiscoverable(bridge, alpha);
            assertActionDiscoverable(bridge, beta);
          }),
        );
        expect(bridge.snapshot()).toEqual([]);
        play.root.send(WorkspaceMessage.RemoveProject({ key: "alpha" }));
        yield* TestHost.settle;
        const field = HtmlLocator.role("textbox", { name: "Project name" });
        yield* play.type(field, "Draft");
        yield* play.type(field, "Reviewed");
        yield* play.type(field, "Published");
        yield* play.expect(field).toHaveValue("Published");

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* attach;
            assertActionDiscoverable(bridge, beta);
            assertActionNotDiscoverable(bridge, alpha);
            expect(bridge.query({ text: beta.ref })).toMatchObject([
              { state: { name: "Published" } },
            ]);
          }),
        );
        yield* HtmlPlay.make(Workspace, {});
        expect(play.root.log()).toHaveLength(0);
        yield* attach;
        assertActionDiscoverable(bridge, beta);
        assertActionNotDiscoverable(bridge, alpha);
        expect(bridge.queryRows({ ref: beta.ref })).toMatchObject({
          status: "ready",
          rows: [{ label: "Published" }],
        });
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(TestHost.layer({ logSize: 10 }), TestClock.layer()),
      ),
    ),
  ));

describe("BrowserHost.mountEffect + nested children + Controllables chaining", () => {
  test("a second panel closing cannot verify the required panel's close", async () => {
    const Message = UiSchema.TaggedEnum({ Close: {} });
    const Event = UiSchema.TaggedEnum({ Refused: {} });
    const Panel = Html.component({
      name: "Panel",
      props: Schema.Struct({ required: Schema.Boolean }),
      model: Schema.Struct({ open: Schema.Boolean, refused: Schema.Boolean }),
      message: Message,
      events: Event,
    }).make({
      init: () => ({ open: true, refused: false }),
      update: {
        Close: ($) =>
          $.props.required
            ? $.evolve({ refused: true }).emit(Event.Refused())
            : $.evolve({ open: false }),
      },
      view: (h, model) => h.main.children(model.open ? "Open" : "Closed"),
    });
    const contract = AgentBridge.expose(Panel, {
      label: "Panel",
      state: ({ open }) => ({ open }),
      actions: {
        close: {
          description: "Close this panel",
          args: Schema.Struct({}),
          toMessage: () => Message.Close(),
          verify: (model) => !model.open,
        },
      },
    });
    await withHappyDom(async () => {
      const container = () =>
        document.body.appendChild(document.createElement("div"));
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const bridge = yield* AgentBridge.AgentBridgeService;
            const other = yield* BrowserHost.mountEffect(
              Panel,
              { required: false },
              container(),
              { key: "other", head: false },
            );
            const required = yield* BrowserHost.mountEffect(
              Panel,
              { required: true },
              container(),
              { key: "required", onEmit: () => other.send(Message.Close()) },
            );
            const result = yield* bridge.act({
              steps: [{ ref: "/Panel[required]", action: "close" }],
            });
            expect(result).toMatchObject({
              ok: false,
              completed: 0,
              error: { step: 0 },
            });
            expect(required.model()).toEqual({ open: true, refused: true });
            expect(other.model()?.open).toBe(false);
            expect(bridge.audit()).toMatchObject([
              { ref: "/Panel[required]", ok: false },
            ]);
            expect(bridge.query({ text: "/Panel[other]" })).toMatchObject([
              { state: { open: false } },
            ]);
          }).pipe(Effect.provide(AgentBridge.layer({ contracts: [contract] }))),
        ),
      );
    });
  });

  test("WebMCP counts a project already removed but stops when the last project must stay open", async () => {
    await withHappyDom(async () => {
      const container = globalThis.document.createElement("div");
      globalThis.document.body.appendChild(container);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const bridge = yield* AgentBridge.AgentBridgeService;
            yield* BrowserHost.mountEffect(Workspace, {}, container);

            const tool = bridge.tools().find((t) => t.name === "ui_act");
            if (tool === undefined) {
              return yield* Effect.fail("Missing ui_act");
            }
            const remove = (key: string) => ({
              ref: "Workspace",
              action: "removeProject",
              args: { key },
            });
            const result = yield* Effect.promise(() =>
              tool.execute({
                steps: [
                  remove("beta"),
                  remove("beta"),
                  remove("alpha"),
                  {
                    ref: "/Workspace/ProjectSettings[alpha]",
                    action: "setName",
                    args: { name: "Should not run" },
                  },
                ],
              }),
            );
            expect(result).toMatchObject({
              ok: false,
              completed: 2,
              error: {
                step: 2,
                message:
                  'Could not verify the result of action "removeProject"',
              },
            });
            expect(result).toHaveProperty(
              "state",
              expect.arrayContaining([
                {
                  ref: "/Workspace",
                  label: "Workspace",
                  state: { projectKeys: ["alpha"] },
                },
              ]),
            );
            expect(
              bridge.query({ text: "/Workspace/ProjectSettings[alpha]" }),
            ).toMatchObject([{ state: { name: "Default project" } }]);
            expect(bridge.audit()).toMatchObject([
              { args: { key: "beta" }, ok: true },
              { args: { key: "beta" }, ok: true },
              { args: { key: "alpha" }, ok: false },
            ]);
          }).pipe(
            Effect.provide(
              AgentBridge.layer({
                contracts: [WorkspaceAgent, ProjectRowsAgent],
              }),
            ),
          ),
        ),
      );
    });
  });

  test("dispatches to a specific nested child via BrowserHost.Controllables and removes unmounted children", async () => {
    await withHappyDom(async () => {
      const container = globalThis.document.createElement("div");
      globalThis.document.body.appendChild(container);

      const upstreamEntries: Array<MessageLog.Entry> = [];
      const upstreamRoots: Array<string> = [];
      let upstreamUnregistered = 0;

      const UpstreamDevToolsLike = Layer.mergeAll(
        Layer.succeed(MessageLog.MessageLog, {
          enabled: true,
          record: (entry) => {
            upstreamEntries.push(entry);
          },
        }),
        Layer.succeed(BrowserHost.Controllables, {
          register: (root) => {
            upstreamRoots.push(root.path);
            return () => {
              upstreamUnregistered++;
            };
          },
        }),
      );

      const AppLayer = AgentBridge.layer({
        contracts: [WorkspaceAgent, ProjectRowsAgent],
      }).pipe(Layer.provide(UpstreamDevToolsLike));

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const bridge = yield* AgentBridge.AgentBridgeService;
            yield* BrowserHost.mountEffect(Workspace, {}, container);
            yield* Effect.promise(nextFrame);

            // Both nested children AND parent are discovered automatically
            const initial = bridge.snapshot();
            expect(initial.map((e) => e.ref).sort()).toEqual([
              "/Workspace",
              "/Workspace/ProjectSettings[alpha]",
              "/Workspace/ProjectSettings[beta]",
            ]);
            expect(() =>
              assertActionDiscoverable(bridge, {
                label: "Project settings",
                action: "setName",
              }),
            ).toThrow(/^Ambiguous action: .*found 2\.$/);
            const beta = {
              ref: "/Workspace/ProjectSettings[beta]",
              action: "setName",
            };
            assertActionDiscoverable(bridge, beta);
            expect(bridge.queryRows({ ref: "Project settings" })).toEqual({
              status: "unavailable",
            });
            expect(bridge.queryRows({ ref: "/Workspace" })).toEqual({
              status: "unavailable",
            });

            // Upstream DevTools-like layer ALSO received Controllable registration & MessageLog entries
            expect(upstreamRoots).toEqual(["/Workspace"]);
            expect(
              upstreamEntries.some(
                (e) =>
                  Predicate.isTagged(e, "Mounted") &&
                  e.path === "/Workspace/ProjectSettings[beta]",
              ),
            ).toBe(true);

            // Ambiguous label ("Project settings") fails clearly naming both nested child refs
            const ambiguous = yield* bridge.act({
              steps: [
                {
                  ref: "Project settings",
                  action: "setName",
                  args: { name: "Oops" },
                },
              ],
            });
            expect(ambiguous.ok).toBe(false);
            expect(ambiguous.error?.message).toContain(
              "/Workspace/ProjectSettings[alpha]",
            );
            expect(ambiguous.error?.message).toContain(
              "/Workspace/ProjectSettings[beta]",
            );

            // Dispatch directly to nested child beta via BrowserHost.Controllables
            const renamed = yield* bridge.act({
              steps: [
                {
                  ref: "/Workspace/ProjectSettings[beta]",
                  action: "setName",
                  args: { name: "Beta Renamed" },
                },
              ],
            });
            expect(renamed).toMatchObject({ ok: true, completed: 1 });
            expect(
              renamed.state.find(
                (e) => e.ref === "/Workspace/ProjectSettings[beta]",
              )?.state.name,
            ).toBe("Beta Renamed");
            yield* Effect.promise(nextFrame);

            const alphaHeading = container.querySelector(
              '[data-project="alpha"] h1',
            )?.textContent;
            const betaHeading = container.querySelector(
              '[data-project="beta"] h1',
            )?.textContent;
            expect(alphaHeading).toBe("Default project");
            expect(betaHeading).toBe("Beta Renamed");
            expect(bridge.queryRows({ ref: beta.ref, text: "beta" })).toEqual({
              status: "ready",
              rows: [{ id: "project-name", label: "Beta Renamed" }],
              more: false,
            });
            expect(
              bridge.queryRows({
                ref: "/Workspace/ProjectSettings[alpha]",
                text: "beta",
              }),
            ).toEqual({
              status: "ready",
              rows: [],
              more: false,
            });

            // Unmount child beta via parent Workspace action -> disappears from snapshot
            const removed = yield* bridge.act({
              steps: [
                {
                  ref: "Workspace",
                  action: "removeProject",
                  args: { key: "beta" },
                },
              ],
            });
            expect(removed).toMatchObject({ ok: true, completed: 1 });
            yield* Effect.promise(nextFrame);

            expect(
              bridge
                .snapshot()
                .map((e) => e.ref)
                .sort(),
            ).toEqual(["/Workspace", "/Workspace/ProjectSettings[alpha]"]);
            assertActionNotDiscoverable(bridge, beta);
            assertActionDiscoverable(bridge, {
              label: "Project settings",
              action: "setName",
            });
            expect(bridge.queryRows({ ref: beta.ref })).toEqual({
              status: "unavailable",
            });
            expect(bridge.queryRows({ ref: "Project settings" })).toMatchObject(
              { status: "ready" },
            );
          }).pipe(Effect.provide(AppLayer)),
        ),
      );

      // Closing the Scope unregistered both AgentBridge and upstream Controllables
      expect(upstreamUnregistered).toBe(1);
    });
  });
});
