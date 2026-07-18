# Stitch Runtime Accessibility Hardening

## Scope

The mobile runtime generator adds non-visual accessibility metadata to its inert, bundled Stitch HTML. The imported files under `apps/mobile/assets/stitch-source` remain immutable and continue to be verified against their byte counts and SHA-256 manifests.

The hardening is limited to:

- adding `lang="en"` and a deterministic Veyviz document title only when HTML source omits them, and using the registry's human title as the non-visible title/alt label for image-only screens;
- adding an accessible label to an existing `button` or `a` only when it has no accessible name and the source provides a deterministic `title`, `data-icon`, image `alt`, or Material Symbol token;
- removing source `autofocus` and `tabindex` overrides so the inert document uses native DOM focus order, without adding synthetic controls or `role="button"` to non-controls;
- adding animation and transition suppression only inside `@media (prefers-reduced-motion: reduce)`.

No visible text, element order, class, inline style, image, layout rule, or default-motion behavior is changed.

## Invariants

Every generated accessibility addition carries a generator-owned marker. Generation fails unless removing those marked additions recreates the pre-hardening runtime HTML byte-for-byte. This makes a change to body content, DOM order, classes, ordinary CSS, or images a hard failure rather than a review convention.

The focused contract test also snapshots every Stitch source file before and after a full temporary generation, checks byte counts and SHA-256 values, and verifies that all 47 emitted source hashes match the source files. It reconstructs the committed pre-hardening runtime and the temporary hardened runtime, removes only tagged accessibility additions, normalizes the explicitly allowed focus attributes, and requires every resulting HTML document to match byte-for-byte. The temporary output keeps the committed generated asset outside this worker's ownership boundary.

## Verification

```powershell
node --test tools/mobile/generate-sanitized-stitch-runtime.accessibility.test.mjs
node --check tools/mobile/generate-sanitized-stitch-runtime.mjs
```

This automated hardening is not a substitute for the release-gated TalkBack and VoiceOver device runs. Those tests must still verify spoken labels, traversal order, switch/keyboard behavior, reduced motion, dynamic type, and task completion on the store-signed builds.
