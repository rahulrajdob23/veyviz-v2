Read-only inventory found all4 retained Keycloak containers stopped; current config targets demo. The cached Keycloak26.7.4 image is available. No absence of users inside stopped original realms is claimed.

Request ONE new isolated workflow-w06-keycloak-26ad8a14 container,768MiB/384MiB Java heap, loopback-only free port, no volumes; TWO new realms f06-8c48a3cf and w06-foreign-26ad8a14; THREE generated real human accounts; TWO confidential hub-web authorization-code clients with service accounts/direct grants disabled and exact local NextAuth callback. Two realms are necessary for a genuinely authenticated foreign tenant. Reuse the existing real-KC harness/admin session, not its all-client provisioning checker.

Actual NextAuth code login must create sessions; Gateway verifies genuine issuer/audience/JWKS and IAM resolves actual returned human subjects. No signed-fixture cookies/JWTs, client-as-human, password grant fallback or new machine clients.

This augments the already prepared ONE Mongo data clone, five catalog actions, three custom IAM roles/site memberships and native isolated security/audit storage. Existing realms/users/roles/media/certs and global config stay untouched. Process-only auth config is enumerated exactly in the packet.

R09 freeze, SourceScope/OpenHTTPauth checks and serialized resource/browser admission remain execution requirements. No auth/config/fixture/runtime writes occurred. 