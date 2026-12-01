"use client";

/**
 * The match screen in the scouting client (#359): the scouting screen from #322, filling the
 * device's screen in landscape (NF-1), with the status line's connection, match and team (SC-1). Each
 * press is saved on the device as it happens, so a reload resumes the same presses and clock
 * (RT-26). The alliance comes from the schedule and the field orientation from the admin
 * setting, which place the alliance-relative buttons and turn the map (SC-28).
 */
import { useCallback, useMemo, type ReactNode } from "react";
import { ScoutingScreen } from "@/components/scouting/scouting-screen";
import { useScoutingSession } from "@/components/scouting/use-scouting-session";
import type { MatchScoutingConfig } from "@/config/types";
import type { ActiveMatch } from "@/scouter/match";
import type { SessionState } from "@/scouting/session";

export function MatchPage({
  match,
  config,
  fieldFlipped,
  onChange,
  status,
}: {
  match: ActiveMatch;
  config: MatchScoutingConfig;
  fieldFlipped: boolean;
  /** After every press, with the new state: save it, and act on a start or a submit. */
  onChange(state: SessionState): void;
  /** The status line's left side, given the clock's speed control (BL-230). */
  status(speed: { value: number; set(speed: number): void }): ReactNode;
}) {
  const settings = useMemo(
    () => ({ alliance: match.alliance, fieldFlipped }),
    [match.alliance, fieldFlipped],
  );
  const session = useScoutingSession(config, settings, {
    initial: match.state,
    onChange: useCallback((state: SessionState) => onChange(state), [onChange]),
  });
  const speed = { value: session.state.clock.speed, set: session.setSpeed };
  return (
    <>
      {/*
       * NF-1: a phone's browser hides its bars only when the page scrolls, and the scouting
       * screen never does. In a browser tab on a touch screen, the page is a little taller than
       * the screen with its bars hidden, so one swipe up hides them; the scouting screen, fixed,
       * fits what shows either way. Installed on the home screen, SPOT has no bars to hide, and
       * with a mouse, nothing scrolls, so no scroll bar takes room from the screen.
       */}
      <div
        aria-hidden
        className="pointer-coarse:h-[calc(100lvh+1px)] [@media(display-mode:standalone)]:hidden"
      />
      {/* NF-1: clear of the phone's camera cut-out, rounded corners and home bar (globals.css). */}
      <div className="bg-background p-safe-0 fixed inset-0">
        <ScoutingScreen session={session} status={status(speed)} />
      </div>
    </>
  );
}
