# TPC Provider Canaries Final Proof

## Result

`PARTIAL`: the final deployed Product path proved report SMTP acceptance and
AiSensy WhatsApp acceptance. Alerts SMTP first failed because Helm still used
the retired login; that configuration is repaired and non-sending SMTP
verification now passes. A second alert send was not run because the approved
five-attempt canary budget was exhausted by durable retries.

## Live Evidence

- Report run `RPT-kgfstudio-20260711T233259-824` created one durable SMTP job.
  Status: `sent`; provider status: `accepted`; provider message id present;
  recipient masked by the API.
- Alert canary `tpc-provider-final-1783815262048` created one email job and one
  WhatsApp job. The WhatsApp job used AiSensy and reached `sent/accepted` in one
  attempt. The email job used the stale Alerts SMTP login, retried five times,
  and reached `retry_dead/auth_failed`.
- Cloud Build `18cd1f11-8a69-4aae-af7b-eb637b6a0750` built the alert correlation
  fix. Helm revision 346 deployed it; rollback/re-forward revision 348 restored
  it. Alerts now uses the current Brevo login, and live SMTP `verify()` passes.
- Alert delivery correlation now uses the public alert id. Focused Alerts tests
  passed and lock the same id across delivery, event outbox, and Watchlist.

## Remaining External Blocks

- No additional provider sends are allowed in this run. Final alert-email
  acceptance from a post-fix Product alert remains unexecuted because the retry
  budget is exhausted.
- Watchlist and topology webhook receiver canaries remain paused by owner
  decision. Existing receiver behavior is not claimed green.
- KGF Forensics live callback proof requires operator legal acceptance before a
  fresh browser/API search can be submitted.

No secret or raw recipient value is stored in this proof.
