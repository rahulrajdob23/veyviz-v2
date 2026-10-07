P02 v2 successor prepared for ROOT review

Freeze: 4ebddc7f2071fdbaf4101713779b13883df15c05511b78fe2a9d79b6bfaa8d5c
Control: ea51b24d1fb4906fe1ce0d3821d9e3d2c8e8624fdb2b0b51e0af2b9536f8f6d7
Command: d5520a2128044d0758a234308ef2b30f07eef0492c4096355c4361753bea76c8

All 381 historical pins remain unchanged; 398 total pins. Both selected native v2 module bytes and controller/cache constructor identities pass source checks. Existing real native PG qualification is pinned. Original main/cold/monitor and gates are retained; the additive v2 checks run before independent cold and after IAM inverses. The fresh owned Audit DB is admitted absent at runtime and dropped only after exact owner/OID and zero-client checks. Old invalid v1 history remains untouched.

ROOT must own the exclusive lease and recheck 2300MiB. EntryOnly refuses before effects. This task did not run owners, connect PG, use tokens or launch Docker. Family acceptance requires ROOT full actual receipt and clean inverses.

Exact full command:

powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File artifacts/workflow-recovery-20261001/execution/permissions/P02-audit-v2-20261007-command.ps1 -ReadySHA256 4ebddc7f2071fdbaf4101713779b13883df15c05511b78fe2a9d79b6bfaa8d5c -RootAdmissionConfirmed

Detailed paths/hashes and qualifiers: artifacts/workflow-recovery-20261001/execution/permissions/P02-audit-v2-20261007-root-packet.json
