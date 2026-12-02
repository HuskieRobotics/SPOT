"use client";

/**
 * Runs one scouting session (src/scouting/session.ts) in React: holds the state, ticks the clock
 * on every animation frame while something on screen changes with time, and passes the real time
 * to every operation. The scouting-screen preview and the scouting client (#359) use it.
 *
 * The client resumes a match after a reload from the state it saved (`initial`), and saves the
 * state after every operation (`onChange`). Ticks are not reported: the clock is read from real
 * time, so `advance` on the saved state replays whatever the clock did since (NF-3, RT-26).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MatchScoutingConfig } from "@/config/types";
import {
  advance,
  initialState,
  placePosition,
  press,
  setSpeed,
  skip,
  type ButtonRef,
  type ScoutingContext,
  type ScoutingSettings,
  type SessionState,
} from "@/scouting/session";
import { MATCH_COMPLETE_MS } from "@/scouting/view";

export interface ScoutingSession {
  state: SessionState;
  context: ScoutingContext;
  /** The real time the state was last brought up to; what the screen shows depends on it. */
  now: number;
  press(ref: ButtonRef): void;
  placePosition(tap: { x: number; y: number }): void;
  /** Jump to the next phase, segment or shift (the preview's skip control). */
  skip(): void;
  setSpeed(speed: number): void;
  /** A fresh session at the same speed. */
  restart(): void;
}

/** Whether the screen still changes with time, so the clock must keep ticking. */
function changesWithTime(state: SessionState, now: number): boolean {
  if (state.status === "running") return true;
  if (state.status === "ended" && state.endedAt !== null) {
    if (now - state.endedAt < MATCH_COMPLETE_MS) return true;
  }
  return state.positionLock !== null && now <= state.positionLock.until;
}

export interface SessionOptions {
  /** The state to start from instead of a new match. */
  initial?: SessionState;
  /** Called with the new state after every operation (a press, a tap, a speed change). */
  onChange?(state: SessionState): void;
}

export function useScoutingSession(
  config: MatchScoutingConfig,
  settings: ScoutingSettings,
  options: SessionOptions = {},
): ScoutingSession {
  const context = useMemo(() => ({ config, settings }), [config, settings]);
  // A state kept on the device (RT-26) is brought to the time now, as the first tick would, so the
  // first frame after a reload mid-match shows the clock where it is, not where it was saved
  // (#443). A new match has nothing to bring forward, and before a match starts nothing on the
  // screen reads the time, so a page rendered on the server matches the browser's.
  const [state, setState] = useState(() =>
    options.initial ? advance(options.initial, context, Date.now()) : initialState(config),
  );
  const [now, setNow] = useState(() => Date.now());

  // Report the state an operation produced, once React has it.
  const changed = useRef(false);
  const onChange = useRef(options.onChange);
  useEffect(() => {
    onChange.current = options.onChange;
  }, [options.onChange]);
  useEffect(() => {
    if (!changed.current) return;
    changed.current = false;
    onChange.current?.(state);
  }, [state]);

  // The ticker and the operations read the latest context without restarting.
  const contextRef = useRef(context);
  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  const ticking = changesWithTime(state, now);
  useEffect(() => {
    if (!ticking) return;
    let frame = 0;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      setState((s) => advance(s, contextRef.current, t));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ticking]);

  const run = useCallback(
    (operation: (s: SessionState, c: ScoutingContext, t: number) => SessionState) => {
      const t = Date.now();
      setNow(t);
      changed.current = true;
      setState((s) => operation(s, contextRef.current, t));
    },
    [],
  );

  return {
    state,
    context,
    now,
    press: useCallback((ref: ButtonRef) => run((s, c, t) => press(s, c, ref, t)), [run]),
    placePosition: useCallback(
      (tap: { x: number; y: number }) => run((s, c, t) => placePosition(s, c, tap, t)),
      [run],
    ),
    skip: useCallback(() => run((s, c, t) => skip(s, c, t)), [run]),
    setSpeed: useCallback((speed: number) => run((s, c, t) => setSpeed(s, c, t, speed)), [run]),
    restart: useCallback(
      () => run((s, c, t) => setSpeed(initialState(c.config), c, t, s.clock.speed)),
      [run],
    ),
  };
}
