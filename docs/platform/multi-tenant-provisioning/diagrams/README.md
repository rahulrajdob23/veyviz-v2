# Architecture and process-flow diagrams

Eleven Excalidraw diagrams for the multi-tenant provisioning + AI enablement program. They are
the visual companion to the execution packs one directory up, and every claim on a canvas
traces back to those packs and to source verified on 2026-08-04.

## How to open them

- **`.excalidraw`** - the editable source. Open at [excalidraw.com](https://excalidraw.com)
  via *File -> Open*, in the VS Code **Excalidraw Editor** extension, or through the
  `excalidraw` MCP server registered in the repo's `.mcp.json`.
- **`.svg`** - a static preview of the same scene, generated from it. Opens in any browser
  or renders inline in most Markdown viewers. Never edit the SVG; it is derived.

## The set

| # | Diagram | What it answers |
| --- | --- | --- |
| 01 | `01-tenant-provisioning-architecture` | Who owns what once a control plane exists |
| 02 | `02-tenant-provisioning-saga-flow` | The 8 provisioning steps, their time budget and failure branches |
| 03 | `03-tenant-lifecycle-states` | Every tenant state and transition, create through purge |
| 04 | `04-runtime-tenant-catalog` | Why a tenant needs a deploy today, and what replaces it |
| 05 | `05-operator-portal-and-jit-access` | The operator console and how staff enter a customer tenant safely |
| 06 | `06-ai-enablement-architecture` | How an AI integration is assembled from existing identity primitives |
| 07 | `07-ai-enablement-flow` | The Enable-AI sequence and the staged readiness ladder |
| 08 | `08-redis-publisher-pipeline` | The publisher path today, its defects, and the hardened target |
| 09 | `09-combined-platform-architecture` | **Everything on one canvas** |
| 10 | `10-combined-end-to-end-journey` | **Signup to a customer seeing an AI alert, on a clock** |
| 11 | `11-connector-and-camera-onboarding` | Video from the customer's building with no engineer present: identity chain, NVR/DVR/IP intake, floor maps, first-run checklist |

Diagrams 09 and 10 are the combined views; the rest are the separable pieces.
Diagrams 06/07/09/10 carry the owner-corrected per-camera AI model (2026-08-04):
billing-first — the grid is billing truth, the AI camera registry serves only assigned
cameras, unassigned cameras publish no AI stream, ingest refuses+flags out-of-assignment
results — with hard stream-pull walls deferred behind a privacy trigger.

## Reading the colours

The palette is a build map, not decoration. It is consistent across all ten:

| Colour | Meaning |
| --- | --- |
| violet | **New build** - the platform control plane |
| red | **Does not exist today**, or a confirmed defect |
| green | **Verified working today** - do not rewrite it |
| blue | Existing service, extended |
| cyan | Reads the tenant catalog |
| grey | Datastore, or a slow path |
| orange | Outside our trust boundary (customer, AI vendor, device) |
| yellow | Human action |

Every diagram carries at least one red note stating what is *not* true today and one green
note stating what already is, so the picture cannot be mistaken for a description of the
running system. Nothing here is built.

## Regenerating

The scenes are generated, not hand-drawn, so they can be corrected and re-rendered rather
than redrawn.

```bash
node tools/diagrams/render.mjs                  # build + validate every diagram
node tools/diagrams/render.mjs --only 07        # one diagram
node tools/diagrams/svg.mjs --dir docs/platform/multi-tenant-provisioning/diagrams
```

Sources live in `tools/diagrams/specs/`; the scene builder and its API are documented in
the header of `tools/diagrams/excalidraw.mjs`. `render.mjs` validates every scene it writes
(unique ids, resolvable bindings, symmetric container/label references, finite geometry) -
Excalidraw silently repairs a malformed file rather than refusing it, so a scene that opens
is not by itself proof that it is sound.
