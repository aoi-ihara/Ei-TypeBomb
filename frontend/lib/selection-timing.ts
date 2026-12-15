// Compatibility re-export for existing imports. New code uses response-clock.
export {
    createActiveResponseClock,
    getActiveResponseMs,
    getActiveResponseMs as readActiveResponseMs,
    setResponseClockActive,
    type ActiveResponseClock,
} from "./response-clock";
