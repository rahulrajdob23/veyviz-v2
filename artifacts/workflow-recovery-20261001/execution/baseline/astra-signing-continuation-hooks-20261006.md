1. In `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1`, add explicit signing-only continuation routing to `Invoke-ReleaseImageSigning` (1990); bypass Builds submissions before its caller (2498).
2. Guard manifest generation (1993): retain the original 38-record manifest byte-for-byte; create an immutable continuation manifest referencing its hash and exact approved replacement records.
3. Resolve effective records once for both signing and `Assert-ReleaseImageSigningEvidence` (2105); replacements need actual immutable image/origin evidence, never candidate tags.
4. Before the batch loop (2012), classify each effective record as verified success, submitted job awaiting readback, or eligible new attempt; retain `Resolve-RecordSourceRevision` (2019).
5. Reuse successes only after checking actual job/substitutions, image/source/origin/classification/KMS/config/policy bindings and authenticated evidence-object generations/hashes; status or filenames alone are insufficient.
6. Preserve each reused proof's original config digest; require explicit compatibility with current policy, never relabel old proofs with the new release digest or silently accept mismatches.
7. Resume every already-submitted ID through describe/readback, including kubectl; an interrupted batch may contain successful jobs beyond the first failure.
8. Put retries/new submissions and their receipts under a unique immutable attempt ID; change both local paths (2015/2062/2075) and cloud evidence prefix (2016).
9. This prefix change is essential: `cloudbuild.sign-image.yaml` writes objects with `--if-generation-match=0`, so retries cannot overwrite partial previous exports.
10. Replace end-only mutable summary (2098) with immutable continuation output referencing retained per-attempt receipts; Runtime requires exactly 38 unique effective successful proofs and complete authenticated objects.
11. Extend existing executed-PowerShell test pattern: mocked captures prove 14 valid successes submit zero, known IDs only read back, pending records submit once, retry preserves originals, second continuation submits zero, binding mismatch refuses before effects.
12. Expected work is 23 pending plus failed/replaced records only after their gates pass; unverified patched Tailscale digests remain a real blocker, not permission to sign vulnerable originals.
