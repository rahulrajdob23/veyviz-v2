# R01/R03 joined contract preflight

1. Shared preview data/HTML and generation: supported through one idempotency key. Template page166–207 accepts one paired response and links the key307–312; Reports page196/290 forwards it. Domain160/178 derives one tenant/key run ID.
2. Frozen replay: ReportsService1734 reads the saved snapshot before owner reads; generation1482 reuses its context/artifact. Existing reports-connected-ui.cjs proves lost response retry after an actual Alerts episode observe.
3. Explicit refresh: successful preview clears pending key206; next refresh generates a new key168–171. Existing proof only changes scope, so SAME-scope refresh after source change is not yet joined proof.
4. Artifact identity: generation-delivery-connected-browser.cjs proves stored/download/history hash; recipient-site-authority-real-owner.cjs proves actual original PDF SMTP hash. Neither yet joins those hashes to the preview key/run/facts.
5. Explicit timezone: public PreviewSchema73 and RunReportSchema133 are strict and omit timezone; Gateway proxy forwards locale but no timezone. Domain155 defaults process timezone, so current UI/Gateway cannot select the matrix timezone. This is a contract gap, not runtime acceptance.
6. Minimum before candidate: actual existing ReportsController schema must reject explicit timezone400 before RPC; contrast native owner paired-preview/run same key with a supported timezone. No runtime is authorized or started yet.
7. Joined next fixture: one new UUID database, native Topology/Alerts/Reports, one legitimate episode observe after generation, same-key old preview/history/cold unchanged, explicit refresh new visible facts/run. No completed rows or canned owner success.
8. Controlled seams: human identity/grants input, loopback File SDK object store/signing leaf, capped native SMTP protocol receiver. Other unavailable owners stay unavailable; no physical send, cloud access, full forecast coverage, or visual rerun claim.
9. Guard custody is in R01-R03-contract-preflight.json. Originals, product sources, compiled outputs and prior receipts were untouched; no server/browser/build launch.
