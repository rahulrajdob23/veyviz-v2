import {createHash} from 'node:crypto';
import {z} from 'zod';
import {WatchlistAlertMatchProjectionSchema} from './watchlist-match-projection.dto';
const ref=z.string().trim().min(1).max(300);
export const WatchlistMatchReceiptRequestSchema=z.object({alertId:ref,cameraResourceId:ref,expectedHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type WatchlistMatchReceiptRequest=z.infer<typeof WatchlistMatchReceiptRequestSchema>;
/** The stored event time is an assertion, not verified camera clock evidence. */
export function watchlistClassificationHash(tenantId:string,classification:z.infer<typeof WatchlistAlertMatchProjectionSchema>){
 const c=WatchlistAlertMatchProjectionSchema.parse(classification);
 return createHash('sha256').update(JSON.stringify(['watchlist.classification.v1',tenantId,c.alertId,c.watchlistPersonId,c.cameraResourceId,c.occurredAt,c.matchScore,c.thresholdApplied,c.thresholdSource,c.decision,c.profileRevision??null,c.matcherVersion??null,c.evidenceState])).digest('hex');
}

/** Stable identity for the owner's classification event; this is not camera timing evidence. */
export function watchlistClassificationOccurrenceId(tenantId:string,alertId:string,classificationHash:string){
 return `watchlist-classification:${createHash('sha256').update(JSON.stringify([tenantId,alertId,classificationHash])).digest('hex')}`;
}
