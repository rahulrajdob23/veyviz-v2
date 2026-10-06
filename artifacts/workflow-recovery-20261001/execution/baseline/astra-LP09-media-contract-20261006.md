# LP09 media contract review

After actual reproduction, prefer optional internal `includeAvailability: true` on existing `recordings.media_metadata`, default false. This is a justified contract flag: export and playback callers already consume metadata and should not inherit an unnecessary HEAD probe. Keep availability owned by Recordings; LPR never inspects storage directly.

Run the probe only after existing tenant/camera/internal-token/media-owner/key validation. Return tri-state availability additively; LPR exposes its reference only for available, missing stays missing, unknown maps to the existing non-ready state without claiming confirmed transcoding. Keep private bucket/key out of LPR responses. A 500ms response timeout does not cancel underlying storage work: use bounded probe concurrency/request count as well, reusing existing limits where applicable.

Regression checks: omitted flag preserves metadata shape and performs zero availability probes; unauthorized scope performs zero probes; requested available/missing/unknown/timeout maps correctly; export and private proxy contracts remain valid. Exercise missing-object metadata through actual LPR and the private proxy, plus available playback and scope denial. Availability remains advisory: playback must independently authorize and tolerate deletion after probing.

Source evidence supports this option, not acceptance or a proven fix.
