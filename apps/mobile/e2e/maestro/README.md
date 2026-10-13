# Veyviz Android black-box test harness

The native UI matrix uses Maestro CLI **2.6.1** against an explicitly selected,
ADB-authorized device. Flows are added suite-by-suite only after the corresponding
controls have stable `testID` values.

Rules:

- Pass credentials only through `MAESTRO_*` environment variables.
- Never put credentials, tokens, tenant-private values, or device serials in YAML,
  command arguments, screenshots, JUnit, or committed artifacts.
- Raw output is temporary. Sanitize it before copying selected evidence into the
  release bundle, then delete the raw directory in a `finally` path.
- A source test, emulator flow, or screenshot is not physical-device proof.
- Real provider delivery, physical iOS, signed store artifacts, canary monitoring,
  and rollback proof remain agreed external gates.
