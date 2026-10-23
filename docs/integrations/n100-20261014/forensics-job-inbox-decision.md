# Forensics transport decision — 15 October 2026

The user selected the on-premise job inbox. N100 connects outbound to the Hub, collects assigned recorded-video search jobs, processes the authorized recording/person inputs and returns results through the supported inbox worker contract. An externally reachable N100 HTTPS listener is not required for the selected design.

This supersedes earlier statements that the transport decision was unanswered and the recommendation to use external HTTPS dispatch. Previously recorded cloud-mode mock receipts remain valid only for their original scope; they do not prove inbox integration.

Product owner: verify and supply the current inbox claim/lease/result/evidence contracts, required ai.jobs.execute grant and enabled assigned worker with issued installation/session authority. The existing topology association alone is insufficient. Confirm the selected mode supports private result-image publication; the cloud-only callback/upload routes used in the mock must not be assumed usable in on-premise mode. Resolve any demonstrated gap within the selected inbox approach.

AI team owner: connect its existing N100 worker to that authorized inbox, persist job identity and progress, honour leases/cancellation, publish private evidence using the supported contract and submit stable results safely across retries/restarts. Keep MQTT wake handling and authenticated catch-up consistent with the issued worker contract.

Final proof still required: a real Hub-created search reaches N100, completes with matching or empty results, and its private image opens for an authorized user; verify duplicate, cancellation and unauthorized-access behaviour. No new inbox integration pass is awarded by this decision. No credentials, grants, listener, runtime configuration or deployment is changed by recording it. Existing mobile deployment ownership remains in place.
