# Schema status and extra validations
These are **proposed contract-lock candidates**, not currently available API routes. No supplier should begin sending a target payload until Veyviz advertises that specific deployed version and the service-client purpose is enabled. Keep the deployed current external contract during a bounded transition; don't make these fields mandatory on it silently.

JSON Schema checks shape, types and enum bounds. It does not prove tenant authority, lookup existence, timing order, band coverage, correct source association, measured provider quality, state-machine legality, transaction durability or permission. Those checks are mandatory in the owning service and tested in fixtures.

Additional validation required:
- `tenantId` always injected/resolved from machine/user authority, not chosen by supplied body.
- Source event digest excludes retry wrappers but includes all immutable business fields; canonical format/hash version documented and cross-language-tested.
- Band ordering non-overlap; open/closed boundaries explicit. Duration/count/percent/fraction different units; percentage checks0..100 and fraction0..1. Compatible metric/method required.
- Event end >= start; future/late policy version; producer generation and contiguous sequence gaps; new generation cannot overwrite active owner without fencing.
- available Reading method/value valid for metric; unavailable branch null+reason only. Attribute unknown/not_supported requires null; observed requires value. Do not turn missing confidence into0.
- Picture Review baseRef/image must match committed same-tenant base artifact; reviewer purpose and model qualified. Local advisory excluded unless separately approved; text bounded and sanitized.
- Staff actor from session, assignee exists/authorized and action allowed at expected version.
- Rule can choose only tenant-enabled taxonomy and compatible profile; no stored arbitrary expression/SQL.
- Parent source and later track can arrive independently; callback pending/retry_later is not final application acceptance.

Example counts, timeouts and severity thresholds are scenario fixtures, not provider capacity requirements or universal defaults.
