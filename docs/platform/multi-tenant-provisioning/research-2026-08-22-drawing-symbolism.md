<!--
RESEARCH OUTPUT, 2026-08-22. Not a decision record and not built.

Produced by codex sol at xhigh reasoning, briefed to research how drawn regions are used in
video analytics worldwide and then INVENT a symbol system so that a shape drawn on a camera
view carries its own meaning rather than having meaning bolted on afterwards. Adjacent symbol
systems studied for precedent: floor-plan notation, electrical and P&ID schematics, map
cartography and OSM tagging, traffic and warehouse floor markings, GIS feature typing, and CV
annotation formats.

Sits alongside research-2026-08-22-layer-model.md. Read pack-14 first -- that is the adopted
plan. Everything here is a proposal.
-->

# Research: a symbol grammar for drawings

## Recommendation

Introduce an **Open Drawing Symbol Language**.

Core decision:

> A Veyviz drawing should be meaningful to operator and AI, but geometry record should remain pure.

Treat one visible drawing as four linked facts:

```text
Geometry: where
    ↓
Symbol: what AI must answer
    ↓
Rule: when answer matters
    ↓
Alert type: what incident is called and who gets notified
```

Example:

```text
Polygon
+ “Restricted presence”
+ result required: activity confidence
+ rule: confidence ≥ 80%, after 22:00
+ alert type: customer’s free-text “Night Yard Intrusion”
```

Operator experiences one drawing operation. System preserves separate, reusable, versioned records.

This fits current Veyviz design. Geometry deliberately contains no intent, measurement, threshold, schedule, or alert in [measurement-v2.ts](E:/vw/p14d/libs/shared/src/domain/measurement-v2.ts:527). Symbolism should expand current measurement binding into a visible, open-ended **symbol instance**, not put business rules into point arrays.

No files changed.

---

## Plain-language terms

- **Primitive:** basic mark: point, line, polygon, path.
- **Symbol profile:** reusable meaning attached to a primitive, such as “Restricted presence” or “Queue wait.”
- **Result contract:** exact form of answer AI must return: count, confidence, class, duration, direction, measurement, or heatmap.
- **Provider:** camera, edge system, or external AI service performing analysis.
- **Calibration:** information that lets AI convert pixels into real distances, speeds, or sizes.
- **Confidence:** AI estimate from 0% to 100%. Not proof.
- **Namespaced key:** open text identifier prefixed by its owner, such as `veyviz:restricted-presence` or `customer:forklift-loading-delay`.

---

# 1. Research findings

## Research boundary

No honest survey can identify literally every private CCTV configuration worldwide. Vendors do not publish every installation; many capabilities remain customer-specific.

Claim made here:

- Broad coverage across requested sectors.
- Exhaustive coverage of major **spatial computation families** found in products, standards, and research.
- No claim that every brand or private deployment was inspected.

## 1.1 What drawings make possible

Real systems separate detection from spatial rules. Axis exposes object-in-area, line crossing, time-in-area, crossing counts, occupancy, tailgating, and PPE scenarios. NVIDIA exposes region filtering, overcrowding, direction, and line crossing; direction and crossing require object tracking. Bosch adds fields, multiple lines, routes, loitering, idle/removed objects, calibration, size, speed, and classification. [Axis scenarios](https://www.axis.com/en-us/products/axis-object-analytics/scenarios), [NVIDIA DeepStream analytics](https://docs.nvidia.com/metropolis/deepstream/9.1/text/DS_plugin_gst-nvdsanalytics.html), [Bosch VCA manual](https://cdn.commerce.boschsecurity.com/public/documents/VCA_8.10_Operation_Manual_enUS_88154623371.pdf).

| Spatial job                 | What operator draws                          | AI reports                                                | Primary result                      |
| --------------------------- | -------------------------------------------- | --------------------------------------------------------- | ----------------------------------- |
| Focus analysis              | Polygon or rectangle                         | Objects currently inside; optional classification         | State, class, count                 |
| Restricted presence         | Polygon                                      | Presence of selected object; detection score              | Confidence or state                 |
| Current occupancy           | Polygon                                      | Number of objects inside now                              | Count                               |
| Queue depth                 | Queue polygon, sometimes with direction axis | People waiting now                                        | Count                               |
| Queue waiting               | Queue polygon or corridor                    | Per-person or estimated wait                              | Duration                            |
| Dwell or loitering          | Polygon                                      | Time tracked object remains inside                        | Duration                            |
| Entry or exit               | Directed line                                | Crossing event and side-to-side transition                | Direction, class                    |
| Footfall                    | Directed line                                | Cumulative or interval crossing totals                    | Count, direction                    |
| Tailgating                  | Directed line plus time relationship         | Two or more close crossings                               | Count, duration, confidence         |
| Double-line crossing        | Ordered pair of lines                        | Which line was crossed first                              | Direction, duration                 |
| Wrong-way travel            | Corridor or expected direction               | Motion contrary to allowed direction                      | Direction, confidence               |
| Route following             | Polyline with tolerance band                 | Degree of path conformance                                | Confidence, direction               |
| Journey time                | Corridor with entry and exit                 | Time to travel through                                    | Duration                            |
| Parking-space state         | Polygon per space                            | Empty/occupied and vehicle class                          | State, class                        |
| Illegal parking             | Polygon                                      | Vehicle presence exceeding time                           | Duration, class                     |
| Heatmap                     | Area, or whole scene                         | Aggregated positions or dwell cells                       | Distribution                        |
| Density                     | Area divided into cells                      | People per area or cell                                   | Count, scalar, distribution         |
| Speed                       | Calibrated road region or corridor           | Estimated real-world velocity                             | Measurement                         |
| Size or distance            | Calibrated plane/reference                   | Height, length, separation                                | Measurement                         |
| Thermal or gauge monitoring | Point, box, or asset region                  | Temperature or gauge reading                              | Measurement                         |
| Abandoned object            | Area plus tracked object relationship        | Object left while owner departs                           | Class, duration, confidence         |
| Removed object              | Asset area or reference state                | Expected object disappeared                               | State, confidence                   |
| Interaction or behavior     | Area plus object relationship                | Fight, fall, handwashing, loading, shoulder surfing       | Usually confidence; sometimes class |
| Suppression                 | Mask polygon or painted mask                 | Nothing; detections are discarded or hidden               | No result                           |
| Whole-scene analysis        | Nothing                                      | Fire, smoke, fall, tamper, sound, external provider alert | Confidence, class, state            |

Google’s occupancy model similarly separates active-zone counts, directional line counts, and dwell detection. Microsoft’s area-of-interest model covers queues, parking, restricted zones, search, and cross-camera correlation. [Google occupancy analytics](https://docs.cloud.google.com/vision-ai/docs/occupancy-analytics-model), [Microsoft areas of interest](https://learn.microsoft.com/en-us/azure/azure-video-indexer/live-area-interest).

### Masks are not one thing

Three different semantics occur:

- **Motion mask:** activity inside does not start object detection.
- **Object filter mask:** detections of specified classes inside are discarded.
- **Privacy mask:** image pixels are hidden from people or evidence, but analytics may continue.

They must never be silently interchangeable. Frigate documents these distinctions explicitly. [Frigate masks](https://docs.frigate.video/configuration/masks/).

## 1.2 Worldwide sector coverage

| Sector             | Observed drawing uses and AI answers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retail             | Door line → footfall count and direction. Store polygon → occupancy count. Queue polygon → queue depth and wait duration. Display zone → dwell and heatmap. Till zone → staff/customer class and activity confidence. Mask → ignore screen, window, or staff-only false-positive area. [AWS retail guidance](https://docs.aws.amazon.com/solutions/capturing-retail-video-analytics-on-aws/)                                                                                                                                                                     |
| Logistics          | Yard gate → vehicle count, direction, plate reference. Dock polygon → free/occupied state and turnaround duration. Forklift lane → class, speed, wrong-way direction. Aisle polygon → obstruction class and duration. Loading zone → activity confidence and service time. [Axis logistics examples](https://newsroom.axis.com/en-gb/article/improve-warehouse-efficiency), [Honeywell warehouse analytics](https://prod-edam.honeywell.com/content/dam/honeywell-edam/hbt/en-us/documents/sales-materials/sell-sheets/VideoAnalytics_Warehouses_UK%2520pdf.pdf) |
| Manufacturing      | Machine danger polygon → worker-presence confidence. Inspection zone → PPE class and compliance state. Conveyor line → throughput count and product class. Workstation polygon → activity and idle duration. Asset box → removed-part state. Spill, smoke, or unsafe action → activity confidence.                                                                                                                                                                                                                                                               |
| Transport          | Road lane → vehicle class, count, direction, speed. Ordered junction gates → turning count. Bus-lane zone → unauthorized vehicle class. Platform zone → crowd count and density. Door gate → boarding/alighting totals. Conflict area → near-miss confidence and minimum separation. [Greenroads use cases](https://www.greenroads.ai/use-cases/)                                                                                                                                                                                                                |
| Car parks          | Space polygon → free/occupied state. Entrance line → count, direction, plate reference. Reserved-space polygon → vehicle class or policy outcome. Fire-lane polygon → illegal-parking duration. Aisle corridor → speed and wrong-way movement. [ACTi illegal parking](https://www.acti.com/applications/illegal-parking-detection)                                                                                                                                                                                                                               |
| Construction       | Exclusion polygon → person or vehicle presence. PPE inspection zone → equipment classes. Crane or excavation zone → proximity confidence. Muster polygon → headcount. Equipment zone → active/idle duration. Progress region → change class against approved baseline. [Construction analytics examples](https://conductscience.com/conductvision/enterprise/construction)                                                                                                                                                                                       |
| Agriculture        | Field boundary → animal/person intrusion class and confidence. Pen polygon → livestock count and density. Feeder/drinker zone → animal class, visits, and duration. Milking gate → directional count or identity reference. Crop-row path → alignment or deviation. Research demonstrates feeder-region occupancy, visits, behavior class, and duration. [Farm intrusion research](https://www.mdpi.com/1999-5903/17/2/70), [livestock region and behavior research](https://pmc.ncbi.nlm.nih.gov/articles/PMC13162668/)                                         |
| Utilities          | Fence line/buffer zone → intrusion class. PPE zone → compliance class. Vehicle lane → speed. Thermal spot or box → temperature. Gauge box → numeric reading. Asset box → equipment state. Smoke, leak, or flame → confidence. [Axis substation use cases](https://www.axis.com/solutions/substations)                                                                                                                                                                                                                                                            |
| Healthcare         | Bed zone → bed-exit state. Ward polygon → occupancy. Exit gate → elopement direction. Medication-room zone → restricted presence. Sink/dispenser/patient-zone sequence → hand-hygiene compliance. Corridor or room → fall confidence. Privacy mask → redact sensitive areas. [Masimo hand-hygiene monitoring](https://www.masimo.com/media/masimo-announces-the-limited-market-release-of-visual-clinical-activity-monitoring-vcam), [healthcare analytics examples](https://irisity.com/markets/health-elder-care/)                                             |
| Education          | Campus perimeter → intrusion. Entrance gate → count. Corridor/stair zone → crowd count, dwell, or fall confidence. Playground zone → occupancy. After-hours zone → presence. Vaping, aggression, or bullying → activity confidence, not a proven act. Strong privacy constraints apply. [Axis school use cases](https://www.axis.com/solutions/education/primary-and-secondary-schools), [UK school CCTV guidance](https://www.gov.uk/guidance/data-protection-in-schools/taking-and-using-photos-and-videos-and-using-cctv-in-schools)                          |
| Hospitality        | Lobby polygon → queue depth and wait. Event area → occupancy and density. Pool area → distress confidence. Back-of-house zone → unauthorized presence. Restaurant tables → occupied state and turnover duration. Valet corridor → vehicle journey time. [Hospitality analytics examples](https://www.videonetics.com/index.php/hospitality)                                                                                                                                                                                                                      |
| Banking            | ATM vestibule → occupancy and loiter duration. ATM asset box → tampering confidence. Customer/second-person relation → shoulder-surfing confidence. Masked-head class → access-policy result. Vault line → restricted crossing. [Axis ATM analytics](https://www.axis.com/solutions/banking-and-finance/atms)                                                                                                                                                                                                                                                    |
| Residential        | Driveway polygon → vehicle class and dwell. Property line → person crossing. Porch zone → loiter duration. Package spot → present/removed state. Public sidewalk/tree/TV area → filter mask. Pool zone → child, pet, or distress confidence. [ADT ground-zone rules](https://help.adt.com/article/ADT-Control-Video-Analytics-FAQs)                                                                                                                                                                                                                              |
| Smart city         | Plaza polygon → crowd count, density, dwell, heatmap. Road lines → multimodal traffic counts. Bike/bus lane → misuse class. Crossing zone → pedestrian compliance. Public-space region → abandoned object or illegal dumping confidence. Entry gate → LPR reference. [Axis smart-city example](https://www.axis.com/customer-story/smart-city-urban-planning)                                                                                                                                                                                                    |
| Perimeter security | Outer buffer polygon → early warning. Fence line → crossing. Ordered double line → confirmed approach direction. Route → fence-following behavior. Inner zone → intrusion confidence. Masks → vegetation, water, sky, or road suppression. IEC’s current analytics standard lists intrusion, loitering, tailgating, abandoned objects, person-down, fire, flood, and vehicle-attack scenarios. [IEC 62676-6](https://webstore.iec.ch/en/publication/59704)                                                                                                       |

## 1.3 Geometric and semantic primitives in real products

| Primitive               | What it uniquely contributes              | Required uses                                              | What cannot be computed without it             |
| ----------------------- | ----------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------- |
| Point or spot           | Localized position                        | Thermal point, gauge, door/asset marker, calibration point | “At this exact asset”                          |
| Directed line           | Before/after side relationship            | Crossing, entry/exit, footfall, LPR gate                   | Crossing direction                             |
| Double line             | Ordered transition with separation        | Robust intrusion, direction confirmation                   | Crossing order; jitter rejection               |
| Polygon                 | Inside/outside membership                 | Occupancy, restricted area, queue, parking, dwell          | Presence inside a bounded place                |
| Corridor                | Area plus entry face, exit face, and axis | Complete traversal, journey time, robust counting          | Full passage instead of merely touching a line |
| Path with tolerance     | Expected motion course                    | Route following, wrong-way, process movement               | Degree of route conformance                    |
| Exclusion mask          | Negative spatial scope                    | Ignore tree, TV, road, sky; privacy redaction              | Explicit “do not analyze/show here”            |
| Grid or cells           | Repeated local measurements               | Motion field, density field, heatmap                       | Spatial distribution rather than one total     |
| Calibration plane       | Image-to-ground mapping                   | Speed, distance, size, density per square metre            | Real-world units                               |
| Length/height reference | Known scale                               | Object height, clearance, vehicle size                     | Metric scale                                   |
| Door marker             | Physical-place identity tied to a gate    | Occupancy reconciliation, cross-camera door correlation    | Which crossing belongs to which real doorway   |
| Scene/no geometry       | Camera-wide scope                         | Tamper, fire, smoke, sound, provider-originated alerts     | Explicit statement that no drawing applies     |

A density grid is normally an internal calculation or output overlay, not a hand-drawn business area. A corridor and double line can be offered as convenient compound tools while compiling into simpler primitives.

MOBOTIX’s counting corridor, for example, counts only sufficiently complete traversals through an oriented band. Bosch routes carry direction and tolerance. Frigate’s speed region requires a four-point ground-aligned area and real distance values. [MOBOTIX counting corridor](https://www.visus.pt/visusnews/201503/mobotix/pdf/mobotix_MxAnalytics.pdf), [Frigate speed zones](https://docs.frigate.video/configuration/zones/).

---

# 2. Lessons from adjacent symbol systems

| Field                        | Useful lesson for Veyviz                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Architecture and floor plans | Small standard base vocabulary; line type, hatching, labels, layers, scale, and legend work together. Shape alone rarely carries full meaning. The US National CAD Standard covers symbols, line types, material indications, notation, and cross-references. [National CAD Standard](https://www.nationalcadstandard.org/ncs5/content.php)            |
| Electrical and P&ID diagrams | Symbol plus stable identifier communicates both component and function. ISA deliberately permits controlled alternatives while preserving uniform interpretation. [ISA-5.1](https://www.isa.org/standards-and-publications/isa-standards/isa-standards-committees/isa5-1), [IEC 60617](https://tc3.iec.ch/tc-activity/graphical-symbols-for-diagrams/) |
| GIS                          | Geometry is an attribute of a meaningful feature; feature is not geometry. One feature may even have no geometry or several geometries. Direct match for Veyviz. [OGC Moving Features](https://docs.ogc.org/is/22-003r3/22-003r3.pdf), [OGC JSON-FG](https://docs.ogc.org/is/21-045r1/21-045r1.html)                                                   |
| OpenStreetMap                | Points, ways, and relations stay simple. Free-format key/value tags supply open meaning. Conventions make open tags interoperable without imposing a closed catalogue. [OSM elements](https://wiki.openstreetmap.org/wiki/Elements), [OSM tags](https://wiki.openstreetmap.org/wiki/Tag)                                                               |
| Traffic markings             | Meaning comes from repeated combinations of line shape, pattern, arrow, color, placement, and regulation. Consistency matters more than decorative variety. [FHWA MUTCD Part 3](https://mutcd-dr.fhwa.dot.gov/pdfs/11th_Edition/part3.pdf)                                                                                                             |
| Warehouse markings           | Local color conventions vary; clear area boundaries matter. OSHA permits any aisle-line color if it clearly defines aisle space. Therefore Veyviz must not make color the sole meaning. [OSHA aisle marking](https://www.osha.gov/laws-regs/standardinterpretations/1972-05-15)                                                                        |
| Sports pitches               | A line belongs to the area it bounds. Only recognized markings are allowed. This suggests explicit boundary relationships, not guessed relationships based on nearby pixels. [IFAB field markings](https://www.theifab.com/laws/latest/the-field-of-play/?side-menu-category=laws-of-the-game)                                                         |
| CVAT and Label Studio        | Shapes, labels, attributes, tracks, and relations are separate. Label Studio explicitly supports labeled relations between regions. [CVAT shapes](https://docs.cvat.ai/docs/annotation/manual-annotation/shapes/), [Label Studio relations](https://labelstud.io/tags/relations.html)                                                                  |
| COCO and SAM                 | Segmentation describes pixels or object extent, not operational meaning. SAM can return a mask from a point or box but remains class-agnostic. A mask still needs a label and purpose. [COCO](https://cocodataset.org/), [Segment Anything](https://arxiv.org/abs/2304.02643)                                                                          |
| Scene graphs                 | Meaning becomes richer when objects, attributes, and typed relationships are distinct. Visual Genome separates all three. [Visual Genome](https://link.springer.com/article/10.1007/s11263-016-0981-7)                                                                                                                                                 |

### Design rules extracted

- Small visual grammar.
- Open semantic keys.
- Stable definitions and versions.
- Shape, icon, text, and pattern used together.
- Generated legend.
- Explicit relationships.
- No color-only distinctions. [W3C use-of-color guidance](https://www.w3.org/WAI/WCAG20/Understanding/use-of-color).
- Unknown symbols preserved, never silently reinterpreted.
- Existing symbol keeps old meaning until deliberately upgraded.
- Provider support visible before activation.

---

# 3. Invented symbolism

## 3.1 Seven anchor symbols

These are spatial grammar, not a closed use-case catalogue.

| Symbol        | Screen appearance                                                      | Meaning                                   | AI may compute                                                                 | Forbidden interpretation                                            |
| ------------- | ---------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **Zone**      | Polygon outline; light transparent fill; badge at top-left             | Inside/outside membership                 | Presence, confidence, count, class, duration, density, distribution            | Crossing direction without a gate; metric units without calibration |
| **Gate**      | Line with repeated directional arrowheads and short end ticks          | Transition across a boundary              | Crossing, in/out count, direction, class, crossing time, recognition reference | Occupancy or dwell “inside” a zero-area line                        |
| **Path**      | Dashed centreline with translucent tolerance band                      | Expected movement course                  | Route conformance, direction, travel duration, speed                           | Area occupancy unless an explicit width creates a zone              |
| **Spot**      | Crosshair or pin with short label leader                               | Specific asset or position                | State, class, scalar reading, interaction confidence                           | Area count or dwell                                                 |
| **Mask**      | Grey diagonal hatch with cut-out/slash badge                           | Suppress analysis or redact imagery       | No business measurement                                                        | Count, alert, or positive detection                                 |
| **Reference** | Cyan ruler, checkerboard, or dimension line; hidden outside setup mode | Scale, plane, height, or perspective      | Coordinate transform and calibration quality                                   | Incident or alert                                                   |
| **Scene**     | Small frame-corner chip; no drawn geometry                             | Whole camera or provider-originated scope | Any declared full-scene result                                                 | Claim that event occurred in a particular subregion                 |

### Compound tools

No extra primitive needed:

- **Counting corridor:** Zone + entry Gate + exit Gate + direction axis.
- **Double line:** two Gates with ordered-sequence relation.
- **Doorway:** Gate linked to physical place and one or two Zones.
- **Parking slot:** Zone with occupancy-state symbol profile.
- **Density grid:** derived subdivision of a Zone.
- **Restricted area with cut-out:** Zone minus Mask.
- **Thermal box:** Zone with measurement result.
- **Height reference:** Reference dimension line.

## 3.2 Result badges

Anchor says **where**. Badge says **what answer**.

| Badge                      | Exact promise                                          | Valid answer                          | Forbidden substitution                           |
| -------------------------- | ------------------------------------------------------ | ------------------------------------- | ------------------------------------------------ |
| `●` State                  | Yes, no, or unknown                                    | `occupied`, `clear`, `unknown`        | Unknown reported as clear                        |
| `~%` Activity confidence   | Likelihood named activity is occurring                 | `fight_activity: 82%`                 | Calling 82% a count, class, or proven incident   |
| `#` Count                  | Integer with counting mode                             | Current 7; delta 3; cumulative 1,204  | Confidence rounded into a count                  |
| `TAG` Class                | Category key plus class score                          | person, forklift, bag, helmet-missing | Generic activity confidence presented as a class |
| `CLOCK` Duration           | Elapsed time plus measurability state                  | 143 seconds, measurable               | Zero when tracking failed                        |
| `ARROW` Direction          | Side transition, compass/vector, or origin-destination | outside→inside; northbound            | Direction inferred from one frame                |
| `RULER` Measurement        | Number, unit, and uncertainty                          | 31 km/h; 63°C; 1.8 m                  | Pixel distance presented as metres               |
| `GRID` Distribution        | Values over cells, positions, or path segments         | Density heatmap                       | Claim about identifiable individuals             |
| `ID` Recognition reference | Reference to provider-owned recognition result         | plate result reference + confidence   | Unverified text treated as identity              |
| `Ø` None                   | Symbol changes processing only                         | mask or calibration                   | Alert generated from absence of a result         |

Confidence has two distinct roles:

1. **Primary answer:** “Aggressive activity confidence = 76%.” No count or class exists.
2. **Quality information:** “Vehicle class = truck; class confidence = 91%.”

Wire names must distinguish them: `result.kind=confidence` versus `quality.confidence`.

---

# 4. Open vocabulary—not a closed catalogue

## Symbol profile structure

Every customer may create, clone, import, rename, version, and share symbol profiles.

A profile contains:

- Free-text type key.
- Human name and description.
- Allowed anchor types.
- Plain-language question.
- Subject keys: person, vehicle, forklift, cow, bag, or any customer/provider-defined class.
- Required and optional result contracts.
- Allowed parameters.
- Allowed relationships.
- Icon, line pattern, fill pattern, and default label.
- Required provider capabilities.
- Definition version.

Seed examples:

- `veyviz:restricted-presence`
- `veyviz:occupancy-count`
- `veyviz:queue-wait`
- `veyviz:directional-crossing`
- `veyviz:analysis-mask`
- `veyviz:metric-speed`

Seeds are examples, not limits.

Customer example:

```text
Type key: customer:cleanroom-gowning-check
Anchor: Zone
Question: Is a person inside, and what PPE classes are visible?
Required results:
  - person presence confidence
  - PPE class
Optional result:
  - duration
```

No bespoke application. Data-defined profile.

## What remains deliberately fixed

Seven anchor encodings and basic result data kinds remain controlled wire grammar. Reason:

- Provider and UI must agree what a polygon, direction, duration, or scalar means.
- Customer-defined “new geometry” cannot teach renderers and AI engines a new spatial algorithm.
- This is comparable to fixed JSON number/string types or OSM nodes/ways—not a closed business catalogue.

Openness exists where customer value exists:

- Unlimited semantic profiles.
- Unlimited subject keys.
- Unlimited alert type keys.
- Namespaced parameters and outputs.
- Custom structured result extension with published schema.
- Generic rendering for unknown boolean, number, text, class, list, or object results.

Constraint:

> Creating a symbol profile cannot create an AI model.

If customer invents `customer:mango-harvest-readiness`, profile can exist immediately. Activation requires a provider declaring that capability. Provider integration becomes reusable platform capability, not customer-specific Veyviz screen or workflow.

No executable scripts inside profiles.

---

# 5. Composition rules

| Relationship           | Meaning                                                     | Validation                                                                                   |
| ---------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `shares_geometry_with` | Several questions use same points                           | Allowed. Each symbol keeps separate outputs and rules.                                       |
| `inside`               | Symbol lies within another spatial scope                    | Child must be spatially contained or explicitly linked across cameras.                       |
| `boundary_of`          | Gate represents entry/exit of Zone                          | Gate must cross or align with zone boundary, unless physical-place link explains separation. |
| `subtracts_from`       | Mask removes part of another symbol’s analysis scope        | Mask and target must overlap; full removal refused.                                          |
| `sequence_before`      | Gate A followed by Gate B                                   | Both require tracking; maximum time gap required.                                            |
| `along`                | Direction or Gate relates to Path/corridor                  | Direction vector must be valid and reasonably aligned.                                       |
| `requires_reference`   | Measurement depends on calibration                          | Same camera and compatible calibration revision required.                                    |
| `same_place_as`        | Symbols from different cameras represent same doorway/space | Stable physical-place ID required. Pixel overlap is irrelevant.                              |
| `compares_with`        | Activity compares two zones, subjects, or asset states      | Provider must declare relationship capability.                                               |

## Required examples

### Doorway inside a counting area

Composition:

```text
Counting Zone
  └─ Door Gate
       ├─ Count badge
       └─ Direction badge
```

Gate reports entries and exits. Zone reports current occupancy. Product may reconcile them, but must label line-derived occupancy as an estimate if camera coverage is incomplete. Axis documents that entry-minus-exit occupancy can become inaccurate or even negative when crossings are missed. [Axis Data Insights](https://help.axis.com/en-us/axis-data-insights).

### Exclusion mask over restricted area

Effective monitored region:

```text
Restricted Zone − Analysis Mask
```

Allowed. AI ignores TV or moving tree while watching remaining zone.

Refused:

- Mask covers entire restricted zone.
- Privacy mask silently treated as analysis mask.
- Mask removes evidence image but not declared in privacy status.
- Provider cannot enforce mask and Veyviz has no preprocessing stage able to enforce it.

### Direction line inside corridor

Composition:

```text
Corridor Zone
+ expected Path
+ entry Gate
+ exit Gate
```

Computes full traversal, direction, journey time, and optionally speed.

Refused when:

- Provider has no tracking.
- Entry and exit are reversed but no explicit reverse policy exists.
- Gates do not intersect corridor.
- Speed requested without calibration.
- Direction requested from frame-by-frame detections only.

### Multiple meanings on one polygon

Valid:

```text
Same forecourt polygon:
  # vehicles now
  CLOCK vehicle dwell
  ~% restricted person presence
  GRID movement heatmap
```

One geometry. Four symbol instances. Four result contracts. Independent rules.

### Conflict handling

Overlapping symbols are not automatically contradictory. Subjects and schedules may differ.

Example:

- Vehicles may park during opening hours.
- People are restricted after closing.
- Staff vehicles exempt through external access policy.

Refuse only when two active profiles demand incompatible processing of same subject and scope, such as:

- “Discard every vehicle detection” mask.
- “Count every vehicle” symbol.
- No upstream stage can provide unmasked detection to counter.

---

# 6. Operator experience

## Creation flow

Start with human question, not geometry jargon:

1. **What should camera tell you?**
   - How many?
   - Is activity occurring?
   - What type is it?
   - How long?
   - Which direction?
   - What measurement?
   - Ignore this place?
2. **Where does question apply?**
   - Area, boundary, path, spot, or whole camera.
3. **What should AI watch?**
   - Searchable open class keys.
4. **Draw it.**
5. **Check provider support.**
6. **Optionally add rule and alert type.**

Existing symbol profile selectable. “Create new profile” always available.

## At-a-glance rendering

Use redundant cues:

- Geometry form.
- Fixed result badge.
- Short text label.
- Line/fill pattern.
- Color as secondary aid only.
- Direction arrows repeated along long lines.
- Hatched masks.
- Dashed calibration references.
- Red reserved for live incident state, not symbol category.

Example labels:

```text
# PEOPLE • Entrance
CLOCK VEHICLE • Loading bay
~% FIGHT ACTIVITY • Lobby
TAG PPE • Machine line
Ø ANALYSIS • TV screen
```

## Twelve overlapping symbols

Default canvas behavior:

- One outline per shared geometry.
- Up to three visible result badges; `+9` stack indicator for remainder.
- Selected symbol gets fill; others become outlines.
- Filters: Counts, Time, Security, Classification, Measurements, Masks, Calibration.
- “Solo selected” mode.
- Hover isolates symbol and its relationships.
- Collision-managed labels with leader lines.
- Camera-side legend generated automatically.
- Masks and calibration hidden during normal live viewing.
- Effective area shown as cut-out only while editing.
- List panel sorted by readiness and physical place.
- Unsupported symbol receives striped amber edge plus explicit text, never only color.
- Zoom-dependent detail: labels collapse into badges at low zoom.

---

# 7. What AI service receives

## Symbol request

Illustrative wire form:

```json
{
  "schema": "veyviz.symbol-request/1",
  "symbolId": "sym-loading-wrong-way",
  "symbolRevision": 4,
  "typeKey": "customer:forklift-wrong-way",
  "definitionRevision": 2,
  "camera": {
    "registryId": "public-camera-id",
    "calibrationVersion": 7
  },
  "anchor": {
    "kind": "path",
    "coordinates": [
      [0.12, 0.82],
      [0.45, 0.52],
      [0.81, 0.18]
    ],
    "toleranceWidth": 0.08
  },
  "question": {
    "key": "motion-against-expected-direction",
    "subjects": ["customer:forklift"]
  },
  "results": [
    { "key": "activity", "kind": "confidence", "required": true },
    { "key": "direction", "kind": "direction", "required": true },
    { "key": "subjectClass", "kind": "class", "required": true }
  ],
  "relations": [],
  "requiredCapabilities": ["object-tracking", "direction", "custom-class:customer:forklift"],
  "extensions": {}
}
```

Threshold, schedule, severity, notification recipients, and alert type remain product-side rule policy. They are not geometry and not provider authority.

Provider tuning may still be sent separately: tracker tolerance, minimum track age, or model choice. Product incident threshold remains Veyviz-owned.

## Provider event back to Veyviz

Required facts:

- Public source event ID.
- Duplicate-protection key.
- Authenticated tenant authority.
- Public camera/registry ID.
- Symbol ID and exact symbol revision, or `null`.
- Calibration revision.
- Provider capability/model revision.
- Event occurrence time and emission time.
- Typed results.
- `measurable`, `unknown`, or explicit failure reason.
- Evidence references.
- Provider correlation reference.

Tenant identity comes from authenticated service client, preferably mTLS. Payload tenant, if present, must match authenticated authority.

## No-drawing event

```json
{
  "schema": "veyviz.provider-event/1",
  "sourceEventId": "provider-event-91822",
  "cameraRegistryId": "public-camera-id",
  "symbol": null,
  "scope": "scene",
  "alertTypeKey": "provider:camera-tamper",
  "results": [
    {
      "key": "tamperActivity",
      "kind": "confidence",
      "value": 0.93
    }
  ]
}
```

Valid path:

```text
Provider event
→ typed observation
→ free-text alert type
→ Veyviz alert
→ notification
```

No fake whole-frame polygon. No required drawing ID.

ONVIF already separates analytics modules, scene descriptions, rules, events, supported-rule discovery, and provider parameter limits. Veyviz should adopt that architectural lesson while using simpler JSON. [ONVIF Analytics Service](https://www.onvif.org/specs/2206/Analytics.html), [ONVIF Profile M](https://www.onvif.org/profiles/profile-m/).

---

# 8. Provider capability handling

Every provider publishes a capability manifest:

- Supported anchor kinds.
- Supported output kinds.
- Supported subject classes.
- Tracking available or unavailable.
- Calibration support.
- Maximum polygon/path points.
- Supported parameter ranges.
- Evidence capabilities.
- Full-scene event types.
- Native masks.
- Schema versions.

Veyviz compiles symbol into provider configuration.

## Readiness states

| State        | Meaning                                                                | Activation                                      |
| ------------ | ---------------------------------------------------------------------- | ----------------------------------------------- |
| Native       | Provider directly supports complete request                            | Allowed                                         |
| Composed     | Veyviz/provider adapter safely builds result from supported primitives | Allowed; marked composed                        |
| Partial      | Optional results unavailable                                           | Allowed only after operator accepts visible gap |
| Unsupported  | Required result unavailable                                            | Refused                                         |
| Stale        | Geometry, profile, model, or calibration changed                       | Refused until revalidated                       |
| Unmeasurable | Runtime evidence missing                                               | No incident from missing result                 |

### Honest degradation examples

- Provider gives occupancy but no stable tracks: count works; dwell returns `unmeasurable`.
- Provider detects crossings but no direction: bidirectional event may work; entry/exit symbol blocked.
- Provider returns `object` without class: presence may work; vehicle-only rule blocked.
- Calibration expired: pixel motion may work; km/h symbol blocked.
- Provider supports confidence-only fighting detection: activity-confidence symbol works; no invented class or count.
- Provider sends unknown free-text alert type without drawing: store and notify generically; do not assign a fake symbol.
- Provider cannot apply analysis mask: block affected positive symbols unless trusted upstream preprocessing enforces mask.

---

# 9. Twenty real use cases walked through

|   # | Use case                              | Symbol composition                         | AI result                                                      | Honest limitation                                                     |
| --: | ------------------------------------- | ------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------- |
|   1 | Retail entrance footfall              | Gate + `#` + Arrow; subject person         | In/out cumulative counts; crossing class                       | Requires tracking and suitable view                                   |
|   2 | Checkout queue                        | Zone + `#` + Clock                         | Queue depth; individual or estimated wait                      | Occupancy alone cannot prove individual waiting time                  |
|   3 | Promotion engagement                  | Zone + Clock + Grid                        | Visit count, dwell duration, heatmap                           | Dwell does not prove attention or purchase intent                     |
|   4 | Factory danger area                   | Zone + `~%`; subject person                | Restricted-presence confidence and state                       | Does not know authorization without identity/access data              |
|   5 | PPE inspection                        | Zone + TAG                                 | Person class plus helmet/vest classes and scores               | Occlusion may make PPE unknown, not absent                            |
|   6 | Warehouse wrong-way forklift          | Path + Arrow + TAG                         | Forklift class, direction, activity confidence                 | Requires supported forklift class and track history                   |
|   7 | Loading-dock turnaround               | Zone + Clock + TAG                         | Truck class; arrival, departure, dwell                         | Dwell does not identify cause of delay                                |
|   8 | Parking-space availability            | Zone profile “parking slot” + State + TAG  | Empty/occupied; vehicle class                                  | Shadows/occlusion can produce unknown state                           |
|   9 | Illegal fire-lane parking             | Zone + Clock + TAG                         | Vehicle presence duration                                      | Legal violation depends on policy, signage, exemptions                |
|  10 | ATM loitering                         | Zone + Clock + `~%`                        | Person dwell and loiter-activity confidence                    | Cannot infer criminal intent                                          |
|  11 | Traffic speed                         | Corridor + Ruler + Reference plane         | Vehicle class, direction, km/h, uncertainty                    | No enforcement-grade claim without certified calibration              |
|  12 | Junction turning count                | Gate A `sequence_before` Gate B + `#`      | Origin-destination count and direction                         | Missed tracks under occlusion reduce count                            |
|  13 | Construction muster                   | Zone + `#`; subject person                 | Current headcount                                              | Cannot prove identity or missing-person roster without another system |
|  14 | Livestock feeding                     | Feeder Zone + TAG + Clock + `#`            | Animal class/identity reference, visits, feeding-zone duration | Presence at feeder does not always prove consumption                  |
|  15 | Utility thermal monitoring            | Spot or Zone + Ruler                       | Temperature, trend, uncertainty                                | Needs radiometric camera and correct emissivity setup                 |
|  16 | Hospital bed exit                     | Zone + Gate + Arrow + `~%`                 | Bed-exit state, movement direction, confidence                 | Clinical urgency remains human decision                               |
|  17 | School stair crowding                 | Zone + `#` + Grid                          | Occupancy, density distribution                                | Use must pass privacy and proportionality review                      |
|  18 | Hotel pool distress                   | Pool Zone + `~%`                           | Distress/submersion activity confidence                        | Supplement to lifeguard; never safety guarantee                       |
|  19 | Perimeter double-line intrusion       | Gate A → Gate B + Arrow + TAG              | Approach direction, class, sequence time, confidence           | Crawling, occlusion, weather still affect detection                   |
|  20 | Tree or TV false-positive suppression | Analysis Mask + `Ø`                        | No measurement                                                 | Must not be mistaken for privacy redaction                            |
|  21 | LPR gate                              | Gate + Arrow + ID                          | Vehicle crossing, direction, recognition reference, score      | Plate result remains uncertain and policy is separate                 |
|  22 | Abandoned bag                         | Zone + TAG + Clock + relationship          | Bag class, unattended duration, activity confidence            | Owner association can fail in crowds                                  |
|  23 | Door inside occupancy area            | Zone + boundary Gate + `#` + Arrow         | Current occupancy plus entry/exit counts                       | Reconciliation is estimated when coverage incomplete                  |
|  24 | Camera tampering                      | Scene; no geometry                         | Tamper state/confidence and provider alert key                 | No spatial claim                                                      |
|  25 | External fight detector               | Scene or optional Zone; symbol may be null | Activity confidence, evidence, free-text alert type            | Confidence-only. Not proven assault, participant identity, or cause   |

---

# 10. What system cannot express or guarantee

- Symbol definition cannot create a new AI model.
- Polygon cannot reveal human intention.
- Restricted-area symbol cannot know who is authorized without identity/access context.
- Staff/customer distinction needs role, uniform, roster, or transaction integration.
- Theft cannot be proven from movement alone.
- Fight, distress, vandalism, tampering, or unsafe behavior may produce only confidence.
- Aggregate occupancy cannot prove individual dwell.
- Direction requires temporal tracking.
- Metric speed, height, distance, or density requires trustworthy calibration.
- Static drawing cannot accurately represent moving crane radius, moving forklift safety bubble, or changing construction layout unless geometry updates dynamically.
- Two-dimensional camera drawing cannot represent stacked floors or true 3D volumes reliably.
- Cross-camera continuity needs stable place identity and, where lawful, tracking/re-identification.
- Occlusion, darkness, weather, camera motion, blur, compression, and model drift remain.
- PTZ movement invalidates screen-space drawings unless tied to preset or geo-referenced space.
- Heatmap describes aggregated movement, not individual identity or motive.
- Recognition result is not certainty.
- Symbols do not determine legal permissibility, fairness, retention, or whether surveillance is proportionate.
- Provider support remains uneven.
- Unknown provider result can be stored and shown generically, but Veyviz cannot evaluate specialized business rules until result maps to known base kind or registered extension.
- No-drawing alerts remain first-class and cannot gain false spatial meaning.
- “All worldwide use cases” remains an evolving target. Open profiles address future semantics; they do not guarantee future inference capability.

---

# 11. Veyviz implementation brief

## Intent

Actor: tenant operator.

Trigger: operator chooses or creates symbol profile and draws it on camera view.

Outcome: AI receives unambiguous spatial request and returns explicitly typed result.

Visible proof: canvas symbol, readiness status, live typed result, rule outcome, alert, analytics, and Ledger record.

## Scope

Additive concept only:

- Open symbol-profile definitions.
- Versioned symbol instances attached to geometry revisions.
- Result contracts.
- Composition relationships.
- Provider capability manifests and compilation.
- No-drawing scene events.
- Operator rendering and readiness.

Keep existing alert taxonomy, notification policy, rules, and pure geometry separate.

## Business flow

```text
Operator
→ Geometry + symbol saved by Topology
→ Provider capability check
→ Symbol compiled to provider request
→ Provider returns typed observation
→ Analytics evaluates Veyviz rule
→ Optional free-text alert type creates Alert
→ Notification policy sends
→ Ledger records decisions
→ Analytics/report reads typed result
```

## Owner map

- **Topology:** geometry, symbol definitions, symbol instances, relationships, revisions, activation.
- **Provider adapter:** capability manifest and translation only.
- **Analytics:** typed observations, current state, history, rollups, rule episodes.
- **Alerts:** alert taxonomy, alert persistence, delivery jobs.
- **Operations Ledger:** audit-grade configuration and incident decisions.
- **API Gateway:** authentication, tenant resolution, permissions, validation, routing. No symbol business database.
- **UI:** rendering and editing; never authority for provider readiness.

## Contracts changed

Proposed additive contracts:

- Symbol definition.
- Symbol instance/revision.
- Symbol relationship.
- Result contract.
- Provider capability manifest.
- Compilation/readiness result.
- Typed observation extension.
- No-drawing scene/provider event.

## Focused tests

If implemented:

- Every result kind round-trips without changing meaning.
- Confidence never accepted where count/class/duration required.
- Dwell without track timing becomes unmeasurable.
- Direction without tracking refused.
- Metric result without calibration refused.
- Masks compose only with compatible stages.
- Same geometry supports multiple symbols.
- Customer-defined type keys survive unchanged.
- Unknown namespaced output survives unchanged.
- No-drawing alert works with `symbol=null`.
- Provider downgrade marks stale/unsupported.
- Wrong-tenant symbol and observation refused.
- Duplicate event harmless; conflicting reuse dead-lettered.
- Existing drawings remain readable with no symbolic migration.
- Twelve-symbol overlap remains usable through filters and collapsing.

## Runtime proof

One proof chain per touched output family:

- Drawing publish.
- Provider readiness.
- Real typed observation.
- Rule decision.
- Optional alert.
- Analytics readback.
- Ledger readback.
- Report readback.
- Duplicate replay.
- Unsupported provider case.
- Wrong-tenant case.
- No-drawing provider event.

## Risks

- Too many customer-defined profiles creating semantic duplicates.
- Custom icons weakening shared visual language.
- Provider capability claims exceeding real behavior.
- Result confidence misunderstood as certainty.
- Composition producing operationally surprising scope.
- Existing “intent” and future profile semantics drifting.

Mitigation:

- Open definitions plus searchable conventions, aliases, documentation, and usage counts—OpenStreetMap model.
- Fixed result badges.
- Definition linting.
- Provider conformance tests.
- Immutable revisions.
- Generated plain-language explanation: “This asks provider to return…”

## Rollback

- Disable symbol activation/compiler.
- Preserve geometry and old bindings.
- Keep profiles and observations readable.
- Provider continues through previous path.
- No deletion or reinterpretation.
- New symbols become inactive, not lost.

## Blockers

Before implementation:

- Choose authoritative service for symbol-definition registry.
- Define provider capability trust and conformance process.
- Decide whether customer custom result schemas may drive generic boolean/numeric rules immediately.
- Decide privacy-mask enforcement owner.
- Define cross-camera physical-place registry.
- Usability-test confidence presentation.

---

# 12. Least-confident decision

**Confidence shown in two roles:** primary activity result and quality score attached to another result.

Reason for choice: activity-only cases demand first-class confidence, while every class or measurement also needs quality information.

Risk: operators may confuse “82% chance fighting is occurring” with “fight class detected at 82% quality.”

Required validation: usability test both presentations. Keep separate labels and badges unless testing proves operators understand them.
