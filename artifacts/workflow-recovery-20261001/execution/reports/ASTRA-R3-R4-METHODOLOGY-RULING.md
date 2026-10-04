# R3/R4 methodology — Astra medium, 2026-10-02

Read-only review of R3-R4-METHODOLOGY-PACKET.md and original sources. Required tests remain required; no implementation proof supplied.

R3 approves incident-only reconciliation, not all-family completion. Existing incident owner projection supplies revision/transaction/completeness; other families still need authoritative correction/deletion feeds and separate owner leases. Define legacy/shadow/owner selection explicitly, freeze source and diagnostics, preserve frozen old runs and avoid owner-failure fallback. Missing identity/watermark means not_comparable. Test projection+cursor abort, bounded repair/restart, correction/delete/reassignment/overflow, incomparable snapshots, mode reversal for new runs and unchanged old runs.

R4 metric is daily detection count, never substituted daily unique incidents. Require 84 complete local-calendar days under one frozen owner revision and explicit timezone, exclude partial current day. Missing rows become zero only with completeness authority.

Predeclare lag-7, seven-day horizon, first 56 days calibration and four seven-day held-out origins. Every origin/baseline uses preceding observations only; final forecast may use all 84 after validation. Pooled held-out MAE must be no worse than both prespecified baselines; record per-horizon errors/signed bias. Ties pass with no demonstrated gain.

Use per-horizon 90% empirical absolute-error bands, at least 20 finite training-only errors each, rank ceil(0.9*(n+1)), unavailable if rank exceeds samples. Clamp lower count bounds to zero; retain precise point estimates. Label empirical ranges, not guaranteed coverage. Show held-out covered/total counts; four per horizon cannot validate 90% coverage.

Complete all-zero/constant histories are valid degenerate series. Sparse/missing evidence differs from zero. Freeze method/version, acceptance, ranges, counts, baselines, completeness/watermark and unavailable reasons. Held-out changes cannot change declared method or training calibration. Test interval rank, tie, boundary completeness, zero/constant, leakage, and immutable replay after mode/method changes. Actual owner history, render and browser proof remain independent gates.
