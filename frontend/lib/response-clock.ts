/**
 * Monotonic elapsed-time clock for card and multiple-choice answers.
 * Only foreground, unpaused time counts; a background tab or paused game
 * cannot make a learner look slower merely because they stepped away.
 */
export type ActiveResponseClock = {
    elapsedMs: number;
    activeSinceMs: number | null;
};

export const createActiveResponseClock = (): ActiveResponseClock => ({
    elapsedMs: 0,
    activeSinceMs: null,
});

export const setResponseClockActive = (
    clock: ActiveResponseClock,
    isActive: boolean,
    nowMs: number,
): void => {
    if (clock.activeSinceMs !== null) {
        clock.elapsedMs += Math.max(0, nowMs - clock.activeSinceMs);
        clock.activeSinceMs = null;
    }
    if (isActive) clock.activeSinceMs = nowMs;
};

export const getActiveResponseMs = (
    clock: ActiveResponseClock,
    nowMs: number,
): number | null =>
    clock.activeSinceMs === null && clock.elapsedMs === 0
        ? null
        : clock.elapsedMs +
          (clock.activeSinceMs === null
              ? 0
              : Math.max(0, nowMs - clock.activeSinceMs));
