# FIX-E09 — Write reports only from one checked and frozen set of Veyviz facts

## Binding wrapper: current owner order
Release R1D. Source pack E09 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1D -> FIX-E09
     -> original 9 implementation jobs / 8 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: reports. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Write reports only from one checked and frozen set of Veyviz facts


## 1. What this work means

Report-writing AI receives a limited package that Veyviz has already calculated and frozen for one report. It never asks Veyviz for arbitrary data and never reads cameras directly.

**Intended scope of this pack:** Replace the optional writer’s input with the source-required frozen fact package and returned fact seal. Do not give the report writer interactive query access or raw video. Do not import the ZIP’s separate claim-validator scope as an already-required implemented algorithm.

## 2. Concrete product example

At 18:00 Veyviz builds Daily Warehouse Report 441. It freezes: 8 expected cameras, 7 reporting, Camera 8 missing, 4 fall alerts, 3 picture reviews confirmed, 1 unavailable. It sends only this package to writing AI. Writing AI returns two sentences. Veyviz checks they belong to Report 441 package before showing them.

## 3. What the customer sees

Reports tab. Report top section shows summary and "Data incomplete: 1 of 8 cameras did not report." If fact check fails, show "Summary unavailable. Source data changed or could not be verified."

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

| Item | Meaning |
| --- | --- |
| report number | One report run |
| report window and filters | Time and selected site/cameras |
| fact package | Exact approved counts, alert IDs, coverage, quality, and limitations |
| fact seal | Fingerprints the exact package sent to writer |
| writer output | Returned short summary |
| writer and version | Who generated text |
| writer returned seal | Must equal fact package seal |
| validation outcome | Passed, failed, incomplete, or hidden |


Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
[EDGE-P0158]
R9 Report fact snapshot and report-writing AI

[EDGE-P0159]
What this means

[EDGE-P0160]
Report-writing AI receives a limited package that Veyviz has already calculated and frozen for one report. It never asks Veyviz for arbitrary data and never reads cameras directly.

[EDGE-P0161]
Example

[EDGE-P0162]
At 18:00 Veyviz builds Daily Warehouse Report 441. It freezes: 8 expected cameras, 7 reporting, Camera 8 missing, 4 fall alerts, 3 picture reviews confirmed, 1 unavailable. It sends only this package to writing AI. Writing AI returns two sentences. Veyviz checks they belong to Report 441 package before showing them.

[EDGE-P0163]
What customer sees

[EDGE-P0164]
Reports tab. Report top section shows summary and "Data incomplete: 1 of 8 cameras did not report." If fact check fails, show "Summary unavailable. Source data changed or could not be verified."

[EDGE-P0165]
What Veyviz keeps

[EDGE-T13-R01]
Item | Meaning

[EDGE-T13-R02]
report number | One report run

[EDGE-T13-R03]
report window and filters | Time and selected site/cameras

[EDGE-T13-R04]
fact package | Exact approved counts, alert IDs, coverage, quality, and limitations

[EDGE-T13-R05]
fact seal | Fingerprints the exact package sent to writer

[EDGE-T13-R06]
writer output | Returned short summary

[EDGE-T13-R07]
writer and version | Who generated text

[EDGE-T13-R08]
writer returned seal | Must equal fact package seal

[EDGE-T13-R09]
validation outcome | Passed, failed, incomplete, or hidden

[EDGE-P0167]
Engineering requirement

[EDGE-P0168]
Replace current report-writer input with a report fact snapshot built from authoritative Veyviz alerts, analytics, health, and evidence records. Send this snapshot outward; writing provider cannot query Veyviz stores. Require returned fact seal. If missing data, source mismatch, or no facts, suppress writer text and show quality state. AI hourly narrative input may be accepted only as advisory until it carries matching fact seal and Veyviz independently validates facts.

[EDGE-P0169]
Current proof

[EDGE-P0170]
Current Reports code can call optional writing provider with calculated values. It is default-off. It checks nonempty output and language, not fact seal. Reports currently reads own copies with no writers, so current numbers can be false zero.
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** E09. **Original requirement:** R9. Numbering follows the source organization, not execution order.

**Source priority:** P0 — report fact snapshot and source check, explicitly listed in the opening table.

**Responsible team:** Analytics supplies owned facts/coverage; Reports owns report snapshot/writer/display; Alerts, evidence and review owners provide authorized inputs.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Trace the optional writer switch, provider request/response, nonempty/language checks, report-local source models and rendered summary insertion. Confirm which owner services can actually supply counts, reviews, health and evidence before enabling writing.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### E09-T01. Define owner-approved report facts

- [ ] Select customer, site/cameras, time window and report filters. Obtain accepted alerts, measurements, saved review outcomes, evidence/health and coverage through authorized owner contracts, aligned with D05.

### E09-T02. Freeze the exact input

- [ ] Save report number, window/filters, approved safe facts, alert/source IDs, quality and limitations. Compute and retain the selected canonical fact fingerprint before sending. Agreement on canonicalization/version is required.

### E09-T03. Push only the narrow package

- [ ] Send report identity, fact seal and safe facts to the approved writing provider. It receives no camera feed, credentials, arbitrary data/search access or immediate notification responsibility.

### E09-T04. Require and verify the returned seal

- [ ] A response must carry the same saved fact seal. Missing or mismatched seal is a saved validation failure; hide writer text and show source-check wording. Never compare with freshly mutated facts instead of the saved input.

### E09-T05. Handle unavailable inputs before writing

- [ ] Implement the source requirement to suppress writer text when there are missing data, no facts or unsafe quality. The source’s partial-coverage example and this suppression wording need Product resolution before enabling partial-data narrative; do not silently choose the more permissive reading.

### E09-T06. Save the writer outcome

- [ ] Retain writer/model version, returned text and seal, validation result and display/hidden status. Nonempty or correct-language text alone is not the required source check.

### E09-T07. Keep advisory input non-authoritative

- [ ] If a future AI hourly narrative/fact input is proposed, require its separately approved contract, matching fact seal and independent Veyviz fact validation before authority. Base reports on saved review outcome counts, not raw reviewer text.

### E09-T08. Present coverage and source state

- [ ] Display Data incomplete: 1 of 8 cameras did not report where applicable. On failed source verification show Summary unavailable. Source data changed or could not be verified. Retain non-narrative report quality even when writing is hidden.

### E09-T09. Document factual-check limit honestly

- [ ] The handoff requires source matching and checked facts but does not specify a full algorithm for validating arbitrary prose. Keep a separately recorded decision for how “validated summary” treats a same-seal unsupported sentence; an echoed hash alone is not labelled proof of claim correctness.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| E09-V01 | Frozen source example | At 18:00 freeze Report 441: eight expected, seven reporting, Camera 8 missing, four fall alerts, three confirmed reviews and one unavailable. Assert exact persisted facts; apply the approved partial-data writing decision. |
| E09-V02 | Matching response | With eligible complete facts and the correct returned seal, save writer identity/version, text, seal and passed source check before display. |
| E09-V03 | Wrong/missing seal | Hide writer text, save failure and show the stated source-mismatch message. |
| E09-V04 | No facts/unsafe quality | Do not call/display authoritative writer text; report indicates unavailable/quality state and never false zero/100%. |
| E09-V05 | Input remains frozen | Change live measurements after submission. The stored package and its fingerprint remain unchanged and response validation refers to that package. |
| E09-V06 | Access boundary | Writer cannot pull other customer history or camera video; report fact request/read is customer-authorized. |
| E09-V07 | Review facts only | Three confirmed/one unavailable saved reviews are included as controlled facts, not raw review response text. |
| E09-V08 | Advisory refusal | Unvalidated hourly narrative is not accepted as customer report truth. |


## 9. Decisions that must not be guessed

### DEC-17 — Unavailable numerical value in the provided type

**Source gap/tension:** MeasurementV2 declares value:number but later requires unknown/unavailable results; its quality states also differ from EDGE provisional/offline vocabulary.

**Decision required:** Approve the additive representation and mapping while preserving distinctions. Do not silently use0, omit value, add null or coerce every state to good. Preserve the original source type as supplied.

**Source:** DATA target contract/P0-1; EDGE R7,R10

**Status:** Not decided by this package.

### DEC-20 — Partial-data report example versus narrative-suppression rule

**Source gap/tension:** EDGE R9 freezes a 7-of-8-camera example and describes a writer result, but its engineering requirement says missing data suppresses writer text; §8 uses quality.isUnsafeToDescribe.

**Decision required:** Product must decide whether any incomplete report may contain narrative and what quality policy permits it. Until resolved do not enable partial-data narrative or silently choose the permissive reading. Preserve report facts/coverage.

**Source:** EDGE R9 and §8 report-writing pseudocode

**Status:** Not decided by this package.

### DEC-21 — Report fact seal format and frozen-input contract

**Source gap/tension:** The handoff requires an echoed exact seal but does not specify canonicalization, provider response schema, scope of the sealed content or late responses.

**Decision required:** Approve canonical safe fact package, seal/version, output schema and immutable run association. Missing/mismatched seal hides writer text.

**Source:** EDGE R9,§6,§8

**Status:** Not decided by this package.

### DEC-22 — What validates a same-seal unsupported report sentence

**Source gap/tension:** The sources require checked facts and call saveValidatedWriterSummary but do not supply an arbitrary-prose claim-check algorithm. A correct echoed seal associates inputs; it alone does not establish truth of every sentence.

**Decision required:** Record the missing validation scope and obtain an approved method or constrained output. Do not claim the later v8 ZIP’s separate number/causal validation plan is already part of these two handoffs.

**Source:** EDGE R9,§6,§8; source gap

**Status:** Not decided by this package.

### DEC-23 — Model/provider selection and numeric-answer evaluation limits

**Source gap/tension:** The sources permit a lightweight model, a larger model trade-off and deterministic templates; no required model/provider or p95 cost/latency target is supplied.

**Decision required:** Select approved writer/retrieval provider, tool limits and latency/cost targets. Keep report writer non-interactive even if another product assistant has a fact tool. Exact numeric matching and authorization gates are already mandatory.

**Source:** DATA P2-9; EDGE report writer boundary

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- D05: owner-read report sources and no-data behavior
- E07/D01–D04: correct metrics/coverage/window
- E01/E03/E05: original findings, saved review outcomes, evidence
- E11: report retention and scope
- E10: report quality UI

**Parallel work:** D05 supplies one source-reading interface; E09 consumes it. UI/provider adapter work can run against approved facts, but the two packs must not create competing snapshot ownership or report-source models.

## 11. Deliverables and handback

- [ ] Versioned frozen report fact package
- [ ] Canonical fact-seal and echo response contract
- [ ] Writer boundary/source-check implementation
- [ ] Passed/failed/hidden audit and report UI
- [ ] Partial-data/claim-validation owner decisions

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Keep the optional writer disabled until fact sourcing and source checks pass. Rollback may hide writer text while preserving frozen facts and validation evidence; do not restore false report defaults or arbitrary writer access.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T01-R04]
P0 | Report fact snapshot and source check | Writing AI must receive checked Veyviz facts, not query cameras or write unsupported claims.

[EDGE-P0023]
1 Product story and direct answers

[EDGE-P0024]
The contract describes three moments in one customer journey.

[EDGE-T02-R04]
Report | What happened across a time period and how complete is the data? | Hourly daily weekly or manual request | Reports tab and report email

[EDGE-P0026]
Picture-review AI looks at one image from one alert. Report-writing AI looks at a saved Veyviz fact package for many alerts, cameras, and health records. The report writer never sends immediate alerts. The picture reviewer never becomes the long-term report source.

[EDGE-P0027]
Camera 4 detects possible fall at 10:02

[EDGE-P0028]
        |

[EDGE-P0029]
        v

[EDGE-P0030]
Veyviz saves Event 781 and creates alert now

[EDGE-P0031]
        |

[EDGE-P0032]
        +--> sends WhatsApp or email now

[EDGE-P0033]
        |

[EDGE-P0034]
        +--> picture-review AI returns result for Event 781

[EDGE-P0035]
        |       Veyviz adds it inside same alert

[EDGE-P0036]
        |

[EDGE-P0037]
        v

[EDGE-P0038]
At 18:00 Veyviz collects accepted Event 781 plus all other saved facts

[EDGE-P0039]
        |

[EDGE-P0040]
        v

[EDGE-P0041]
Veyviz sends a limited fact package to report-writing AI

[EDGE-P0042]
        |

[EDGE-P0043]
        v

[EDGE-P0044]
Veyviz checks returned summary against the same fact package

[EDGE-P0045]
        |

[EDGE-P0046]
        v

[EDGE-P0047]
Customer opens Daily Report

[EDGE-P0048]
Direct answers

[EDGE-T03-R03]
Does Veyviz already send trusted report facts to writing AI? | Partly. Current report code can send calculated values to an optional writing provider. It does not yet create the contract-required fixed fact package and source check. Current report sources also have a known empty-data problem.

[EDGE-T03-R06]
Can writing AI create alert or message customer? | No. It may write a report summary from saved facts only.

[EDGE-T04-R05]
Reports and writing AI | Optional writing provider exists and report text is inserted into generated report. | Default off. No source-fact seal or check. Report source collections have no writers, so values can be false zero.

[EDGE-T19-R09]
Hourly fact package | Add only after contract | Sends verified hourly facts; no customer narrative authority. | Validates and stores facts before report use.

[EDGE-P0219]
6 Report-writing flow

[EDGE-P0220]
Veyviz must push a narrow fact package to report-writing AI. Report-writing AI must not pull arbitrary data, connect to Veyviz internal stores, or see raw camera video.

[EDGE-P0221]
Trigger: scheduled report or manager presses Generate Report

[EDGE-P0222]
    1. Veyviz selects report window and customer scope.

[EDGE-P0223]
    2. Veyviz reads accepted alert, measurement, review, health, and coverage facts.

[EDGE-P0224]
    3. Veyviz freezes a report fact package and computes its fact seal.

[EDGE-P0225]
    4. Veyviz sends only that package to the writing provider.

[EDGE-P0226]
    5. Provider returns short summary plus echoed fact seal.

[EDGE-P0227]
    6. Veyviz compares returned seal with saved fact seal.

[EDGE-P0228]
    7. Match: save and display summary. No match: hide summary and show data issue.

[EDGE-T20-R01]
Question | Required answer

[EDGE-T20-R02]
Does writing AI receive data from Veyviz? | Yes. Veyviz pushes one fixed report fact package to it at report time.

[EDGE-T20-R03]
Does writing AI ask Veyviz for database access? | No. It receives no direct data access and no ability to search customer history.

[EDGE-T20-R04]
Does it use immediate notification data? | No. Immediate messages are sent from saved alert. Report writer uses later saved history.

[EDGE-T20-R05]
Can picture-review result appear in report? | Yes as saved fact, for example "3 confirmed and 1 unavailable." It is never raw review text.

[EDGE-T20-R06]
Can AI box send report text directly? | No customer authority. AI box may later send verified hourly facts under a separate contract; Veyviz validates them before report use.

[EDGE-T21-R08]
Reports | Add source check and coverage summary. Hide writer text when source fact check fails. | Daily summary unavailable because source data changed.

[EDGE-P0276]
Report-writing flow

[EDGE-P0277]
buildAndWriteReport(customer, scope, period):

[EDGE-P0278]
    facts = collectAcceptedVeyvizFacts(customer, scope, period)

[EDGE-P0279]
    quality = calculateCoverageAndCompleteness(facts)

[EDGE-P0280]
    snapshot = saveFrozenReportFactPackage(facts, quality)

[EDGE-P0282]
    if snapshot.hasNoFacts or quality.isUnsafeToDescribe:

[EDGE-P0283]
        return showReportWithoutWriterText(snapshot)

[EDGE-P0285]
    response = askWritingProvider({

[EDGE-P0286]
        reportNumber: snapshot.reportNumber,

[EDGE-P0287]
        factSeal: snapshot.factSeal,

[EDGE-P0288]
        facts: snapshot.safeFactsOnly

[EDGE-P0289]
    })

[EDGE-P0291]
    if response.factSeal != snapshot.factSeal:

[EDGE-P0292]
        saveWriterFailure(snapshot, "source facts do not match")

[EDGE-P0293]
        return showReportWithoutWriterText(snapshot)

[EDGE-P0295]
    saveValidatedWriterSummary(snapshot, response.text)

[EDGE-P0296]
    return showReport(snapshot)

[EDGE-T24-R02]
Action summary | Build source event, review, health, evidence, read models, migration | R1 to R12

[EDGE-T24-R16]
5 Product permanent record | Veyviz long-term truth | R1 to R11

[EDGE-T24-R27]
6.3 Required endpoints | Add review, health, setup receipt, measurement/fact lanes | R3 R6 R7 R9

[EDGE-T24-R31]
7.5 Quality | Coverage completeness lineage limitation not false zero | R7 R9 R10

[EDGE-T24-R33]
8 Screens | Estate camera alert incident analytics reports operations | R3 R4 R6 R7 R9 R10

[EDGE-T24-R44]
Appendix A fields | Map into source event review evidence and fact package | R1 R2 R3 R9

[EDGE-T25-R05]
Analytics engineering | R7 R9. Measurements, coverage, health facts, report fact package.

[EDGE-T25-R06]
Reports engineering | R9 R10. Fact-sealed report writer flow and customer quality display.

[EDGE-T25-R07]
Web/mobile engineering | R3 R4 R6 R7 R9 R10. Screens and safe states.

[EDGE-T26-R10]
Report fact mismatch | Writer summary hidden; report says source mismatch.
~~~~

</details>
