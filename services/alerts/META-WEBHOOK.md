# Meta delivery receipts

The gateway exposes `GET` and `POST /api/alerts/meta-webhook`. GET returns Meta's
verification challenge as plain text. POST passes bounded, exact raw bytes to the
Alerts owner, which checks the `X-Hub-Signature-256` HMAC before parsing statuses.

Set these only through the staging deployment's environment/secret mounts:

- `META_WEBHOOK_ENABLED=true` (disabled by default)
- `META_APP_SECRET` or `META_APP_SECRET_FILE`
- `META_WEBHOOK_VERIFY_TOKEN` or `META_WEBHOOK_VERIFY_TOKEN_FILE`
- Existing `META_PHONE_NUMBER_ID` or `META_PHONE_NUMBER_ID_FILE`

The gateway uses its existing internal Alerts transport and internal token. It
does not need the Meta app secret. Register the exact HTTPS callback URL in Meta
and subscribe to message statuses. Configure the verification token there to
match the mounted token; never put values in Git, chat, or logs.

The owner derives the tenant from the stored Meta message ID and recipient hash.
It checks the configured phone-number ID. Unknown/early associations and concurrent
write conflicts return 503 so Meta retries instead of losing delivery proof.
Older timestamps, duplicates and status regressions never overwrite newer proof.
A delivered/read receipt is terminal even if a later failure arrives. Meta's
`sent` means accepted/submitted; it never means recipient delivery.

Meta payloads remain available for explicit retry after an asynchronous failure,
until delivered/read confirmation or the job's existing expiry. A retry clears
the previous message's callback evidence before submission. SMTP send acceptance
and failure/retry tracking continue through the existing outbox; delivery requires
authenticated provider evidence through the configured v1 callback.

Live proof still requires designated test recipients, mounted verification
secrets, Meta webhook registration, one controlled WhatsApp message and email,
and readback of accepted/delivered/failed/retry records. No live messages are sent
by the unit tests. Providers retry unmatched callbacks; there is no separate
callback inbox, so outages longer than the provider's retention window require
manual reconciliation.

Protocol references: [Meta webhook verification](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/webhooks/start/)
and [Meta status notifications](https://www.postman.com/meta/whatsapp-business-platform/request/rgtfq23/message-status-update-notifications).
