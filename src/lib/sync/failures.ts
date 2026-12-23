/**
 * Concise, actionable sync error messages.
 */

export const EXPIRED = 'Code expired. Start a new sync code.';
export const UNSTARTED = 'Could not reach the sync relay. Check your connection.';
export const UNREACHABLE = 'Lost connection to the sync relay.';
export const UNROUTABLE = 'Could not establish a direct peer connection.';
export const UNANSWERED = 'Other device did not complete the handshake.';
export const SILENT = 'No device found with that code.';
export const STALLED = 'Connection timed out before syncing.';
export const UNPROVEN = 'Code verification failed.';
export const OUTDATED = 'Incompatible sync version on the other device.';
export const DISCONNECTED = 'Disconnected before sync finished.';
export const UNSAVED = 'Could not save synced cookbook locally.';
