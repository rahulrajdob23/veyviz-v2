# V06 actual focused checks

Cwd `services/api-gateway`: `rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/services/storage.service.range.spec.ts src/common/problem.filter.spec.ts src/api/media/media.service.spec.ts`.

Unified execution session47994 exited0:3suites77tests passed,20.639seconds. Existing JS-transform warnings and deliberate filter503/599 log-sanitization test output remain warnings, not acceptance failures. Native actor/server source has not yet been rebuilt; root owns the canonical compile.

Meaningful range checks exercise the real StorageService method with controlled external-file leaf only: known zero/nonzero open/closed/suffix unsatisfiable ranges refuse416 before stream creation; successful206bounds and clamping remain; malformed/multi-range400remain; invalid/unsafe metadata never invents known size. The actual native GCS SDK/public HTTP proof is separate and remains required. Global filter checks accept bounded headers only from the trusted local exception class, preserve no-store, and reject arbitrary HTTP/RPC/body header metadata. Existing guarded MediaService tests pass unchanged.

Before-relative production patches are retained. Source changes are confined to the approved shared Gateway storage path plus global problem header mapping; no model/schema/DTO/Web/Recordings service or deployment change.
