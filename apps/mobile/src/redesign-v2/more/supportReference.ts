// Holds the most recent MobileApiError.requestId this tab has seen, so Help
// can show a real support reference.
//
// ponytail: module-level in-memory value, not persisted storage. The plan's
// Task 8 wanted this widened onto the shared ResourceState<T> type in
// state/resourceState.ts, which is a shared file outside this task's
// ownership (see the report). This gives Help a real, current reference
// without touching that file; it resets on app restart, which a shared field
// on ResourceState would not. requestId is a support-trace id, never a
// session or principal id - see mobileApiClient.ts.
let lastRequestId: string | null = null;

export function setLastRequestId(id: string | undefined): void {
  if (id) lastRequestId = id;
}

export function getLastRequestId(): string | null {
  return lastRequestId;
}
