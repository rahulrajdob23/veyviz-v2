# Veyviz — detailed execution packs from the two original handoffs

**Basis:** `Veyviz_Edge_AI_Integration_Engineering_Handoff_v1.0.docx` and `enterprise-data-corrections-handoff-20260904.md` only. The broader v8 ZIP is deliberately not used as a requirements source.

**Contents:**21 detailed execution packs,21 self-contained worker prompts, an owner-controlled coordinator, an independent verification prompt, exact source excerpts,28 open decisions, dependencies/parallel limits, original acceptance/release checks and a source preservation/coverage validator.

**Authority:** the unchanged original sources remain authoritative. Their numbering, priorities, organization, current-state qualifications, tables, examples, code/pseudocode, non-goals, migration conditions and sign-offs are retained. Authored implementation jobs and test fixtures are clearly distinguished. The underlying external vendor contract referenced by the handoff is not claimed to have been supplied in full.

**Order:** listing follows the two source documents; it is not an imposed execution sequence. The owner selects packs/order. Source risk priorities are not replaced with a new roadmap.

**Readiness:** these are prepared execution instructions, not proof of code changes. Unspecified contracts/policy and internal source tensions remain open decisions. No application, repository, deployment, cloud setting or vendor activation was changed in generating the package.

## One place to read and copy

Open `READ_EXECUTION_PACKS.html`. It embeds all21 packs, their complete copy-paste prompts, source clauses, decisions and both source texts; no internet or other reading window is needed. Use its pack selector/search and Copy prompt control.

For a coding agent, provide the extracted folder and start with `00_COORDINATOR_PROMPT.md`, after selecting the work. `controls/OWNER_SELECTION.json` intentionally starts empty and authorizes no deployment or other mutation. Every worker file under `prompts/` includes its complete pack and source annex.

## Exact file locations

- `01_ALL_EXECUTION_PACKS.md`: all detailed packs together.
- `02_ALL_COPY_PASTE_PROMPTS.md`: coordinator and every prompt together.
- `packs/E01_…md` through `packs/E12_…md`: the12 original integration requirements.
- `packs/D01_…md` through `packs/D09_…md`: the9 original data-correction requirements.
- `sources/`: both byte-identical originals, ordered Word paragraphs/table rows, complete Markdown lines and raw Word text nodes including the footer.
- `coverage/`: complete source-to-pack/evidence mapping and exact original acceptance/release text.
- `controls/`: decisions, dependencies/parallel limits, shared controls and owner selection.
- `fixtures/`: source-derived example data and explicitly author-derived synthetic test cases—not live customer data.
- `source_contracts/`: unchanged proposed source types and pseudocode, including unresolved ambiguities.
- `verification/`: reproducible package-only preservation/coverage/fixture validation.

The verification script tests this deliverable, not Veyviz. Run `python verification/verify_package.py` from the extracted folder to recheck source hashes, text extraction, mapping, pack/prompt coverage and fixture arithmetic.
