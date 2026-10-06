# ROOT ONLY. Publish exact 5abc28be4b533acf6c14b9a12f7a6ac705ba3c1a first, then review the pinned executor/packet.
# One immutable attempt; a failed/pending submit is resumed by captured native ID, never by re-running this command.
& 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\baseline\keycloak-only-root-build-executor-20261006.ps1' `
 -ExpectedBuildImages keycloak `
 -RunId 'customer-native-keycloak-5abc28be4-20261006-build01' `
 -ApprovedExecutorSha256 'fd373b2c2cb5e4d402f7e630702e4363ff049665c154bc41db79e0d92116cc9c' `
 -ApprovedPacketSha256 'cf662d71ea96425abe5f4ffe2b8beb8ecd0fdc8bf893661869b99115dd606147' `
 -Execute
