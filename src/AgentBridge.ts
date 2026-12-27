import type { Component } from "effect/ui";
import { MessageLog } from "effect/ui";
import { BrowserHost } from "effect/ui/html";
import { TestHost } from "effect/ui/testing";
import type { Scope } from "effect";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Match,
  Option,
  Redacted,
  Result,
  Schema,
  SchemaAST,
} from "effect";

class BridgeCallbackError extends Schema.TaggedError<
  BridgeCallbackError,
  { readonly brand: unique symbol }
>()("BridgeCallbackError", {
  message: Schema.String,
}) {}

export type ActionSource = "user" | "agent";

// oxlint-disable-next-line typescript/no-explicit-any -- contravariant Args parameter required for heterogeneous action records
export interface AgentActionSpec<Model, Msg, Args = any> {
  readonly description: string;
  readonly args: Schema.Codec<Args, unknown, never, never>;
  readonly secret?: boolean | undefined;
  readonly confirm?:
    string | ((model: Model, args: Args) => string) | undefined;
  readonly enabled?: ((model: Model) => boolean) | undefined;
  readonly check?:
    ((model: Model, args: Args) => string | undefined) | undefined;
  readonly toMessage: (args: Args, meta: { readonly source: "agent" }) => Msg;
  readonly verify?: ((model: Model, args: Args) => boolean) | undefined;
}

export interface AgentRow {
  readonly id: string;
  readonly label: string;
}

type RowsNotReady = { readonly status: "loading" | "refreshing" | "failed" };

export type AgentRows =
  | { readonly status: "ready"; readonly rows: ReadonlyArray<AgentRow> }
  | RowsNotReady;

// oxlint-disable-next-line typescript/no-explicit-any -- contravariant Model parameter required for heterogeneous contracts
export interface AgentRevealSpec<Model = any> {
  /** Target ref (path or label) of the container control that reveals this control. */
  readonly container: string | ((model: Model) => string);
  /** Action name on `container` that opens or reveals this control. */
  readonly action: string;
  /** Optional arguments passed to `container`'s reveal action. */
  readonly args?:
    | Record<string, unknown>
    | ((model: Model) => Record<string, unknown>)
    | undefined;
  /** Optional human-readable explanation of how the control is revealed. */
  readonly description?: string | undefined;
}

export interface ResolvedRevealSpec {
  readonly container: string;
  readonly action: string;
  readonly args?: Record<string, unknown> | undefined;
  readonly description?: string | undefined;
}

// oxlint-disable-next-line typescript/no-explicit-any -- contravariant Model/Msg parameters required for heterogeneous contract arrays
export interface AgentContract<Model = any, Msg = any> {
  readonly component: Component.Any;
  readonly componentName: string;
  readonly label: string | ((model: Model) => string);
  readonly hidden?: ((model: Model) => boolean) | undefined;
  /**
   * Declares how a closed container (such as a Tab, Accordion, or Dialog) can
   * reveal this control while `hidden(model)` is `true`. Controls with
   * `revealedBy` are discoverable in `snapshot()` with `hidden: true` (and
   * empty state) and automatically revealed before executing in `act()`.
   */
  readonly revealedBy?:
    | AgentRevealSpec<Model>
    | ((model: Model) => AgentRevealSpec<Model> | undefined)
    | undefined;
  readonly state: (model: Model) => Record<string, unknown>;
  readonly rows?: ((model: Model) => AgentRows) | undefined;
  // oxlint-disable-next-line typescript/no-explicit-any -- heterogeneous actions map holds distinct Args codecs per action
  readonly actions: Record<string, AgentActionSpec<Model, Msg, any>>;
}

const componentDisplayName = (component: Component.Any): string => {
  if ("displayName" in component && typeof component.displayName === "string") {
    return component.displayName;
  }
  return component.name ?? "Component";
};

export const expose = <
  C extends Component.Any,
  const Actions extends Record<string, unknown> = Record<string, unknown>,
>(
  component: C,
  spec: Omit<
    AgentContract<Component.Model<C>, Component.Message<C>>,
    "component" | "componentName" | "actions"
  > & {
    readonly actions: {
      readonly [K in keyof Actions]: AgentActionSpec<
        Component.Model<C>,
        Component.Message<C>,
        Actions[K]
      >;
    };
  },
): AgentContract<Component.Model<C>, Component.Message<C>> => ({
  component,
  componentName: componentDisplayName(component),
  ...spec,
});

export interface SnapshotAction {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: object;
  readonly confirm?: string | undefined;
  readonly secret?: boolean | undefined;
}

export interface SnapshotEntry {
  readonly ref: string;
  readonly instance: number;
  readonly component: string;
  readonly label: string;
  readonly state: Record<string, unknown>;
  readonly actions: ReadonlyArray<SnapshotAction>;
  readonly hidden?: true | undefined;
  readonly revealedBy?: ResolvedRevealSpec | undefined;
}

export interface AgentStepInput {
  readonly ref: string;
  readonly action: string;
  readonly args?: unknown;
}

export interface AllowRequest {
  readonly ref: string;
  readonly label: string;
  readonly action: string;
  readonly confirm: string;
  readonly args: unknown;
}

export type AllowCallback = (
  request: AllowRequest,
  context: { readonly signal?: AbortSignal | undefined },
) => boolean | Promise<boolean>;

export interface AuditEntry {
  readonly ref: string;
  readonly label: string;
  readonly action: string;
  readonly secret: boolean;
  readonly args: unknown;
  readonly confirmed: boolean;
  readonly ok: boolean;
  readonly error?: string | undefined;
}

export interface ActStateEntry {
  readonly ref: string;
  readonly label: string;
  readonly state: Record<string, unknown>;
}

export interface ActRevealRecord {
  readonly container: string;
  readonly containerRef: string;
  readonly action: string;
  readonly target: string;
  readonly targetRef: string;
}

export interface ActResult {
  readonly ok: boolean;
  readonly completed: number;
  readonly state: ReadonlyArray<ActStateEntry>;
  readonly revealed?: ReadonlyArray<ActRevealRecord> | undefined;
  readonly error?:
    { readonly step: number; readonly message: string } | undefined;
}

export interface ModelContextTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema?: object | undefined;
  readonly annotations?:
    | {
        readonly readOnlyHint?: boolean | undefined;
        readonly consequentialHint?: boolean | undefined;
      }
    | undefined;
  readonly execute: (
    input: unknown,
    client?: { readonly signal?: AbortSignal | undefined },
  ) => Promise<unknown>;
}

export interface ModelContext {
  readonly registerTool: (
    tool: ModelContextTool,
    options?: { readonly signal?: AbortSignal | undefined },
  ) => unknown;
}

const testRoot = Symbol("testRoot");
type TestRoot = TestHost.Root<unknown, never, unknown>;

interface TestSource {
  readonly root: TestRoot;
  lastSeq: number;
}

export interface Dispatcher {
  readonly [testRoot]?: TestRoot;
  readonly session?: string | undefined;
  readonly dispatch: (
    instance: number,
    path: string,
    message: unknown,
  ) => Effect.Effect<boolean>;
  readonly sync?: (() => void) | undefined;
}

type InstanceId = Pick<MessageLog.InstanceBase, "session" | "instance">;

const instanceKey = ({ session, instance }: InstanceId) =>
  `${session}/${instance}`;

interface TrackedInstance extends InstanceId {
  readonly path: string;
  readonly componentRef: unknown;
  readonly component: string;
  model: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const scrubRecord = (
  record: Record<string, unknown>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    out[k] = scrubRedacted(v);
  }
  return out;
};

const scrubRedacted = (value: unknown): unknown => {
  if (Redacted.isRedacted(value)) return "[Redacted]";
  if (Array.isArray(value)) return value.map(scrubRedacted);
  if (isRecord(value)) return scrubRecord(value);
  return value;
};

interface InternalResolvedRevealSpec {
  readonly container: string;
  readonly action: string;
  readonly rawArgs?: Record<string, unknown> | undefined;
  readonly description?: string | undefined;
}

type RevealResolution = Data.TaggedEnum<{
  readonly None: {};
  readonly Ok: { readonly spec: InternalResolvedRevealSpec };
  readonly Error: {};
}>;
const RevealResolution = Data.taggedEnum<RevealResolution>();

type HiddenCheck = "visible" | "hidden" | "error";

const checkEnabledSafe = (
  // oxlint-disable-next-line typescript/no-explicit-any -- receives erased model callback from heterogeneous AgentContract
  enabled: ((model: any) => boolean) | undefined,
  model: unknown,
): boolean => {
  if (enabled === undefined) return true;
  try {
    return enabled(model);
  } catch {
    return false;
  }
};

const checkHidden = (contract: AgentContract, model: unknown): HiddenCheck => {
  if (contract.hidden === undefined) return "visible";
  try {
    return contract.hidden(model) === true ? "hidden" : "visible";
  } catch {
    return "error";
  }
};

const labelOfSafe = (
  contract: AgentContract,
  model: unknown,
  fallback: string,
): string => {
  if (typeof contract.label !== "function") return contract.label;
  try {
    return contract.label(model);
  } catch {
    return fallback;
  }
};

const resolveRevealOf = (
  contract: AgentContract,
  model: unknown,
): RevealResolution => {
  if (contract.revealedBy === undefined) return RevealResolution.None();
  try {
    const raw =
      typeof contract.revealedBy === "function"
        ? contract.revealedBy(model)
        : contract.revealedBy;
    if (raw === undefined) return RevealResolution.None();
    const container =
      typeof raw.container === "function"
        ? raw.container(model)
        : raw.container;
    const rawArgs = typeof raw.args === "function" ? raw.args(model) : raw.args;
    return RevealResolution.Ok({
      spec: {
        container,
        action: raw.action,
        ...(rawArgs !== undefined ? { rawArgs } : {}),
        ...(raw.description !== undefined
          ? { description: raw.description }
          : {}),
      },
    });
  } catch {
    return RevealResolution.Error();
  }
};

const jsonSchemaOf = (schema: Schema.Top): object => {
  const doc = Schema.toJsonSchemaDocument(schema);
  return doc.schema;
};

// `Schema.Struct({})` accepts every value but null, so `onExcessProperty` finds nothing to refuse there.
const NoArgs = Schema.Record(Schema.String, Schema.Never);
const takesNoArgs = (args: Schema.Top): boolean => {
  const ast = SchemaAST.toEncoded(args.ast);
  return (
    SchemaAST.isObjects(ast) &&
    ast.propertySignatures.length === 0 &&
    ast.indexSignatures.length === 0
  );
};

const decodeArgs = <Args extends AgentActionSpec<never, never>["args"]>(
  schema: Args,
  rawArgs: unknown,
) => {
  const args = rawArgs ?? {};
  const options = { onExcessProperty: "error" } as const;
  const decoded = Schema.decodeEffect(schema)(args, options);
  return (
    takesNoArgs(schema)
      ? Schema.decodeUnknownEffect(NoArgs)(args, options).pipe(
          Effect.andThen(decoded),
        )
      : decoded
  ).pipe(Effect.result);
};

const defaultRowLimit = 10;
const maxRowLimit = 50;
const RowQuerySchema = Schema.Struct({
  ref: Schema.String.check(Schema.isMinLength(1)),
  text: Schema.optionalKey(Schema.String),
  offset: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxRowLimit })),
  ),
});
const decodeRowQuery = Schema.decodeUnknownSync(RowQuerySchema, {
  onExcessProperty: "error",
});

export type RowQueryInput = typeof RowQuerySchema.Type;

const decodeActInput = Schema.decodeUnknownOption(
  Schema.Struct({ steps: Schema.Array(Schema.Unknown) }),
  { onExcessProperty: "error" },
);
const decodeActStep = Schema.decodeUnknownOption(
  Schema.Struct({
    ref: Schema.String,
    action: Schema.String,
    args: Schema.optionalKey(Schema.Unknown),
  }),
  { onExcessProperty: "error" },
);

export type RowQueryResult =
  | {
      readonly status: "ready";
      readonly rows: ReadonlyArray<AgentRow>;
      readonly more: boolean;
    }
  | RowsNotReady
  | { readonly status: "unavailable" };

export interface AgentBridge {
  readonly messageLog: MessageLog.MessageLog;
  readonly registerControllable: (root: BrowserHost.Controllable) => () => void;
  readonly attachDispatcher: (dispatcher: Dispatcher) => () => void;
  readonly snapshot: (options?: {
    readonly includeHidden?: boolean | undefined;
  }) => ReadonlyArray<SnapshotEntry>;
  readonly query: (filter: {
    readonly text?: string | undefined;
    readonly component?: string | undefined;
    readonly includeHidden?: boolean | undefined;
  }) => ReadonlyArray<SnapshotEntry>;
  readonly queryRows: (input: RowQueryInput) => RowQueryResult;
  readonly act: (
    input: { readonly steps: ReadonlyArray<AgentStepInput> },
    options?: {
      readonly signal?: AbortSignal | undefined;
      readonly allow?: AllowCallback | undefined;
    },
  ) => Effect.Effect<ActResult>;
  readonly audit: () => ReadonlyArray<AuditEntry>;
  readonly tools: (options?: {
    readonly prefix?: string | undefined;
    readonly allow?: AllowCallback | undefined;
  }) => ReadonlyArray<ModelContextTool>;
  readonly registerWebMcp: (
    context: ModelContext,
    options: {
      readonly prefix?: string | undefined;
      readonly allow: AllowCallback;
    },
  ) => Effect.Effect<void, never, Scope.Scope>;
}

export class AgentBridgeService extends Context.Service<
  AgentBridgeService,
  AgentBridge
>()("effect-ui-agent/AgentBridge/AgentBridgeService") {}

export const make = (options: {
  // oxlint-disable-next-line typescript/no-explicit-any -- heterogeneous contract array accepts distinct component models/messages
  readonly contracts: ReadonlyArray<AgentContract<any, any>>;
  readonly allow?: AllowCallback | undefined;
}): AgentBridge => {
  const byComponent = new Map<unknown, AgentContract>();
  for (const contract of options.contracts) {
    byComponent.set(contract.component, contract);
  }

  const instances = new Map<string, TrackedInstance>();
  const controllables = new Set<BrowserHost.Controllable>();
  const dispatchers = new Set<Dispatcher>();
  const testSources = new Map<string, TestSource>();
  const detachedTestSessions = new WeakMap<
    TestRoot,
    {
      readonly lastSeq: number;
      readonly controls: ReadonlyArray<TrackedInstance>;
    }
  >();
  const auditLog: Array<AuditEntry> = [];

  const messageLog: MessageLog.MessageLog = {
    enabled: true,
    record: (entry) => {
      Match.value(entry).pipe(
        Match.tag("Mounted", (mounted) => {
          const contract = byComponent.get(mounted.component);
          if (contract !== undefined) {
            const componentName =
              mounted.path
                .split("/")
                .pop()
                ?.replace(/\[.*\]$/, "") || contract.componentName;
            instances.set(instanceKey(mounted), {
              session: mounted.session,
              instance: mounted.instance,
              path: mounted.path,
              componentRef: mounted.component,
              component: componentName,
              model: mounted.model,
            });
          }
        }),
        Match.tag("Update", (updated) => {
          const tracked = instances.get(instanceKey(updated));
          if (tracked !== undefined) {
            tracked.model = updated.model;
          }
        }),
        Match.tag("Unmounted", (unmounted) => {
          instances.delete(instanceKey(unmounted));
        }),
        Match.orElse(() => {}),
      );
    },
  };

  const syncTestLog = (source: TestSource) => {
    for (const entry of source.root.log()) {
      if (entry.seq <= source.lastSeq) continue;
      source.lastSeq = entry.seq;
      messageLog.record(entry);
    }
  };

  const syncAll = () => {
    for (const dispatcher of dispatchers) {
      dispatcher.sync?.();
    }
    if (testSources.size === 0) return;
    for (const source of testSources.values()) syncTestLog(source);
    // TestHost shares a bounded log across roots. Even the last update or
    // unmount can have fallen out of it by the time the bridge reads it.
    for (const [key, tracked] of instances) {
      const root = testSources.get(tracked.session)?.root;
      if (root === undefined) continue;
      if (root.instance(tracked.instance) === undefined) {
        instances.delete(key);
      } else if (tracked.path === root.path) {
        tracked.model = root.model();
      }
    }
  };

  type VisibleEntry = {
    readonly tracked: TrackedInstance;
    readonly contract: AgentContract;
    readonly label: string;
  };

  type HiddenRevealEntry = {
    readonly tracked: TrackedInstance;
    readonly contract: AgentContract;
    readonly label: string;
    readonly revealedBy: RevealResolution;
  };

  const visibleEntries = (sync = true): ReadonlyArray<VisibleEntry> => {
    if (sync) syncAll();
    const out: Array<VisibleEntry> = [];
    for (const tracked of instances.values()) {
      const contract = byComponent.get(tracked.componentRef);
      if (contract === undefined) continue;
      if (checkHidden(contract, tracked.model) !== "visible") continue;
      out.push({
        tracked,
        contract,
        label: labelOfSafe(contract, tracked.model, tracked.component),
      });
    }
    return out;
  };

  const hiddenRevealEntries = (
    sync = true,
  ): ReadonlyArray<HiddenRevealEntry> => {
    if (sync) syncAll();
    const out: Array<HiddenRevealEntry> = [];
    for (const tracked of instances.values()) {
      const contract = byComponent.get(tracked.componentRef);
      if (contract === undefined) continue;
      if (checkHidden(contract, tracked.model) !== "hidden") continue;
      const revealedBy = resolveRevealOf(contract, tracked.model);
      if (RevealResolution.$is("None")(revealedBy)) continue;
      out.push({
        tracked,
        contract,
        label: labelOfSafe(contract, tracked.model, tracked.component),
        revealedBy,
      });
    }
    return out;
  };

  const matchExactByRef = <
    T extends { readonly tracked: TrackedInstance; readonly label: string },
  >(
    entries: ReadonlyArray<T>,
    ref: string,
  ): ReadonlyArray<T> =>
    entries.filter((v) => v.tracked.path === ref || v.label === ref);

  const matchSubstringByRef = <
    T extends { readonly tracked: TrackedInstance; readonly label: string },
  >(
    entries: ReadonlyArray<T>,
    ref: string,
  ): ReadonlyArray<T> => {
    const needle = ref.toLowerCase();
    return entries.filter((v) => v.label.toLowerCase().includes(needle));
  };

  const isRevealActionSecret = (
    containerRef: string,
    actionName: string,
  ): boolean => {
    const allEntries: Array<VisibleEntry> = [];
    for (const tracked of instances.values()) {
      const contract = byComponent.get(tracked.componentRef);
      if (contract === undefined) continue;
      allEntries.push({
        tracked,
        contract,
        label: labelOfSafe(contract, tracked.model, tracked.component),
      });
    }
    const exact = matchExactByRef(allEntries, containerRef);
    const matches =
      exact.length > 0 ? exact : matchSubstringByRef(allEntries, containerRef);
    return matches.some((m) => m.contract.actions[actionName]?.secret === true);
  };

  const toPublicRevealSpec = (
    spec: InternalResolvedRevealSpec,
  ): ResolvedRevealSpec => {
    const secret = isRevealActionSecret(spec.container, spec.action);
    return {
      container: spec.container,
      action: spec.action,
      ...(!secret && spec.rawArgs !== undefined
        ? { args: scrubRecord(spec.rawArgs) }
        : {}),
      ...(spec.description !== undefined
        ? { description: spec.description }
        : {}),
    };
  };

  const safeStateOf = (
    contract: AgentContract,
    model: unknown,
  ): Record<string, unknown> => {
    try {
      return scrubRecord(contract.state(model));
    } catch {
      return {};
    }
  };

  const visibleState = (sync = true): ReadonlyArray<ActStateEntry> =>
    visibleEntries(sync).map(({ tracked, contract, label }) => ({
      ref: tracked.path,
      label,
      state: safeStateOf(contract, tracked.model),
    }));

  const snapshotActionsOf = (
    contract: AgentContract,
    model: unknown,
    isHidden: boolean,
  ): ReadonlyArray<SnapshotAction> => {
    const actions: Array<SnapshotAction> = [];
    for (const [name, spec] of Object.entries(contract.actions)) {
      if (!isHidden && spec.enabled !== undefined) {
        let enabled = false;
        try {
          enabled = spec.enabled(model);
        } catch {
          enabled = false;
        }
        if (!enabled) continue;
      }
      const noArgs = takesNoArgs(spec.args);
      let confirm: string | undefined;
      if (typeof spec.confirm === "string") {
        confirm = spec.confirm;
      } else if (typeof spec.confirm === "function") {
        if (isHidden) {
          confirm = "Confirmation required after reveal";
        } else if (!noArgs) {
          confirm = "Confirmation required";
        } else {
          try {
            confirm = spec.confirm(model, {});
          } catch {
            confirm = "Confirmation required";
          }
        }
      }
      actions.push({
        name,
        description: spec.description,
        inputSchema: jsonSchemaOf(noArgs ? NoArgs : spec.args),
        ...(confirm !== undefined ? { confirm } : {}),
        ...(spec.secret === true ? { secret: true } : {}),
      });
    }
    return actions;
  };

  const snapshot: AgentBridge["snapshot"] = (snapOptions) => {
    const includeHidden = snapOptions?.includeHidden ?? true;
    syncAll();
    const visible: Array<SnapshotEntry> = visibleEntries(false).map(
      ({ tracked, contract, label }) => ({
        ref: tracked.path,
        instance: tracked.instance,
        component: tracked.component,
        label,
        state: safeStateOf(contract, tracked.model),
        actions: snapshotActionsOf(contract, tracked.model, false),
      }),
    );
    if (!includeHidden) return visible;

    const hidden: Array<SnapshotEntry> = [];
    for (const { tracked, contract, label, revealedBy } of hiddenRevealEntries(
      false,
    )) {
      if (!RevealResolution.$is("Ok")(revealedBy)) continue;
      hidden.push({
        ref: tracked.path,
        instance: tracked.instance,
        component: tracked.component,
        label,
        state: {},
        actions: snapshotActionsOf(contract, tracked.model, true),
        hidden: true,
        revealedBy: toPublicRevealSpec(revealedBy.spec),
      });
    }
    return [...visible, ...hidden];
  };

  const query: AgentBridge["query"] = (filter) => {
    const needle = filter.text?.toLowerCase();
    return snapshot({ includeHidden: filter.includeHidden }).filter((entry) => {
      if (
        filter.component !== undefined &&
        entry.component !== filter.component
      )
        return false;
      if (needle === undefined) return true;
      if (entry.label.toLowerCase().includes(needle)) return true;
      if (entry.ref.toLowerCase().includes(needle)) return true;
      if (
        entry.revealedBy?.description?.toLowerCase().includes(needle) === true
      )
        return true;
      return entry.actions.some(
        (a) =>
          a.name.toLowerCase().includes(needle) ||
          a.description.toLowerCase().includes(needle),
      );
    });
  };

  const queryRows = (input: unknown): RowQueryResult => {
    const {
      ref,
      text,
      offset = 0,
      limit = defaultRowLimit,
    } = decodeRowQuery(input);
    const matches = visibleEntries().filter(
      ({ tracked, label }) => tracked.path === ref || label === ref,
    );
    const [match] = matches;
    if (match === undefined || matches.length !== 1)
      return { status: "unavailable" };

    let list: AgentRows | undefined;
    try {
      list = match.contract.rows?.(match.tracked.model);
    } catch {
      return { status: "unavailable" };
    }
    if (list === undefined) return { status: "unavailable" };
    if (list.status !== "ready") return { status: list.status };

    const needle = text?.toLowerCase();
    const rows: Array<AgentRow> = [];
    let skipped = 0;
    for (const { id, label } of list.rows) {
      if (
        needle !== undefined &&
        !label.toLowerCase().includes(needle) &&
        !id.toLowerCase().includes(needle)
      )
        continue;
      if (skipped < offset) {
        skipped++;
        continue;
      }
      if (rows.length === limit) return { status: "ready", rows, more: true };
      rows.push({ id, label });
    }
    return { status: "ready", rows, more: false };
  };

  const dispatchTo = (
    { session, instance, path }: TrackedInstance,
    message: unknown,
  ): Effect.Effect<
    | { readonly ok: true; readonly dispatched: boolean }
    | { readonly ok: false; readonly error: string }
  > =>
    Effect.gen(function* () {
      for (const root of controllables) {
        if (root.session !== session) continue;
        const exit = yield* Effect.suspend(() => {
          const controlled = root.instance(instance);
          if (controlled === undefined)
            return Effect.succeed<boolean | undefined>(undefined);
          return controlled.dispatch(message).pipe(
            Effect.map((result) =>
              Match.value(result).pipe(
                Match.tag("Updated", () => true),
                Match.tag(
                  "Ignored",
                  (ignored) => ignored.reason === "unchanged",
                ),
                Match.orElse(() => false),
              ),
            ),
          );
        }).pipe(Effect.exit);
        if (Exit.isFailure(exit)) {
          if (Cause.hasInterruptsOnly(exit.cause)) {
            return yield* Effect.failCause(exit.cause);
          }
          return { ok: false as const, error: `Dispatch failed for "${path}"` };
        }
        if (exit.value !== undefined) {
          return { ok: true as const, dispatched: exit.value };
        }
      }
      for (const dispatcher of dispatchers) {
        if (dispatcher.session !== undefined && dispatcher.session !== session)
          continue;
        const exit = yield* Effect.suspend(() =>
          dispatcher.dispatch(instance, path, message),
        ).pipe(Effect.exit);
        if (Exit.isFailure(exit)) {
          if (Cause.hasInterruptsOnly(exit.cause)) {
            return yield* Effect.failCause(exit.cause);
          }
          return { ok: false as const, error: `Dispatch failed for "${path}"` };
        }
        if (exit.value) {
          return { ok: true as const, dispatched: true };
        }
      }
      return { ok: true as const, dispatched: false };
    });

  const MAX_REVEAL_DEPTH = 4;

  const act: AgentBridge["act"] = (input, callOptions) =>
    Effect.gen(function* () {
      const allow = callOptions?.allow ?? options.allow;
      let completed = 0;
      const reveals: Array<ActRevealRecord> = [];

      const fail = (step: number, message: string): ActResult => ({
        ok: false,
        completed,
        state: visibleState(),
        ...(reveals.length > 0 ? { revealed: reveals } : {}),
        error: { step, message },
      });

      const decodeFailureReason = (
        actionName: string,
        secret: boolean,
        failure: unknown,
      ): string =>
        secret
          ? `Invalid args for "${actionName}"`
          : `Invalid args for "${actionName}": ${String(failure)}`;

      const preValidateHiddenAction = (
        target: HiddenRevealEntry,
        actionName: string,
        rawArgs: unknown,
      ): Effect.Effect<string | undefined> =>
        Effect.gen(function* () {
          const { tracked, contract, label } = target;
          const actionSpec = contract.actions[actionName];
          if (actionSpec === undefined) {
            const allowed = Object.keys(contract.actions).join(", ");
            return `Unknown action "${actionName}" on "${label}". Allowed: ${allowed}`;
          }

          const decoded = yield* decodeArgs(actionSpec.args, rawArgs);

          if (Result.isFailure(decoded)) {
            const reason = decodeFailureReason(
              actionName,
              actionSpec.secret === true,
              decoded.failure,
            );
            auditLog.push({
              ref: tracked.path,
              label,
              action: actionName,
              secret: actionSpec.secret === true,
              args:
                actionSpec.secret === true
                  ? "[Redacted]"
                  : scrubRedacted(rawArgs ?? {}),
              confirmed: false,
              ok: false,
              error: reason,
            });
            return reason;
          }

          if (actionSpec.confirm !== undefined && allow === undefined) {
            const safeArgs =
              actionSpec.secret === true
                ? "[Redacted]"
                : scrubRedacted(decoded.success);
            const reason =
              typeof actionSpec.confirm === "string"
                ? `Needs a person: ${actionSpec.confirm}`
                : `Needs a person: confirmation required for "${actionName}" on "${label}"`;
            auditLog.push({
              ref: tracked.path,
              label,
              action: actionName,
              secret: actionSpec.secret === true,
              args: safeArgs,
              confirmed: false,
              ok: false,
              error: reason,
            });
            return reason;
          }

          return undefined;
        });

      const findVisibleTarget = (
        hiddenTarget: HiddenRevealEntry,
      ): VisibleEntry | undefined => {
        const updatedInstance = instances.get(
          instanceKey(hiddenTarget.tracked),
        );
        if (
          updatedInstance !== undefined &&
          checkHidden(hiddenTarget.contract, updatedInstance.model) ===
            "visible"
        ) {
          return {
            tracked: updatedInstance,
            contract: hiddenTarget.contract,
            label: labelOfSafe(
              hiddenTarget.contract,
              updatedInstance.model,
              updatedInstance.component,
            ),
          };
        }
        const remounted = visibleEntries(false).filter(
          (entry) =>
            entry.tracked.session === hiddenTarget.tracked.session &&
            entry.tracked.instance !== hiddenTarget.tracked.instance &&
            entry.tracked.path === hiddenTarget.tracked.path &&
            entry.tracked.componentRef === hiddenTarget.tracked.componentRef,
        );
        return remounted.length === 1 ? remounted[0] : undefined;
      };

      const findTrackedInstance = (
        hiddenTarget: HiddenRevealEntry,
      ): TrackedInstance | undefined => {
        const direct = instances.get(instanceKey(hiddenTarget.tracked));
        if (direct !== undefined) return direct;
        const remounted: Array<TrackedInstance> = [];
        for (const tracked of instances.values()) {
          if (
            tracked.session === hiddenTarget.tracked.session &&
            tracked.path === hiddenTarget.tracked.path &&
            tracked.componentRef === hiddenTarget.tracked.componentRef
          ) {
            remounted.push(tracked);
          }
        }
        return remounted.length === 1 ? remounted[0] : undefined;
      };

      const executeSingleAction = (
        target: VisibleEntry,
        stepRef: string,
        actionName: string,
        rawArgs: unknown,
      ): Effect.Effect<string | undefined> =>
        Effect.gen(function* () {
          const { tracked, contract, label } = target;
          const actionSpec = contract.actions[actionName];
          if (actionSpec === undefined) {
            const allowed = Object.keys(contract.actions).join(", ");
            return `Unknown action "${actionName}" on "${label}". Allowed: ${allowed}`;
          }

          if (!checkEnabledSafe(actionSpec.enabled, tracked.model)) {
            auditLog.push({
              ref: tracked.path,
              label,
              action: actionName,
              secret: actionSpec.secret === true,
              args:
                actionSpec.secret === true
                  ? "[Redacted]"
                  : scrubRedacted(rawArgs ?? {}),
              confirmed: false,
              ok: false,
              error: `Action "${actionName}" is currently disabled`,
            });
            return `Action "${actionName}" is currently disabled`;
          }

          const decoded = yield* decodeArgs(actionSpec.args, rawArgs);

          if (Result.isFailure(decoded)) {
            const reason = decodeFailureReason(
              actionName,
              actionSpec.secret === true,
              decoded.failure,
            );
            auditLog.push({
              ref: tracked.path,
              label,
              action: actionName,
              secret: actionSpec.secret === true,
              args:
                actionSpec.secret === true
                  ? "[Redacted]"
                  : scrubRedacted(rawArgs ?? {}),
              confirmed: false,
              ok: false,
              error: reason,
            });
            return reason;
          }

          const safeArgs =
            actionSpec.secret === true
              ? "[Redacted]"
              : scrubRedacted(decoded.success);

          const checkModel = (model: unknown): string | undefined => {
            if (actionSpec.check === undefined) return undefined;
            let rejection: string | undefined;
            try {
              rejection = actionSpec.check(model, decoded.success);
            } catch {
              return `Action "${actionName}" cannot run with these arguments`;
            }
            if (rejection === undefined) return undefined;
            const trimmed = rejection.trim();
            return trimmed.length > 0
              ? trimmed
              : `Action "${actionName}" cannot run with these arguments`;
          };

          const initialRejection = checkModel(tracked.model);
          if (initialRejection !== undefined) {
            auditLog.push({
              ref: tracked.path,
              label,
              action: actionName,
              secret: actionSpec.secret === true,
              args: safeArgs,
              confirmed: false,
              ok: false,
              error: initialRejection,
            });
            return initialRejection;
          }

          let confirmText: string | undefined;
          if (typeof actionSpec.confirm === "string") {
            confirmText = actionSpec.confirm;
          } else if (typeof actionSpec.confirm === "function") {
            const confirmFn = actionSpec.confirm;
            const confirmRes = yield* Effect.try({
              try: () => confirmFn(tracked.model, decoded.success),
              catch: (error) =>
                new BridgeCallbackError({ message: String(error) }),
            }).pipe(Effect.result);
            if (Result.isFailure(confirmRes)) {
              const reason = `Confirmation check failed for "${actionName}"`;
              auditLog.push({
                ref: tracked.path,
                label,
                action: actionName,
                secret: actionSpec.secret === true,
                args: safeArgs,
                confirmed: false,
                ok: false,
                error: reason,
              });
              return reason;
            }
            confirmText = confirmRes.success;
          }

          let confirmed = false;
          if (confirmText !== undefined) {
            if (allow === undefined) {
              const reason = `Needs a person: ${confirmText}`;
              auditLog.push({
                ref: tracked.path,
                label,
                action: actionName,
                secret: actionSpec.secret === true,
                args: safeArgs,
                confirmed: false,
                ok: false,
                error: reason,
              });
              return reason;
            }
            const approvalResult = yield* Effect.tryPromise({
              try: (signal) => {
                const mergedSignal =
                  callOptions?.signal !== undefined
                    ? AbortSignal.any([signal, callOptions.signal])
                    : signal;
                return Promise.resolve().then(() =>
                  allow(
                    {
                      ref: tracked.path,
                      label,
                      action: actionName,
                      confirm: confirmText,
                      args: safeArgs,
                    },
                    { signal: mergedSignal },
                  ),
                );
              },
              catch: (error) =>
                new BridgeCallbackError({ message: String(error) }),
            }).pipe(Effect.result);
            if (Result.isFailure(approvalResult)) {
              const reason = "Confirmation handler failed";
              auditLog.push({
                ref: tracked.path,
                label,
                action: actionName,
                secret: actionSpec.secret === true,
                args: safeArgs,
                confirmed: false,
                ok: false,
                error: reason,
              });
              return reason;
            }
            const approved = approvalResult.success === true;
            if (!approved) {
              const reason = `Denied by person: ${confirmText}`;
              auditLog.push({
                ref: tracked.path,
                label,
                action: actionName,
                secret: actionSpec.secret === true,
                args: safeArgs,
                confirmed: false,
                ok: false,
                error: reason,
              });
              return reason;
            }
            confirmed = true;

            syncAll();
            const current = instances.get(instanceKey(tracked));
            let postConfirmFailure: string | undefined;
            if (
              current === undefined ||
              checkHidden(contract, current.model) !== "visible"
            ) {
              postConfirmFailure = `No visible control matches ref "${stepRef}"`;
            } else {
              const stillEnabled = checkEnabledSafe(
                actionSpec.enabled,
                current.model,
              );
              if (!stillEnabled) {
                postConfirmFailure = `Action "${actionName}" is currently disabled`;
              } else {
                const recheck = checkModel(current.model);
                if (recheck !== undefined) {
                  postConfirmFailure = recheck;
                } else {
                  const currentLabel = labelOfSafe(
                    contract,
                    current.model,
                    current.component,
                  );
                  let currentConfirmText: string | undefined;
                  let confirmThrew = false;
                  if (typeof actionSpec.confirm === "string") {
                    currentConfirmText = actionSpec.confirm;
                  } else if (typeof actionSpec.confirm === "function") {
                    const confirmFn = actionSpec.confirm;
                    const currentConfirmRes = yield* Effect.try({
                      try: () => confirmFn(current.model, decoded.success),
                      catch: (error) =>
                        new BridgeCallbackError({ message: String(error) }),
                    }).pipe(Effect.result);
                    if (Result.isFailure(currentConfirmRes)) {
                      confirmThrew = true;
                    } else {
                      currentConfirmText = currentConfirmRes.success;
                    }
                  }
                  if (
                    confirmThrew ||
                    currentLabel !== label ||
                    currentConfirmText !== confirmText
                  ) {
                    postConfirmFailure = `Approval for "${actionName}" on "${label}" is stale because the target changed. Ask the person again.`;
                  }
                }
              }
            }
            if (postConfirmFailure !== undefined) {
              auditLog.push({
                ref: tracked.path,
                label,
                action: actionName,
                secret: actionSpec.secret === true,
                args: safeArgs,
                confirmed: true,
                ok: false,
                error: postConfirmFailure,
              });
              return postConfirmFailure;
            }
          }

          const finish = (error?: string) => {
            auditLog.push({
              ref: tracked.path,
              label,
              action: actionName,
              secret: actionSpec.secret === true,
              args: safeArgs,
              confirmed,
              ...(error === undefined ? { ok: true } : { ok: false, error }),
            });
            return error;
          };

          const msgRes = yield* Effect.try({
            try: (): unknown => {
              const built: unknown = actionSpec.toMessage(decoded.success, {
                source: "agent",
              });
              return built;
            },
            catch: (error) =>
              new BridgeCallbackError({ message: String(error) }),
          }).pipe(Effect.result);
          if (Result.isFailure(msgRes)) {
            return finish(`Action "${actionName}" failed to build message`);
          }
          const msg: unknown = msgRes.success;

          const dispatchRes = yield* dispatchTo(tracked, msg);
          if (!dispatchRes.ok) {
            return finish(
              `Dispatch failed for action "${actionName}" on "${tracked.path}"`,
            );
          }
          if (!dispatchRes.dispatched) {
            return finish(
              `No mounted dispatcher accepted action "${actionName}" for "${tracked.path}"`,
            );
          }

          const verify = actionSpec.verify;
          if (verify !== undefined) {
            syncAll();
            const verified = Result.try(
              () =>
                instances.get(instanceKey(tracked)) === tracked &&
                verify(tracked.model, decoded.success),
            );
            if (Result.getOrUndefined(verified) !== true) {
              return finish(
                `Could not verify the result of action "${actionName}"`,
              );
            }
          }
          return finish();
        });

      const resolveVisibleOrReveal = (
        ref: string,
        visited: ReadonlySet<string>,
        depth: number,
        pendingAction: { readonly action: string; readonly rawArgs: unknown },
      ): Effect.Effect<
        | { readonly ok: true; readonly target: VisibleEntry }
        | { readonly ok: false; readonly error: string }
      > =>
        Effect.gen(function* () {
          syncAll();
          const visible = visibleEntries(false);
          const hidden = hiddenRevealEntries(false);

          const exactVisible = matchExactByRef(visible, ref);
          const [firstExactVisible] = exactVisible;
          if (exactVisible.length === 1 && firstExactVisible !== undefined) {
            return { ok: true as const, target: firstExactVisible };
          }
          if (exactVisible.length > 1) {
            const refs = exactVisible
              .map((m) => `${m.label} (${m.tracked.path})`)
              .join(", ");
            return {
              ok: false as const,
              error: `Ambiguous ref "${ref}": matched ${refs}`,
            };
          }

          let hiddenTarget: HiddenRevealEntry | undefined;
          const exactHidden = matchExactByRef(hidden, ref);
          const [firstExactHidden] = exactHidden;
          if (exactHidden.length === 1 && firstExactHidden !== undefined) {
            hiddenTarget = firstExactHidden;
          } else if (exactHidden.length > 1) {
            const refs = exactHidden
              .map((m) => `${m.label} (${m.tracked.path})`)
              .join(", ");
            return {
              ok: false as const,
              error: `Ambiguous hidden ref "${ref}": matched ${refs}`,
            };
          } else {
            const subVisible = matchSubstringByRef(visible, ref);
            const [firstSubVisible] = subVisible;
            if (subVisible.length === 1 && firstSubVisible !== undefined) {
              return { ok: true as const, target: firstSubVisible };
            }
            if (subVisible.length > 1) {
              const refs = subVisible
                .map((m) => `${m.label} (${m.tracked.path})`)
                .join(", ");
              return {
                ok: false as const,
                error: `Ambiguous ref "${ref}": matched ${refs}`,
              };
            }

            const subHidden = matchSubstringByRef(hidden, ref);
            const [firstSubHidden] = subHidden;
            if (subHidden.length === 0 || firstSubHidden === undefined) {
              return {
                ok: false as const,
                error: `No visible control matches ref "${ref}"`,
              };
            }
            if (subHidden.length > 1) {
              const refs = subHidden
                .map((m) => `${m.label} (${m.tracked.path})`)
                .join(", ");
              return {
                ok: false as const,
                error: `Ambiguous hidden ref "${ref}": matched ${refs}`,
              };
            }
            hiddenTarget = firstSubHidden;
          }

          const targetKey = instanceKey(hiddenTarget.tracked);
          if (visited.has(targetKey)) {
            return {
              ok: false as const,
              error: `Reveal cycle detected while attempting to reveal "${hiddenTarget.label}"`,
            };
          }
          if (depth >= MAX_REVEAL_DEPTH) {
            return {
              ok: false as const,
              error: `Exceeded maximum auto-reveal depth (${MAX_REVEAL_DEPTH}) for "${hiddenTarget.label}"`,
            };
          }

          const preValidationError = yield* preValidateHiddenAction(
            hiddenTarget,
            pendingAction.action,
            pendingAction.rawArgs,
          );
          if (preValidationError !== undefined) {
            return { ok: false as const, error: preValidationError };
          }

          if (!RevealResolution.$is("Ok")(hiddenTarget.revealedBy)) {
            const reason = `Failed to resolve reveal metadata for "${hiddenTarget.label}"`;
            const actionSpec =
              hiddenTarget.contract.actions[pendingAction.action];
            auditLog.push({
              ref: hiddenTarget.tracked.path,
              label: hiddenTarget.label,
              action: pendingAction.action,
              secret: actionSpec?.secret === true,
              args:
                actionSpec?.secret === true
                  ? "[Redacted]"
                  : scrubRedacted(pendingAction.rawArgs ?? {}),
              confirmed: false,
              ok: false,
              error: reason,
            });
            return { ok: false as const, error: reason };
          }

          const initialReveal = hiddenTarget.revealedBy.spec;
          const nextVisited = new Set(visited);
          nextVisited.add(targetKey);

          const revealsBefore = reveals.length;
          const containerRes = yield* resolveVisibleOrReveal(
            initialReveal.container,
            nextVisited,
            depth + 1,
            { action: initialReveal.action, rawArgs: initialReveal.rawArgs },
          );
          if (!containerRes.ok) {
            return containerRes;
          }

          let effectiveContainer = containerRes.target;
          let effectiveReveal = initialReveal;

          if (reveals.length > revealsBefore) {
            syncAll();
            const alreadyVisible = findVisibleTarget(hiddenTarget);
            if (alreadyVisible !== undefined) {
              return { ok: true as const, target: alreadyVisible };
            }

            const refreshedInstance = findTrackedInstance(hiddenTarget);
            if (refreshedInstance === undefined) {
              return {
                ok: false as const,
                error: `No visible control matches ref "${ref}"`,
              };
            }

            const refreshedReveal = resolveRevealOf(
              hiddenTarget.contract,
              refreshedInstance.model,
            );
            if (RevealResolution.$is("Error")(refreshedReveal)) {
              const reason = `Failed to resolve reveal metadata for "${hiddenTarget.label}"`;
              const actionSpec =
                hiddenTarget.contract.actions[pendingAction.action];
              auditLog.push({
                ref: refreshedInstance.path,
                label: hiddenTarget.label,
                action: pendingAction.action,
                secret: actionSpec?.secret === true,
                args:
                  actionSpec?.secret === true
                    ? "[Redacted]"
                    : scrubRedacted(pendingAction.rawArgs ?? {}),
                confirmed: false,
                ok: false,
                error: reason,
              });
              return { ok: false as const, error: reason };
            }
            if (RevealResolution.$is("None")(refreshedReveal)) {
              return {
                ok: false as const,
                error: `No visible control matches ref "${ref}"`,
              };
            }

            effectiveReveal = refreshedReveal.spec;
            if (effectiveReveal.container !== initialReveal.container) {
              const nextContainerRes = yield* resolveVisibleOrReveal(
                effectiveReveal.container,
                nextVisited,
                depth + 1,
                {
                  action: effectiveReveal.action,
                  rawArgs: effectiveReveal.rawArgs,
                },
              );
              if (!nextContainerRes.ok) {
                return nextContainerRes;
              }
              effectiveContainer = nextContainerRes.target;
              syncAll();
              const nowVisible = findVisibleTarget(hiddenTarget);
              if (nowVisible !== undefined) {
                return { ok: true as const, target: nowVisible };
              }
            }
          }

          const revealErr = yield* executeSingleAction(
            effectiveContainer,
            effectiveReveal.container,
            effectiveReveal.action,
            effectiveReveal.rawArgs ?? {},
          );
          if (revealErr !== undefined) {
            return { ok: false as const, error: revealErr };
          }

          syncAll();
          const revealedTarget = findVisibleTarget(hiddenTarget);
          if (revealedTarget === undefined) {
            return {
              ok: false as const,
              error: `Reveal action "${effectiveReveal.action}" on "${effectiveContainer.label}" did not make "${hiddenTarget.label}" visible`,
            };
          }

          reveals.push({
            container: effectiveContainer.label,
            containerRef: effectiveContainer.tracked.path,
            action: effectiveReveal.action,
            target: revealedTarget.label,
            targetRef: revealedTarget.tracked.path,
          });

          return {
            ok: true as const,
            target: revealedTarget,
          };
        });

      for (const [i, step] of input.steps.entries()) {
        const resolved = yield* resolveVisibleOrReveal(step.ref, new Set(), 0, {
          action: step.action,
          rawArgs: step.args,
        });
        if (!resolved.ok) {
          return fail(i, resolved.error);
        }
        const err = yield* executeSingleAction(
          resolved.target,
          step.ref,
          step.action,
          step.args,
        );
        if (err !== undefined) {
          return fail(i, err);
        }
        completed++;
      }

      return {
        ok: true,
        completed,
        state: visibleState(),
        ...(reveals.length > 0 ? { revealed: reveals } : {}),
      };
    });

  const tools: AgentBridge["tools"] = (toolOptions) => {
    const prefix = toolOptions?.prefix ?? "ui_";
    const effectiveAllow = toolOptions?.allow ?? options.allow;
    const toolList: Array<ModelContextTool> = [
      {
        name: `${prefix}snapshot`,
        description:
          "List visible interactive controls (plus hidden controls inside closed containers declaring revealedBy metadata with empty state), their safe state, and their allowed actions with JSON Schemas. " +
          `Call once to discover refs and action schemas; subsequent ${prefix}act calls auto-reveal closed containers and return updated state directly.`,
        inputSchema: {
          type: "object",
          properties: {
            includeHidden: { type: "boolean" },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        execute: async (input) => {
          const rec = isRecord(input) ? input : {};
          return snapshot({
            includeHidden:
              typeof rec.includeHidden === "boolean"
                ? rec.includeHidden
                : undefined,
          });
        },
      },
      {
        name: `${prefix}query`,
        description:
          "Find visible or revealable controls by label, path, component name, reveal hint, or action name.",
        inputSchema: {
          type: "object",
          properties: {
            text: { type: "string" },
            component: { type: "string" },
            includeHidden: { type: "boolean" },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        execute: async (input) => {
          const rec = isRecord(input) ? input : {};
          return query({
            text: typeof rec.text === "string" ? rec.text : undefined,
            component:
              typeof rec.component === "string" ? rec.component : undefined,
            includeHidden:
              typeof rec.includeHidden === "boolean"
                ? rec.includeHidden
                : undefined,
          });
        },
      },
      {
        name: `${prefix}act`,
        description:
          "Run one or more typed actions on controls in order (automatically revealing hidden controls inside closed containers via their revealedBy action) and return every visible control's updated safe state. " +
          "Batch independent and sequential steps into one steps array — the bridge dispatches each step in order before the next step runs, " +
          "so multi-step flows (such as editing fields inside closed tabs or accordions, requesting and confirming an in-app step, and saving) can run in a single call once you know the target refs and IDs. " +
          "A step without a string ref or action, or with an unknown key, refuses the whole batch before any step runs. " +
          "Args that don't fit the action stop the batch at that step, after the earlier steps ran. " +
          "completed counts requested steps whose dispatch was accepted and whose optional immediate result check passed. A failed result check stops the batch without undoing the dispatch. " +
          `Inspect the returned state to verify a write instead of calling ${prefix}snapshot again. Destructive actions with a confirm gate require human approval.`,
        inputSchema: {
          type: "object",
          properties: {
            steps: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  ref: { type: "string" },
                  action: { type: "string" },
                  args: { type: "object" },
                },
                required: ["ref", "action"],
                additionalProperties: false,
              },
            },
          },
          required: ["steps"],
          additionalProperties: false,
        },
        annotations: { consequentialHint: true },
        execute: async (input, client) => {
          // The messages are fixed text, because a malformed step can hold a secret.
          const refuse = (step: number, message: string): ActResult => ({
            ok: false,
            completed: 0,
            state: visibleState(),
            error: { step, message: `${message} No step ran.` },
          });
          const decoded = decodeActInput(input);
          if (Option.isNone(decoded)) {
            return refuse(
              0,
              'Expected an object with only "steps", an array of steps.',
            );
          }
          const steps: Array<AgentStepInput> = [];
          for (const [i, rawStep] of decoded.value.steps.entries()) {
            const step = decodeActStep(rawStep);
            if (Option.isNone(step)) {
              return refuse(
                i,
                'Expected a step with a string "ref", a string "action", optional "args" and nothing else.',
              );
            }
            steps.push(step.value);
          }
          return Effect.runPromise(
            act({ steps }, { signal: client?.signal, allow: effectiveAllow }),
          );
        },
      },
    ];
    if (options.contracts.some((contract) => contract.rows !== undefined)) {
      toolList.push({
        name: `${prefix}query_rows`,
        description:
          `Find public rows in one visible list by its exact component path or exact unique label. ` +
          `Optionally match text against row labels or IDs. Offset counts matching rows, starting at 0. ` +
          `The default limit is ${defaultRowLimit}, at most ${maxRowLimit}. ` +
          `Only ready lists return rows. If more is true, add the number of returned rows to offset. This does not open a row.`,
        inputSchema: {
          ...jsonSchemaOf(RowQuerySchema),
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
        execute: async (input) => queryRows(input),
      });
    }
    return toolList;
  };

  const registerWebMcp: AgentBridge["registerWebMcp"] = (context, regOptions) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        for (const tool of tools({
          prefix: regOptions.prefix,
          allow: regOptions.allow,
        })) {
          context.registerTool(tool, { signal: controller.signal });
        }
        return controller;
      }),
      (controller) => Effect.sync(() => controller.abort()),
    ).pipe(Effect.asVoid);

  return {
    messageLog,
    registerControllable: (root) => {
      controllables.add(root);
      return () => {
        controllables.delete(root);
      };
    },
    attachDispatcher: (dispatcher) => {
      const root = dispatcher[testRoot];
      if (root !== undefined && !testSources.has(root.session)) {
        const previous = detachedTestSessions.get(root);
        if (previous !== undefined) {
          detachedTestSessions.delete(root);
          for (const control of previous.controls) {
            if (root.instance(control.instance) !== undefined) {
              instances.set(instanceKey(control), control);
            }
          }
        }
        const source = { root, lastSeq: previous?.lastSeq ?? -1 };
        syncTestLog(source);
        testSources.set(root.session, source);
      }
      dispatchers.add(dispatcher);
      return () => {
        if (!dispatchers.delete(dispatcher) || root === undefined) return;
        for (const active of dispatchers) {
          if (active[testRoot]?.session === root.session) return;
        }
        const source = testSources.get(root.session);
        if (source === undefined) return;
        syncTestLog(source);
        testSources.delete(root.session);
        // A bounded log can lose the mount of any control in this tree.
        const controls: Array<TrackedInstance> = [];
        for (const [key, tracked] of instances) {
          if (tracked.session !== root.session) continue;
          instances.delete(key);
          controls.push(tracked);
        }
        detachedTestSessions.set(root, { lastSeq: source.lastSeq, controls });
      };
    },
    snapshot,
    query,
    queryRows,
    act,
    audit: () => [...auditLog],
    tools,
    registerWebMcp,
  };
};

export const attachTestRoot = <Model, Msg, Events>(
  bridge: AgentBridge,
  root: TestHost.Root<Model, Msg, Events>,
): Effect.Effect<void, never, Scope.Scope | TestHost.TestHost> =>
  Effect.gen(function* () {
    const testHost = yield* TestHost.TestHost;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        bridge.attachDispatcher({
          [testRoot]: root,
          session: root.session,
          dispatch: (_instance, path, message) => {
            if (path !== root.path) return Effect.succeed(false);
            // SAFETY: Dispatcher receives messages built by the matching component contract's toMessage for root.path.
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TestHost.Root.send is contravariant in Msg while Dispatcher erases message types across heterogeneous contracts
            return Effect.sync(() => root.send(message as Msg)).pipe(
              Effect.andThen(TestHost.settle.pipe(Effect.orDie)),
              Effect.provideService(TestHost.TestHost, testHost),
              Effect.as(true),
            );
          },
        }),
      ),
      (detach) => Effect.sync(detach),
    );
  });

export const layer = (options: {
  // oxlint-disable-next-line typescript/no-explicit-any -- heterogeneous contract array accepts distinct component models/messages
  readonly contracts: ReadonlyArray<AgentContract<any, any>>;
  readonly allow?: AllowCallback | undefined;
}): Layer.Layer<AgentBridgeService> => {
  const bridge = make(options);
  return Layer.mergeAll(
    Layer.succeed(AgentBridgeService, bridge),
    Layer.effect(
      MessageLog.MessageLog,
      Effect.gen(function* () {
        const upstream = yield* MessageLog.MessageLog;
        return upstream.enabled
          ? MessageLog.fanoutAll([upstream, bridge.messageLog])
          : bridge.messageLog;
      }),
    ),
    Layer.effect(
      BrowserHost.Controllables,
      Effect.gen(function* () {
        const upstream = yield* BrowserHost.Controllables;
        return {
          register: (root: BrowserHost.Controllable) => {
            const unregisterUpstream = upstream.register(root);
            const unregisterBridge = bridge.registerControllable(root);
            return () => {
              unregisterBridge();
              unregisterUpstream();
            };
          },
        };
      }),
    ),
  );
};
