// ============================================================
// SLOT-GRACE.JS — how long a lab app keeps a slot for an Unavailable controller
// ============================================================
//
// One value for the lab's apps (docs/CONTROLLERS-AND-PLAYERS.md, "How long a
// slot outlasts an Unavailable controller"): Energy Blade, the player
// navigator and the multi overlay keep a PlayerControllerSlot this long after
// its controller became Unavailable (switched off, out of range, disconnected,
// a phone that locks). If the controller is Available again in time, it plays
// on for the same player with no press; if not, the slot is unbound.
//
// Pure: no imports, so it runs in Node tests.
// ============================================================

export const UNAVAILABLE_SLOT_KEPT_MS = 30000;
