// Where the page runs, read once at load: through the public origin or on the machine, and inside the macOS app or not.
// Its own module so views can read it without importing app.ts (which imports them).

/** Opened through a front (the public origin): loopback URLs don't reach this machine; reviews go through r/<routeId>/. */
export const remote = !/^(127\.|localhost$|\[::1\]$)/.test(location.hostname);
/** Set by the macOS app (app/src/main.rs), which opens local pages in its tabs. */
export const inApp = 'reviewroomApp' in window;
