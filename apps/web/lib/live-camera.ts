import type { Camera } from '@veyviz/shared';

/**
 * A camera row as `/web-api/live/cameras` actually delivers it.
 *
 * `Camera` in `@veyviz/shared` does not declare `floorLabel` or `zoneLabel`, but the gateway
 * does send them — see `services/api-gateway/src/api/live/live-camera-row.ts` — and the Live
 * wall shows them to the operator in place of a raw agent/zone id. Before this type existed,
 * every screen that wanted them wrote its own inline `camera as { floorLabel?: string }` cast,
 * so the same wire field was described three different ways in three files.
 *
 * Both fields stay optional: they are labels the owner service may not have set, so a screen
 * must still fall back to the id. This type widens `Camera`, it does not validate it.
 */
export type LiveCamera = Camera & {
  floorLabel?: string;
  zoneLabel?: string;
  activeIncidentCountToday?: number | null;
};
