/**
 * The one registry per process (AR-21, docs/spec/15 condition 4), wired to devices and the
 * database. `src/sessions/registry.ts` decides; this carries out its effects: messages go to
 * the open streams (`hub.ts`), and entries and assignment histories are saved behind it
 * (DV-15, DV-16).
 *
 * Events are applied one at a time, in arrival order, so two requests never interleave.
 *
 * The registry belongs to the active event (DV-12a). When an admin changes it, the old event's
 * devices are signed out and its entries removed; its assignment histories stay, because a late
 * record for that event still needs them (RT-35).
 */
import type { Db } from "mongodb";
import { checkJoinCode, type JoinCodeCheck } from "@/auth/join-code";
import { demoMatchDone, demoWaiting, nextDemoMatch } from "@/demo/match";
import { demoActive } from "@/demo/database";
import { getDb } from "@/db/client";
import { Refusal, refusalResponse } from "@/lib/refusal";
import { getEvent } from "@/db/events";
import { addScouter, findScouter, namesOf } from "@/db/scouters";
import { effectiveMatches, getSchedule, updateSchedule } from "@/db/schedules";
import {
  assignmentCollection,
  createAssignmentStore,
  createSessionStore,
  sessionCollection,
  type AssignmentStore,
  type SessionStore,
} from "@/db/sessions";
import { getSettings } from "@/db/settings";
import {
  assignmentId,
  DEFAULT_TENANT,
  type Assignment,
  type MatchLevel,
  type MatchRef,
  type ObjectIdHex,
  type ScheduledMatch,
  type TenantId,
} from "@/data/types";
import type { TeamKey } from "@/data/team";
import { matchLabel } from "@/schedule/labels";
import { Hub, HEARTBEAT_MS, STREAM_HEADERS, type Connection } from "./hub";
import {
  apply,
  deviceView,
  holdingKey,
  restore,
  type CurrentMatch,
  type DeviceMessage,
  type DeviceView,
  type RegistryEvent,
  type RegistryState,
  type Result,
} from "./registry";

type Without<T> = T extends unknown ? Omit<T, "now"> : never;

const NO_EVENT = new Refusal(
  409,
  "no-active-event",
  "No event is active. An admin must choose one.",
);
const NOT_SIGNED_IN = new Refusal(401, "not-signed-in", "Sign in again.");

export interface RuntimeOptions {
  db: Db;
  tenantId?: TenantId;
  now?: () => number;
  heartbeatMs?: number;
  sessions?: SessionStore;
  assignments?: AssignmentStore;
  /** Demo mode (#374): SPOT lets visitors in and moves on to the next match. By default, the server's. */
  demo?: boolean;
}

export interface AdminEntry {
  scouterId: string;
  /** The scouter's name from the roster (SEC-8: admins only). */
  name: string;
  status: DeviceView["status"];
  connected: boolean;
  matchLevel: DeviceView["matchLevel"];
  matchNumber: number | null;
  team: string | null;
  alliance: DeviceView["alliance"];
  accepted: boolean;
  entered: boolean;
}

/** What admin views poll (NF-5, RT-14c). */
export interface AdminSnapshot {
  eventId: ObjectIdHex;
  match: CurrentMatch | null;
  rules: RegistryState["rules"];
  entries: AdminEntry[];
}

export type DeviceAction = "accept" | "start" | "finish" | "ready" | "sign-out";

export class Runtime {
  readonly hub = new Hub();
  private state: RegistryState | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly db: Db;
  private readonly tenantId: TenantId;
  private readonly now: () => number;
  private readonly heartbeatMs: number;
  private readonly sessions: SessionStore;
  private readonly assignments: AssignmentStore;
  private readonly demo: () => boolean;

  constructor(options: RuntimeOptions) {
    this.db = options.db;
    this.tenantId = options.tenantId ?? DEFAULT_TENANT;
    this.now = options.now ?? Date.now;
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
    this.sessions = options.sessions ?? createSessionStore(sessionCollection(options.db));
    this.assignments =
      options.assignments ?? createAssignmentStore(assignmentCollection(options.db));
    const { demo } = options;
    this.demo = demo === undefined ? demoActive : () => demo;
  }

  /** Run `task` after every earlier one, so events never interleave. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The registry for the active event, loaded or switched as needed; null if none is active. */
  private async current(): Promise<RegistryState | null> {
    const settings = await getSettings(this.db, { tenantId: this.tenantId, now: this.now() });
    const eventId = settings.activeEventId;
    if (this.state && this.state.eventId !== eventId) {
      // The active event changed: its devices sign in again, to the new event.
      this.hub.signOutAll();
      this.sessions.removeEvent(this.state.eventId, this.tenantId);
      this.state = null;
    }
    if (eventId === null) return null;
    if (!this.state) {
      const schedule = await getSchedule(this.db, eventId, this.tenantId);
      const [entries, assignments] = await Promise.all([
        this.sessions.load(eventId, this.tenantId),
        this.assignments.load(eventId, this.tenantId),
      ]);
      this.state = restore({
        eventId,
        tenantId: this.tenantId,
        rules: settings.startRules,
        match: currentMatchOf(effectiveMatches(schedule), schedule.currentMatch),
        entries,
        assignments,
        now: this.now(),
      });
    }
    const { rules } = this.state;
    const wanted = settings.startRules;
    if (rules.quorum !== wanted.quorum || rules.startOnFirstScouter !== wanted.startOnFirstScouter)
      this.dispatch({ type: "setRules", rules: wanted });
    return this.state;
  }

  private async required(): Promise<RegistryState> {
    const state = await this.current();
    if (!state) throw NO_EVENT;
    return state;
  }

  /** Apply one event and carry out its effects. Call only inside `serial`. */
  private dispatch(event: Without<RegistryEvent>): Result {
    const result = apply(this.state!, { ...event, now: this.now() } as RegistryEvent);
    this.state = result.state;
    for (const effect of result.effects) {
      if (effect.type === "send") this.hub.send(effect.to, effect.message);
      else if (effect.type === "saveEntry") this.sessions.save(effect.entry);
      else if (effect.type === "removeEntry") this.sessions.remove(effect.id, this.tenantId);
      else this.assignments.save(effect.assignment);
    }
    return result;
  }

  private refuseIfError(result: Result) {
    if (result.error) throw new Refusal(409, "refused", result.error);
  }

  /** The scouter's session, if this device holds it. */
  private sessionOf(state: RegistryState, scouterId: string, deviceId: string) {
    const entry = state.entries[scouterId];
    if (!entry) throw NOT_SIGNED_IN;
    if (entry.deviceId !== null && entry.deviceId !== deviceId)
      throw new Refusal(
        401,
        "other-device",
        "You signed in on another device. Sign in here again.",
      );
    return entry;
  }

  // ----------------------------------------------------------------- devices

  /**
   * Sign in for assignment (RT-1). The join code is checked here, so a stranger cannot take
   * robots. Scouting without the server never needs this (SEC-9).
   */
  signIn(
    scouterId: string,
    deviceId: string,
    joinCode: string | null,
    name?: string,
  ): Promise<{ view: DeviceView; name: string }> {
    return this.serial(async () => {
      const state = await this.required();
      const event = await getEvent(this.db, state.eventId, this.tenantId);
      const check: JoinCodeCheck = event
        ? checkJoinCode(event, joinCode)
        : { ok: false, reason: "no-code", message: NO_EVENT.message };
      if (!check.ok) throw new Refusal(403, "join-code", check.message);
      // SEC-6: a session belongs to a scouter on the roster. "I'm not on the list" sends a name,
      // which adds them (SEC-7); an ID already on the roster keeps its name.
      // An ID merged into another record finds that one (SEC-6a): the device keeps its ID.
      let scouter = await findScouter(this.db, scouterId, this.tenantId);
      if (!scouter && name)
        scouter = (await addScouter(this.db, { id: scouterId, name, tenantId: this.tenantId }))
          .scouter;
      if (!scouter)
        throw new Refusal(
          404,
          "not-on-roster",
          "That student ID is not on the roster. Choose \u201cI\u2019m not on the list\u201d to add yourself.",
        );
      // The old device first, so it never sees the new device's state.
      this.hub.signOutOtherDevices(scouterId, deviceId);
      // Connected means a stream is open (RT-29); the device opens one after signing in.
      this.dispatch({
        type: "signIn",
        scouterId,
        deviceId,
        connected: this.hub.isConnected(scouterId),
      });
      await this.demoTurn();
      return {
        view: deviceView(this.state!, this.state!.entries[scouterId]),
        name: scouter.displayName,
      };
    });
  }

  /** What a device does on the waiting and match screens. */
  act(scouterId: string, deviceId: string, action: DeviceAction): Promise<DeviceView | null> {
    return this.serial(async () => {
      const state = await this.required();
      this.sessionOf(state, scouterId, deviceId);
      const type = action === "sign-out" ? "signOut" : action;
      const result = this.dispatch({ type, scouterId } as Without<RegistryEvent>);
      this.refuseIfError(result);
      await this.demoTurn();
      if (action === "sign-out") {
        this.hub.signOutOtherDevices(scouterId, "");
        return null;
      }
      return deviceView(this.state!, this.state!.entries[scouterId]);
    });
  }

  /**
   * Open a device's stream (RT-5 to RT-8). The first message is the scouter's state, so every
   * reconnect resynchronizes (docs/spec/15, condition 2). Closing it marks the scouter
   * disconnected at once if it was their last stream (RT-29).
   */
  async openStream(scouterId: string, deviceId: string, signal: AbortSignal): Promise<Response> {
    let connection: Connection | undefined;
    const onClosed = (c: Connection) =>
      void this.serial(async () => {
        if (this.hub.forget(c) && this.state?.entries[c.scouterId]) {
          this.dispatch({ type: "disconnect", scouterId: c.scouterId });
          await this.demoTurn();
        }
      });
    const opened = await this.serial(async () => {
      const state = await this.required();
      this.sessionOf(state, scouterId, deviceId);
      let ready!: (c: ReadableStreamDefaultController<Uint8Array>) => void;
      const controller = new Promise<ReadableStreamDefaultController<Uint8Array>>(
        (r) => (ready = r),
      );
      const body = new ReadableStream<Uint8Array>({
        start: (c) => ready(c),
        cancel: () => connection?.close(),
      });
      connection = this.hub.connect(
        scouterId,
        deviceId,
        await controller,
        onClosed,
        this.heartbeatMs,
      );
      this.dispatch({ type: "connect", scouterId });
      await this.demoTurn();
      // After the state, what an admin set for every device (A-19, SC-28).
      this.hub.send(scouterId, await this.settingsMessage());
      return body;
    });
    if (signal.aborted) connection?.close();
    else signal.addEventListener("abort", () => connection?.close(), { once: true });
    return new Response(opened, { headers: STREAM_HEADERS });
  }

  // ----------------------------------------------------------------- admins

  async snapshot(): Promise<AdminSnapshot | null> {
    const snapshot = await this.serial(async () => {
      const state = await this.current();
      if (!state) return null;
      return {
        eventId: state.eventId,
        match: state.match,
        rules: state.rules,
        entries: Object.values(state.entries)
          .sort((a, b) => a.signedInAt - b.signedInAt || a.scouterId.localeCompare(b.scouterId))
          .map((e) => {
            const view = deviceView(state, e);
            return { scouterId: e.scouterId, name: e.scouterId, connected: e.connected, ...view };
          }),
      };
    });
    if (!snapshot) return null;
    // Outside the queue: a roster read need not hold up devices.
    const names = await namesOf(
      this.db,
      snapshot.entries.map((e) => e.scouterId),
      this.tenantId,
    );
    for (const e of snapshot.entries) e.name = names.get(e.scouterId) ?? e.scouterId;
    return snapshot;
  }

  private async settingsMessage(): Promise<DeviceMessage> {
    const settings = await getSettings(this.db, { tenantId: this.tenantId, now: this.now() });
    return {
      kind: "settings",
      fieldFlipped: settings.fieldFlipped,
      eventId: settings.activeEventId,
    };
  }

  /**
   * An admin changed the settings (#357): follow them now rather than at the next request. A new
   * active event signs every device out (they sign in to it); new start rules apply at once; the
   * field orientation goes to every open stream (A-19, SC-28).
   */
  settingsChanged(): Promise<void> {
    return this.serial(async () => {
      await this.current();
      this.hub.broadcast(await this.settingsMessage());
    });
  }

  /**
   * The schedule changed (#355): follow it. If the current match's teams were corrected, only
   * robots that left it are taken back; if the current match left the schedule, there is none.
   */
  scheduleChanged(): Promise<void> {
    return this.serial(async () => {
      const state = await this.current();
      if (!state) return;
      const schedule = await getSchedule(this.db, state.eventId, this.tenantId);
      const match = currentMatchOf(effectiveMatches(schedule), schedule.currentMatch);
      if (match === null && state.match === null) return;
      this.dispatch({ type: "setMatch", match });
    });
  }

  /** Choose the current match by its level and number in the schedule, or none (RT-16). */
  setMatch(ref: MatchRef | null): Promise<void> {
    return this.serial(async () => {
      const state = await this.required();
      const schedule = await getSchedule(this.db, state.eventId, this.tenantId);
      await this.moveTo(state.eventId, effectiveMatches(schedule), ref);
      await this.demoTurn();
    });
  }

  /** Make `ref` the current match, saved with the schedule; inside `serial`. */
  private async moveTo(eventId: ObjectIdHex, matches: ScheduledMatch[], ref: MatchRef | null) {
    const match = currentMatchOf(matches, ref);
    if (ref !== null && !match)
      throw new Refusal(
        404,
        "no-such-match",
        `${matchLabel(ref.level, ref.number)} is not in the schedule.`,
      );
    await updateSchedule(
      this.db,
      eventId,
      { currentMatch: ref },
      { tenantId: this.tenantId, now: this.now() },
    );
    this.dispatch({ type: "setMatch", match });
  }

  /**
   * On a demo (#374, DM-MODE-2, RT-13), SPOT does what an admin would, after anything that may
   * change who is waiting; inside `serial`.
   *
   * - **The next match:** once the current one is over, the next comes up, so a visitor who
   *   submits is given a robot in it.
   * - **Letting in:** everyone waiting with a robot in the match is let in at once. Nobody waits
   *   for six scouters, which a demo rarely has, or for an admin, who is not there.
   */
  private async demoTurn() {
    if (!this.demo() || !this.state?.match) return;
    if (demoMatchDone(this.state)) {
      const state = this.state;
      const matches = effectiveMatches(await getSchedule(this.db, state.eventId, this.tenantId));
      const next = nextDemoMatch(matches, state.match!);
      if (next) await this.moveTo(state.eventId, matches, next);
    }
    if (this.state?.match && demoWaiting(this.state)) this.dispatch({ type: "adminStart" });
  }

  /**
   * Start the active event afresh (the demo's reset, AD-27): every device signs in again, the
   * event's sessions and assignments are removed and written, and only then does `task` rewrite
   * the event's data, so nothing saved behind brings them back. The registry loads again after.
   */
  restart<T>(task: () => Promise<T>): Promise<T> {
    return this.serial(async () => {
      this.hub.signOutAll();
      if (this.state) {
        this.sessions.removeEvent(this.state.eventId, this.tenantId);
        this.assignments.removeEvent(this.state.eventId, this.tenantId);
      }
      await Promise.all([this.sessions.flush(), this.assignments.flush()]);
      this.state = null;
      return task();
    });
  }

  adminStart(): Promise<void> {
    return this.serial(async () => {
      await this.required();
      this.refuseIfError(this.dispatch({ type: "adminStart" }));
    });
  }

  release(scouterId: string, to?: string): Promise<void> {
    return this.serial(async () => {
      await this.required();
      this.refuseIfError(this.dispatch({ type: "release", scouterId, to }));
      await this.demoTurn();
    });
  }

  remove(scouterId: string): Promise<void> {
    return this.serial(async () => {
      await this.required();
      this.refuseIfError(this.dispatch({ type: "remove", scouterId }));
      await this.demoTurn();
    });
  }

  // ----------------------------------------------------------------- submissions

  /**
   * Who held a robot in a match (DV-16), for settling the records that arrive for it (#360,
   * RT-35, RT-36): the registry's own copy for the active event, which the database may not have
   * caught up with, or the saved history for an earlier event.
   */
  assignmentOf(
    eventId: ObjectIdHex,
    level: MatchLevel,
    matchNumber: number,
    team: TeamKey,
  ): Promise<Assignment | null> {
    return this.serial(async () => {
      if (this.state?.eventId === eventId) {
        const a = this.state.assignments[holdingKey(level, matchNumber, team)];
        return a ? structuredClone(a) : null;
      }
      return assignmentCollection(this.db).findOne({
        _id: assignmentId(eventId, level, matchNumber, team),
        tenantId: this.tenantId,
      });
    });
  }

  /** Wait for every queued event and every write behind them. For tests and shutdown. */
  async flush(): Promise<void> {
    await this.serial(async () => undefined);
    await Promise.all([this.sessions.flush(), this.assignments.flush()]);
  }

  /**
   * The server is stopping (#412, `src/server/shutdown.ts`): end every stream, so devices
   * reconnect to the next process, then save the registry, so a restart during an event loses no
   * assignment (DV-15, DV-16).
   */
  async shutdown(): Promise<void> {
    this.hub.closeAll();
    await this.flush();
  }
}

function currentMatchOf(
  matches: ReturnType<typeof effectiveMatches>,
  ref: MatchRef | null,
): CurrentMatch | null {
  const m =
    ref === null
      ? undefined
      : matches.find((x) => x.level === ref.level && x.number === ref.number);
  return m ? { level: m.level, number: m.number, red: m.red, blue: m.blue } : null;
}

// ------------------------------------------------------------------- the process's runtime

const store = globalThis as typeof globalThis & { __spotRuntime?: Promise<Runtime> };

/**
 * The process's runtime, kept on `globalThis` so `next dev` reloads keep the registry and the
 * open streams (docs/spec/15 Part 2).
 */
export function getRuntime(): Promise<Runtime> {
  store.__spotRuntime ??= getDb().then((db) => new Runtime({ db }));
  store.__spotRuntime.catch(() => delete store.__spotRuntime);
  return store.__spotRuntime;
}

/** Forget the process's runtime. Tests only. */
export function resetRuntime() {
  delete store.__spotRuntime;
}

export { Refusal, refusalResponse };
