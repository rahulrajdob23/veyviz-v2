# Derived-support signing extension ruling

Allow the proposed extension. A rebuilt vendor image is not an unmodified mirror; adding derived-support is more truthful and smaller than forcing these two images into the first-party image inventory. Keep both existing classification branches unchanged. Require immutable _BASE_IMAGE_REF for derived jobs only, reject a missing/malformed/unapproved base, and bind it to the authenticated originating build plus provenance materials. Derived-support receives no mirror exception and no implicit first-party exception; ordinary vulnerability thresholds remain unchanged.

The new signing-config hash does not by itself invalidate historical signatures. Reuse each of the14 old successes only through explicit compatibility evidence:

1. Authenticate its exact original job/config at its recorded source revision, image digest, origin, classification, substitutions, service account, KMS key and three evidence-object generations/hashes; retain that original config digest in its proof.
2. Compare the old-classification execution path of the new config with the authenticated old path: scanner/version/database-age rule, applicable vulnerability policy, evidence export, signing and verification semantics must be equivalent. An added derived-only material or parameter must not change legacy execution or require a substituted value there.
3. Verify each retained vulnerability report against the actual current applicable policy and configured database-age limit at reuse time. Preserve the14/42 authenticated eligibility results only while these conditions still hold; do not generalize this to replaced images.
4. Add executed regression cases for both legacy classes showing unchanged generated policy/provenance and for derived jobs showing base material, fail-closed missing-base handling and no inherited exceptions. Bind the compatibility decision to old/new config hashes and validator hash.

No relabeling old proofs, no synthetic new-config provenance, and no full rescan merely because an unrelated classification branch was added. Every derived output still needs its own fresh SBOM/scan/signature/attestations and complete Runtime origin checks.
