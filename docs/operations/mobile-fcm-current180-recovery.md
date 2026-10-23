# Mobile FCM current-state recovery

The first-use job `9db8aaf3-73e9-4936-a5c0-a765648cfe62` applied Helm revision180 but failed after its watch process exited early. Preserve the original failed provider and outcome. Do not repeat bootstrap, roll back its durable authority marker, or claim historical watch coverage.

The cleanup-only method `current180-recovery-v1` admits a separately qualified current-state read. It pins the original failure bytes and the read source, requires the complete successful read provider and fresh owner facts, and keeps `historicalWatchProved` and `originalFirstUseAccepted` false. The existing successful-first-use method remains available separately.

Recovery must establish the complete stored values/render, eight current workloads, protected images and HPA, the unique ready mobile service instance, unique durable authority marker, empty registries/jobs, and disabled sending. Existing cleanup still checks its finite changes, removal of the temporary source mount, preservation of key/marker, restored strategy/HPA, and unrelated services.

This change does not establish Samsung registration, notification arrival, correct tap navigation, or release readiness. Those require the subsequent Samsung-only normal-event test. At this checkpoint the new helper's 53 Cloud fixtures and current-state recovery are pending; static diff checking alone is not acceptance.
