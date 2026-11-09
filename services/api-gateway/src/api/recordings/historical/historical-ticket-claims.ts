import { HistoricalControlGrantSchema, historicalAudience, type HistoricalControlGrant } from '@veyviz/contracts/dist/recording-historical-session';

/** Feed these claims to the existing RtspAuthService key; never introduce another signer/key. */
export function historicalTicketClaims(input: HistoricalControlGrant, now = Date.now()) {
  const grant = HistoricalControlGrantSchema.parse(input);
  if (grant.issuedAt % 1000 || grant.expiresAt % 1000 || grant.issuedAt > now + 5_000 || grant.expiresAt <= now) throw new Error('historical assertion clock invalid');
  return { payload: grant, audience: historicalAudience(grant.binding), subject: grant.subject,
    jti: grant.commandId, issuedAt: grant.issuedAt / 1000, expiresAt: grant.expiresAt / 1000 };
}
