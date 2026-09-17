<!--
RESEARCH OUTPUT, 2026-08-22. Not a decision record and not built.

Produced by 13 agents over five research streams (how drawn regions are used across retail,
warehousing, manufacturing, transport, car parks, construction, agriculture, utilities,
healthcare and perimeter security; the geometric primitives real products offer; what AI
services actually emit; how non-technical operators configure alerting elsewhere; and a full
read of this repository), then three competing designs, each attacked by a separate reviewer
briefed to find a customer requirement the design makes impossible.

Read pack-14 first -- that is the adopted plan. This document extends it and CORRECTS it in
places; where they disagree, neither is authoritative until the owner rules.

Claims marked measured were read out of the tree on 2026-08-22. Everything else is a proposal.
-->

> [!WARNING]
>
> **CORRECTION BANNER — added 2026-08-26 by VIP1 Pack 00. The original text below is UNCHANGED
> and is not to be rewritten; this banner is additive.**
>
> **One load-bearing claim in this document describes an UNMERGED BRANCH, not the live product.**
>
> The passage in §"What a condition must carry" (the `drawing-rule-engine.service.ts:519`
> citation — the `{measurable: true}` reading that is "thrown away") is presented here as a
> measured fact about the product. **It is a fact about `mtp/pack14-phase-d-rules` only.**
>
> Independently re-verified twice, on 2026-08-26:
>
> ```text
> git ls-tree -r --name-only HEAD                              | grep drawing-rule-engine  -> 0 files
> git ls-tree -r --name-only origin/mtp/pack14-phase-d-rules   | grep drawing-rule-engine  -> 2 files
> ```
>
> **The live V1 code does the opposite of what the passage describes.**
> `services/analytics/src/services/analytics.service.ts:1100-1211` and `:1408-1472` carry
> `queueDepth`, `occupancy`, `subjectCount` and `dwellSeconds` all the way into both the analytics
> record and the alert's `payload.metrics`. Nothing is thrown away on the path customers use.
>
> **Why this banner exists rather than an edit.** The claim was carried forward into
> `context/CURRENT_TASK.md` as "measured and load-bearing", and a lane acting on it would have
> diagnosed the wrong system and "fixed" code that is already correct. A stale claim in a research
> document does not merely decay into useless — it manufactures false work. The original wording
> stays so the record of what was believed, and when, survives.
>
> **The design conclusion the passage supports is still right and still wanted:** a condition must
> carry its reading, because severity bands, a message that says how many, dashboards, and any
> suppression that can tell _rising_ from _still above the line_ all need that number and none can
> be added later. That requirement is unaffected. Only its evidence was misattributed.
>
> Full corrections: `docs/platform/veyviz-intelligence-program/PLAN_CORRECTIONS.md` (item **C3**).
> Salvage verdicts for that branch: `SALVAGE_MAP.md`.

# Research: the drawing / rule / alert type / notification layer model

Every load-bearing claim below I read in the tree myself this session. Here is the model.

---

# THE VEYVIZ LAYER MODEL

_Written for the product owner. Everything is either **measured** (I read it in the code today) or labelled **proposal**. No jargon that a shopkeeper would need explained._

---

## 0. Three things in the brief that need correcting first

**Premise 2 is half wrong, and it changes the plan.** "There is no rule-creation screen anywhere in the web app" — **measured false.** `apps/web/components/drawing/VideoCanvasOverlay.tsx:3477` renders a live "AI Rule Criteria" panel, badged "Experimental", offering four of the eight drawing kinds (`:619-624`: queue zone, dwell zone, restricted zone, plate gate). It writes to the **older** rule system, which is **switched on** in the deployed configuration. The new pack-14 rule system has no screen and is switched off three separate ways. So: two rule systems exist, the old one runs and has a screen, the new one is better and is dark.

**Premise 4 is right and understates itself.** Alert-type threshold numbers are read as a _trigger_ by cameras-offline, as a _severity band_ on the direct AI path, and ignored entirely by drawings. **Measured: they are also holding three different units in one field capped at 0–100.** In the shipped seed list, `ai_rule_dwell_threshold` is `{low: 0, medium: 60, high: 300}` — seconds — and **300 is outside its own schema's `max(100)`**. It survives because the seed is inserted without being validated. Queue is people (`0/10/25`), cameras-offline is percent (`0/50/75`). And the severity code multiplies anything ≤1 by 100, so **an occupancy of 1 becomes 100 and resolves as "high"**. This is not a design smell; it is a live data defect.

**One correction the code makes to all three drafts.** The rule schedule already carries this comment, verbatim: _"Rule schedule controls INCIDENT EXISTENCE only. Notification quiet hours are separate and live on notification policy — pack-14 appendix 4 settled this as two schedules, not three."_ **Arming versus quiet hours is already a settled decision, not a proposal.** I only have to stop the product from having three schedule vocabularies.

---

## 1. The one structural change everything rests on

Today a rule can only look at a drawing. That single limit caused both of the brief's complaints: cameras-offline had nowhere to keep its numbers, so it borrowed the alert type's; and "an AI posts an alert with no drawing" had to be a separate door instead of a normal case.

**The change, in one sentence:**

> **A rule watches a SUBJECT and reads named SIGNALS from it. A shape you drew is one kind of signal source. It is not the only kind.**

A **subject** is what the rule is about: one camera, a named set of cameras, a floor, a site, or the whole business.
A **signal** is one named reading from that subject: _how many people_, _how sure we are_, _how long_, _what state_, _what was read_, _is anything arriving at all_.

That one move makes "a drawing with no rule", "a rule with no drawing", "one rule covering forty cameras", and "cameras-offline is not special" all fall out for free, instead of each needing its own machinery.

---

## 2. The four layers

### DRAWING — _where on the picture_

**What it is.** A shape you trace on a still frame from one camera, and a name for it. "The front door." "The yard." "Bay 14." That is all.

**Its intention.** To let the operator point at the part of the picture they mean, once, and reuse it.

**Sole authority for:** where on the picture, what quantity is measured there, and — proposal — what _role_ the shape plays ("this is an entrance", "this is a parking bay"), so one rule can address the same role on forty cameras.

**Must never decide:** how many is too many, how long is too long, how sure is sure enough, what it's called, or who is told. **A drawing that knows a number cannot be used twice.** The old rule system breaks exactly this — it puts the queue depth, the dwell seconds, the presence count, the severity and a schedule onto the drawing's criteria. That is why the same shape at two sites needs two drawings today.

**Two things follow that are easy to miss:**

- **A drawing may produce nothing at all, forever, and that is correct.** A privacy mask over a hospital bed, an "ignore the public road" region, four points on the ground that tell us how big a metre is. The code already knows this: `ignore_region` is deliberately excluded from the alerting list with the reason written in-source. Keep and extend that.
- **A drawing may have a measurement and no rule, permanently.** Footfall for the daily report, nothing else.

### RULE — _when something is happening_

**What it is.** One sentence with the numbers filled in. _"While more than fifty people are on the shop floor."_ _"While anyone is in the yard between nine at night and seven in the morning."_

**Its intention.** To hold the customer's own idea of "too much", because that idea is different at every site and must be editable without a release.

**Sole authority for:** whether a situation is happening right now, **and what the reading was when it decided**. Every trip-point number in the product lives here. Also when it starts and when it is over.

**Must never decide:** how serious it is, who is told, or how often. A rule that fires four hundred times is doing its job; deciding you only want to hear twice belongs one layer down.

**The rule is now the universal layer.** Cameras-offline is a rule. Tamper is a rule. "The AI says there's smoke and I trust it above seventy percent" is a rule with no drawing.

**A rule may name no alert type.** It still opens and closes, still writes history, still feeds the dashboard, and never tells anyone. That is already legal in the contract (`alertTypeKey` is optional) and it is a normal end state, not a mistake.

### ALERT TYPE — _what kind of thing this is, in the customer's own words_

**What it is.** The name for something that can happen on this site, in the customer's language. "Intruder." "Cold room door left open." "Store busy."

**Its intention.** To be the one word both halves of the product use for the same kind of event — whether our rule found it or a supplier's camera did — so that everything after that point is written once.

**Sole authority for:** the name, whether it's an operational or a suspicious event, and — proposal — a **ceiling** on how serious anything of this kind may ever be, plus a **named severity table** used only when nobody upstream said how serious it was.

**Must never decide:** whether the thing happened. No trip-points, ever.

**Alert type names must stay free text.** They already are — any string matching a simple pattern, with a starter list of nineteen examples a new customer begins with. Nothing is built in. This is the single most valuable thing already in the code: a fixed list would have needed a release for customer number three, and every customer after.

### NOTIFICATION POLICY — _who hears about it, and how often we're willing to be told_ **(proposal — this object does not exist today)**

**What it is.** A named, reusable contact list with rules of engagement: which phones and email addresses, which severities are worth a message, quiet hours, how long before we repeat ourselves, a ceiling on messages per hour, and who to escalate to if nobody answers.

**Its intention.** To stop a doorway sending four hundred messages, and to make attaching a person to nineteen alert types cost one edit instead of nineteen.

**Sole authority for:** reaching a human, and **suppression**.

**Must never decide:** whether something happened, or how serious it is.

**Why this is new.** Today recipients sit inline on each alert type. That is why eighteen of the nineteen starter types ship with nobody attached — attaching someone costs nineteen separate edits. One policy referenced by many types costs one.

---

## 3. Every valid path

```
   ┌──────────────────────────────────────────────────────────────────────┐
   │ A · THE FULL CHAIN                                                   │
   │  DRAWING ──▶ RULE ──▶ ● INCIDENT ──▶ ALERT TYPE ──▶ NOTIFY           │
   └──────────────────────────────────────────────────────────────────────┘

   B · MEASURE ONLY          DRAWING ──▶ RULE ──▶ ● ──╡  (no alert type)
       footfall for the report. Recorded, charted, nobody told. LEGAL TODAY.

   C · DECLARATION ONLY      DRAWING ══╡
       masks, privacy regions, floor calibration. Produce nothing. Cannot
       be bound to a rule. ALREADY ENFORCED for ignore_region.

   D · NO DRAWING            camera / floor / site / our-own-health
                                    ──▶ RULE ──▶ ● ──▶ ALERT TYPE ──▶ NOTIFY
       cameras offline, tamper, whole-picture smoke or weapon where WE
       decide the confidence floor.  LIVE TODAY as hand-written watchers.

   E · THE AI DECIDED        AI service ────────────▶ ● ──▶ ALERT TYPE ──▶ NOTIFY
       the owner's case. No drawing, no rule. LIVE TODAY.

   F · SILENT TYPE           …──▶ ● ──▶ ALERT TYPE ══╡  (no policy attached)
       recorded and searchable, nobody messaged. THE DEFAULT TODAY —
       eighteen of nineteen starter types are in this state.

   G · NOT KEPT              …──▶ ● (persist:false) ──▶ ALERT TYPE ──▶ NOTIFY
       a deliberately unrecorded ping. Declared on the type, not a side door.

   ✖ CLOSED                  anything ──────────────────────────────▶ NOTIFY
       messaging with no record. Live today as `alerts.notify`. MUST GO.
```

**The one junction, and it is the load-bearing idea in this document:**

> **Every path produces an incident. Nothing may notify without one.**

Everything _above_ the incident is optional and varies by customer — a drawing, a rule, both, neither. Everything _below_ it is compulsory and identical for a shop counting shoppers and a substation watching a fence: name it, rank it, tell someone, write it down.

The incident carries the same shape on every path:

```
alert type key · when · which camera / floor / site
readings: [{ name, value, unit, kind }]     ← the number that decided
confidence · severity (if anyone set one) · picture / clip
episode id · opened | continuing | cleared
found by: our rule | the supplier's system
```

**Why the closed path must go.** `alerts.notify` sends a message and writes nothing down. Measured: two callers use it and neither passes any recipients, so today it also messages nobody. A message a customer received that our own product has no record of is unanswerable when they ring up about it. The _capability_ survives as `persist: false` on the alert type — same door, same severity, same suppression, just not kept.

---

## 4. What decides things at each join

| join                                   | what crosses                                                                                                                      | what decides whether it crosses                                                                                                                                                                                                   | who sets it up                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Drawing → Rule**                     | the shape (pinned to a version), its role, the kind of reading, and per sample the value + unit + how sure + whether it arrived   | the shape must be able to produce that kind of reading (a line can be crossed, never occupied — already enforced), and the reading must be fresher than the shape's own staleness limit. Stale means **"can't tell"**, never "no" | whoever traces the shape, in the same gesture                       |
| **Rule → Incident**                    | the verdict, **plus every reading that produced it**, the rule and its version, an optional severity, an optional alert type name | the condition came true, it stayed true long enough, the rule was armed, and it isn't in its cooling-off period                                                                                                                   | the operator, choosing from a starter template                      |
| **Incident → Alert type**              | the alert type name and the readings                                                                                              | the name must exist for this customer, be switched on, and apply to this camera (there is already a "narrowest match wins" rule: camera beats zone beats floor beats site)                                                        | the customer owns the name; the rule author picks it                |
| **AI → Incident** _(skips two layers)_ | the same incident shape, over a certificate-secured door                                                                          | the type must exist, be on, and be in scope. **Correction owed: if the AI states a severity, honour it.** Measured today it is silently thrown away and re-derived                                                                | the customer creates the type; the installer issues the certificate |
| **Alert type → Notification**          | the severity, the five approved message slots (site, alert type, camera, location, time), and the reading                         | (1) the policy's list admits this severity, (2) we're not in quiet hours, (3) we haven't already said this recently, (4) the hourly ceiling isn't spent                                                                           | the customer                                                        |

**An unknown alert type name stays a refusal, and that is deliberate.** Auto-creating one would produce a type with no recipients that looks configured and messages nobody — the worst of both. Instead: refuse loudly, and add an **"Unrecognised alerts"** list on the console showing the name, the camera, how many, and last seen, with one click to adopt it. _(Proposal.)_

---

## 5. The complete rule vocabulary

**What the operator sees is a sentence, never a list of shapes:**

> **WHEN** _[something happened]_ / **WHILE** _[something is the case]_ — _[what]_ — in _[where]_ — _[only between …]_ — call it _[alert type]_

_WHEN_ for instant things. _WHILE_ for things that hold. Research finding worth obeying: people systematically confuse the two when both are worded "if". **And the product picks the verb from the shape, never the operator** — if they chose "how many are inside", it writes itself as WHILE.

The shapes are carved by **what kind of thing the number is**, not by use case. That is the difference between adding a customer and adding a release.

### Build first

| #                               | operator types                                                                                              | AI must supply                                                                | when the AI supplies nothing                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 Something is there**        | \*while a **person** is in **the yard\***                                                                   | a detection with a class and how sure it is                                   | **can't tell** → stay quiet                                                                                                                             |
| **2 A reading now**             | \*while **people inside** is **above 50\***, \*while **the tank** is **below 20%\***                        | a named reading with a unit                                                   | **can't tell** → stay quiet. **Never read a missing count as zero**                                                                                     |
| **3 A count over a window**     | \*when **crossings** exceed **40** in **15 minutes\***                                                      | a running total **carrying which run it belongs to**                          | if the run changed, restart the window rather than freeze. A frozen counter looks like success, which is the worst failure available                    |
| **4 Stayed for**                | \*while **a vehicle has been in the fire lane** for **more than 5 minutes\***                               | a clock tied to one tracked thing, or presence samples we time ourselves      | a short gap in tracking is bridged, a long one resets. The tolerance is required — losing track of someone is normal, not a fault                       |
| **5 Held for** _(new — see §9)_ | \*while **the queue has been over 8** for **more than 2 minutes\***                                         | nothing extra. We time our own verdict                                        | inherits shape 2's answer                                                                                                                               |
| **6 Nothing there for**         | \*while **nobody has been at reception** for **10 minutes\***                                               | an affirmative "I looked and saw nothing" at a stated rhythm                  | **can't tell here means SHOUT, not stay quiet.** A dead camera satisfies "nobody there" perfectly. This is the most dangerous sentence in this document |
| **7 Crossed**                   | \*when something crosses **the door line** going **in\***                                                   | a crossing with a direction and a tracked identity                            | **can't tell**. Direction without tracking is no answer, not a worse answer                                                                             |
| **8 How sure**                  | _while **activity** is reported and we're at least **60%** sure_                                            | an activity name and a score over a window. **No count. No object.**          | **can't tell** → stay quiet. **This is the owner's second example**                                                                                     |
| **9 What state is it in**       | \*while **bay 14** is **occupied\***, \*while **the shelf** is **empty\***, _while **a bag** has been left_ | a state or a reading for a fixed thing. **No moving object at all**           | **can't tell**. Parking bays, gauges, shelf gaps, abandoned bags, tampered card readers all live here                                                   |
| **10 Who is it**                | \*when a plate **is not** on **the staff list\***                                                           | the text, how well it read, and one of **matched / no match / couldn't read** | _couldn't read_ is not _no match_. Mixing them turns a dirty numberplate into a security alert                                                          |
| **11 Nothing is arriving**      | \*while **this camera** has not reported for **90 seconds\***                                               | nothing — this fires on silence against a **declared expected rhythm**        | this shape _is_ the missing-data detector. It's the customer's smoke alarm on their own blind spots                                                     |
| **12 The AI decided**           | _nothing — there is no rule_                                                                                | a complete incident with an alert type name                                   | path E. A first-class shape, not something faked with a tautology                                                                                       |

### Build next

| #                               |                                                                                                     |                                                                                                                                                                  |
| ------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **13 Something about a person** | \*while a **person** in **the yard** is **not wearing a hard hat\***                                | needs named attributes each with their own score, and a real third answer: "we saw them but couldn't see their head"                                             |
| **14 One thing then another**   | \*when the **same vehicle** was at **the order point** then **the window**, within **90 seconds\*** | needs a stable handle on one object crossing two shapes. This is drive-thru timing, journey time, and "came in through the approach strip and reached the fence" |
| **15 Two things too close**     | \*while a **person** is within **2 metres** of a **forklift\***                                     | needs two roles and a calibrated floor                                                                                                                           |

### Six modifiers — and none of them is a shape

`only between 20:00 and 06:00` · `people only / vehicles only` · `must be true in 3 of the last 5 samples` (noise immunity) · `only count detections we're at least 70% sure of` (an admission floor under any shape) · `it's over once it's been clear for 30 seconds` · `don't reopen for 10 minutes`.

**Loitering is 1 + stayed-for. Abandoned object is 9 + stayed-for. Illegal parking is 9 + stayed-for + vehicles-only. After-hours intrusion is 1 + a schedule.** There is no separate machinery for any of them, and building one is how a vocabulary of fifteen becomes forty that drift apart.

### Every condition answers three ways, and returns the number

Today a condition answers yes/no/can't-tell and **the number is thrown away** — measured at `drawing-rule-engine.service.ts:519`, which sends `{measurable: true}` and nothing else. The reading already exists one function earlier. Carry it, because severity bands, useful messages, dashboards, and any suppression that can tell _rising_ from _still above the line_ all need it, and none can be bolted on later.

> **[CORRECTION 2026-08-26 — see the banner at the top of this file.]** The `drawing-rule-engine.service.ts:519` citation in the sentence above describes the UNMERGED branch `mtp/pack14-phase-d-rules`, not trunk; that file does not exist on `integration/mtp`, and the live V1 path carries the reading through rather than discarding it (`analytics.service.ts:1100-1211`, `:1408-1472`). **The design requirement the sentence argues for is unaffected and still stands** — only its evidence was misattributed. `PLAN_CORRECTIONS.md` item C3.

**Each rule declares what "can't tell" means for it.** Stay quiet is right for positive rules and is what ships. **Shout is right for shapes 6 and 11** — and that is a change, because the shipped code resolves "no" before "can't tell", which is the dangerous direction for those two.

---

## 6. Twelve worked use cases

Each shows exactly what a customer fills in. **Nothing here needs a release once the shapes in §5 exist.**

**1 · Shop counting people through the door** _(counting, no alert)_
Drawing: a line across the entrance, named "Front door", role `entrance`. Rule: _when someone crosses Front door_ — **no alert type**. Nothing else. Feeds the footfall dashboard forever. → **Path B.**

**2 · Shop busy** _(counting, with an alert)_
Same drawing. Rule: _while more than 80 people are inside_. Alert type `store_busy`, worst-case severity **medium**. Policy: manager's WhatsApp, medium and up, nine to nine, at most four an hour. → **Path A.**

**3 · Substation two-tier fence** _(confidence, two tiers, one name)_
Drawings: "Approach strip" (outer), "Sterile zone" (inner). Rule A: _while a person is in Approach strip and we're at least 50% sure, for 3 seconds_ → severity **medium**. Rule B: _while a person is in Sterile zone and we're at least 40% sure, for 1 second_ → severity **critical**. Both name alert type `perimeter`. Policy: control room, everything, no quiet hours, escalate at five minutes. → **Path A ×2.**
_The proper ordered version — "came through the approach strip and then reached the fence" — is shape 14 and is honestly not built. See §9._

**4 · Office, activity after hours, no count anywhere** _(the owner's own example)_
Drawing: one shape over the open-plan floor. Rule: _while activity is reported and we're at least 60% sure_ — **armed 20:00–06:30 weekdays, all weekend**. Alert type `after_hours_activity`, severity high. Policy: office manager's phone, high and up, **no quiet hours** — that's the whole point. → **Path A, shape 8.**

**5 · Car park, one hundred bays** _(state, no moving object, at scale)_
One small box per bay, each roled `parking_bay` and named "Bay 1"…"Bay 100". **One** rule, subject = this camera, drawing role = `parking_bay`: _while a bay is occupied for more than 2 hours_. Alert type `overstay`. The bay's own name goes in the message. → **Path A, shape 9.** _Without the role field this is a hundred hand-maintained rules._

**6 · Cold room door left open** _(no drawing at all, supplier decided)_
The customer creates one alert type `cold_room_door_open` and attaches a policy. The supplier's system posts that name over its certificate. **Nothing is built.** → **Path E.**

**7 · Cameras offline across a site** _(no drawing, and the fix for premise 4)_
Rule, subject = this site, grouped by site-or-floor: _while more than 50% of the cameras are dark_, with a floor of at least 3 cameras. A second, quieter rule at _more than 0%_ → severity low. Alert type `cameras_offline`. Policy: IT, high and up — so the quiet one is recorded and not sent. → **Path D.**
_The 50 and the 0 move off the alert type onto the rule, which is the whole point._

**8 · Camera tamper / sprayed lens / defocus** _(no drawing, whole picture)_
Rule, subject = this camera: _while the picture is reported obscured_. Alert type `tamper` (already in the starter list). → **Path D.** _Honest limit: nothing in our pipeline currently reports "obscured". Until it does, this arrives only as path E._

**9 · Wrong way through a gate** _(direction)_
Drawing: a line across the corridor. Rule: _when a vehicle crosses going out_ (against the permitted direction). Alert type `wrong_way`. → **Path A, shape 7.** _Small awkwardness: the shape wants a window, so "one vehicle, tell me" is written as "at least 1 in the last 30 seconds". Worth a nicer wording later._

**10 · Numberplate not on the staff list, after hours** _(classification)_
Drawing: a read window at the barrier. Rule: _when a plate is read that is not on Staff vehicles_, armed 19:00–07:00. Alert type `unknown_vehicle`. → **Path A, shape 10.** _Note: whether the plate matched must be a separate answer from whether it could be read._

**11 · ATM loitering after dark** _(duration)_
Drawing: a shape at the machine. Rule: _while someone is present for more than 2 minutes_, armed 20:00–06:00 — **and quiet hours left off in the policy**, because for a bank the overnight record is the only record that matters. Alert type `loitering`. → **Path A, shape 4.**

**12 · Queue too long, and it stayed that way** _(the sentence nothing can express today)_
Drawing: a shape over the queue lane. Rule: \*while the queue is over 8 **for more than 2 minutes\***. Alert type `queue_too_long`. → **Path A, shapes 2 + 5.**
_Measured: there is nowhere to put "for more than two minutes" today. See §9._

---

## 7. Where every number lives, settled

**The test, applied to every number:** _if this number is wrong, what does the operator go and edit?_ That answer is the number's home.

| number                                                                                                                                | lives on                                              | why                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| how big a metre is, mounting height, smallest thing worth seeing                                                                      | **the camera**                                        | it describes the picture. Every rule on that camera needs the same answer, and it changes when the camera moves, not when the business changes its mind |
| **every trip-point** — more than 50, longer than 30 seconds, at least 60% sure, 3 of 5 samples, the window length, held for 2 minutes | **the rule**                                          | one shape feeds many rules with different numbers, and the same threshold is right in a clean warehouse and wrong in a rainy car park                   |
| how serious it is                                                                                                                     | **whoever measured it** — the rule, or the AI service | only they know what the number means. A count of 63 and a confidence of 0.63 are not the same fact                                                      |
| a **named** severity table with units, used only when nobody said, plus a **ceiling**                                                 | **the alert type**                                    | many rules and many suppliers feed one name; the ceiling is what stops everything becoming Critical                                                     |
| don't repeat within 15 minutes, quiet hours, at most 4 an hour, escalate after 2 minutes                                              | **the notification policy**                           | these describe our tolerance for being disturbed, which has nothing to do with what happened                                                            |

### The three-way split of `thresholds`, which is the fix for premise 4

Measured: that one field is doing three jobs today, and holding three units in a range capped at 0–100 with a 300 already in it.

| today's job                                        | verdict                                       | where it goes                                      |
| -------------------------------------------------- | --------------------------------------------- | -------------------------------------------------- |
| cameras-offline: _50% dark means fire_             | **a trip-point in the wrong layer**           | **moves to a rule** (§6 case 7)                    |
| direct AI post: _0.9 sure means high_              | **legitimate** — a severity table             | **stays**, becomes named + unit-bearing + uncapped |
| `high: 75` on cameras-offline, which nothing reads | **display furniture pretending to be policy** | **deleted**                                        |

### How serious it is — one function, one order, stamped so support can read it back

1. Whoever measured it stated a severity → **use it verbatim**. _(This is a bug fix: measured today, the AI's stated severity is put in a side field and re-derived from a band.)_
2. Otherwise, if the alert type has a table for **this named reading in this unit** → band it, **including a bottom band**. _(Also a bug fix: today it falls through to the default, so a type whose default is "critical" receiving a 5%-confidence reading still produces "critical". It can escalate and can never de-escalate.)_
3. Otherwise, the alert type's default.
4. Then apply the alert type's ceiling.
5. Stamp which of those won, on the alert.

**This is the decision all three drafts confessed as their least-confident one, and the resolution is a split rather than a pick.** Putting the table on the rule breaks path E, where no rule exists. Putting the _setting_ on the alert type breaks the case where two rules need different severities under one name. So: the setting goes with whoever measured; the alert type keeps a fallback table and a ceiling. Both cases work, and neither layer can quietly overrule the other.

---

## 8. What changes in the code, in order

Each item names why it is where it is. **Nothing in §8b is removed until its replacement is live and proven.**

| #   | change                                                                                                                                                                                               | why here                                                                                                                                                                                                           | size   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 1   | **Carry the reading to the incident.** The engine already computes it and drops it                                                                                                                   | unblocks 5, 15, and every useful message. Smallest change with the widest reach                                                                                                                                    | tiny   |
| 2   | **Fix which reading is reported.** It currently reports the largest of the candidates — measured; for a "below 5" rule that is the value that _least_ supports the verdict                           | a wrong number in a customer's message is worse than no number, so this must land with 1                                                                                                                           | tiny   |
| 3   | **Put "how sure" on every reading**, plus a new _activity_ reading with its own name and score, plus letting the rule say **which** activity it means                                                | **the owner's own second example.** Measured: the condition for it already exists and nothing can feed it                                                                                                          | small  |
| 4   | **Add "held for N seconds" and "true in K of the last M samples"** to a rule's condition                                                                                                             | the queue sentence in §6 case 12, and the single cheapest false-alarm control there is                                                                                                                             | small  |
| 5   | **Severity: honour a stated one; split the threshold field into a named, unit-bearing table; add a ceiling; add a bottom band; stamp the winner**                                                    | closes the live 300-in-a-100 defect and the occupancy-1-becomes-100 defect                                                                                                                                         | medium |
| 6   | **Give a rule a subject and a drawing role**                                                                                                                                                         | one rule over forty cameras, and a hundred parking bays as one row                                                                                                                                                 | medium |
| 7   | **Turn cameras-offline into a rule** — carrying its site/floor precedence and its minimum-cameras floor exactly as they are                                                                          | **this is the premise-4 fix.** Must come after 5 and 6                                                                                                                                                             | medium |
| 8   | **Create the notification policy object**; move recipients and suppression onto it; leave the alert type pointing at one                                                                             | eighteen of nineteen starter types have nobody attached because attaching costs nineteen edits                                                                                                                     | medium |
| 9   | **Close the message-with-no-record door**; replace with a declared "not kept" flag on the alert type                                                                                                 | measured: it writes nothing down, and its two callers message nobody anyway                                                                                                                                        | small  |
| 10  | **Add the "what state is this fixture in" reading; allow decimals and units on comparisons**                                                                                                         | parking bays, gauges, tank levels, shelf gaps, abandoned bags. Measured: every comparison is whole-numbers-only today, so even with calibration in hand a crowd density of 4.2 has nowhere to live                 | medium |
| 11  | **Named attributes, each with its own score, and a condition that names which one**                                                                                                                  | protective equipment. Measured: there is one "how sure" field per reading today, and equipment needs three                                                                                                         | medium |
| 12  | **A stable handle on one tracked thing, surviving across shapes**                                                                                                                                    | "the same one" — journeys, drive-thru timing, don't-tell-me-twice-about-the-same-person, ordered perimeters                                                                                                        | large  |
| 13  | **Stop rejecting whole frames for unknown extra fields** on the supplier-facing door                                                                                                                 | measured: every reading shape refuses unknown fields. A supplier's routine release note — "we added track IDs" — takes a customer's cameras offline. This repository has already been burned by exactly this shape | small  |
| 14  | **Stamp which supplier and which version sent each reading; keep a rolling list of which readings each camera has actually produced**; surface rules pointing at readings nobody has sent lately     | four separate silent failures become one list an operator can read                                                                                                                                                 | small  |
| 15  | **The screen: a catalogue of named starting points, not a blank rule builder.** WHEN/WHILE wording. And **before Save, show how many alerts this rule would have produced against last week's data** | every product that succeeds with non-technical operators ships a catalogue. And that one number does more for false alarms than every other control combined                                                       | large  |
| 16  | **Retire the older rule system** — its four intents become four templates over the new one                                                                                                           | two systems describing the same thing will disagree, and a customer will find out first                                                                                                                            | large  |

### 8b · Must not be removed until its replacement exists and is proven

- **The older rule system and its "AI Rule Criteria" screen.** It is the **only** live rule authoring in the product. The new one is off three ways in the deployed configuration. Removing it before item 16 leaves customers with no way to make a rule at all.
- **The alert type's threshold field**, until item 7 lands. It is cameras-offline's actual trigger.
- **The default severity field.** Four live paths read it, and path E has no other source.
- **The alert-type redirect field and the alert-type schedule field.** Both are read on the watchlist path and nowhere else. Retire deliberately or carry them.
- **The narrowest-match-wins scope rule.** It is how one customer configures the same alert differently per site.
- **Cameras-offline's site/floor precedence and minimum-camera floor.** The in-source reasoning is correct and a naive site-only rule sends five alerts for one outage.
- **Which calibration version and which shape a rule was pinned to.** A shape edited underneath a live rule silently changes what the rule means.
- **"Which run does this total belong to"** on running counters. Without it a restart freezes the count forever while reporting success.
- **"We could not track individuals" meaning "can't tell", never falling back to a crowd count.**
- **The severity list that gates notifications.** It is the master switch and it is in the right place.
- **Refusing an unknown alert type name.**
- **Excluding masks and calibration shapes from ever carrying a rule.**
- **Silence meaning "can't tell", never "no".**
- **The new rule engine's off switches**, until item 15 gives an operator a way to author against it.

---

## 9. The honest limits — what this model still cannot express

**These are measured gaps, not risks.**

1. **"The same one."** Until item 12, nothing can say that the vehicle at the order point is the vehicle at the window. That removes: drive-thru stage timing (the most-watched number in fast food), journey time between two points, average speed between two plate readers, the properly-ordered two-tier perimeter, "don't tell me about the same person twice", "someone in the yard who is _not_ staff", and "a vehicle that came in and hasn't left".

2. **Two things too close together.** Forklift and pedestrian. Needs two roles and a calibrated floor. Nothing in our pipeline sends either.

3. **People per square metre.** Needs the floor calibration we don't collect, and — measured — every comparison in the product is whole-numbers-only, so 4.2 has nowhere to live even with the calibration. Item 10 opens the door; the calibration is separate.

4. **"The camera is working but the analysis has gone blind."** Measured: the reading frame deliberately carries no health signal, with the in-source reason _"a dead source cannot send it anyway"_ — which is right about a **dead** camera and wrong about a **blinded** one. There is a health signal today but it is per **connector box**, not per camera and not per analysis. Silence is handled correctly (staleness → can't tell). A camera streaming perfectly into a crashed analysis is indistinguishable from a peaceful evening. **Until a supplier sends per-camera analysis health, "nothing there for ten minutes" rules should not be sold.**

5. **A reading that keeps arriving with a piece missing.** Measured: if a supplier sends dwell readings but stops including the qualifying count, the rule answers "can't tell" **forever** while every health indicator stays green — the data is fresh, it validates, and the alert simply never comes. Item 14 surfaces it; nothing prevents it.

6. **Events from outside the cameras.** Tailgating — one badge, two bodies — needs a door event joined to a video count. There is no slot for a non-video source.

7. **Unusual-for-this-camera scoring.** Deliberately last. Such scores don't transfer between cameras or survive a change of season, so one number across an estate generates noise everywhere at once.

8. **We can prove we sent the right thing; we cannot prove the supplier behaves.** Every reading shape is written from documentation. No supplier's real message has been captured and checked against these contracts.

9. **The message itself is capped at five slots.** Site, alert type, camera, location, time — the approved template. "Occupancy reached 63" cannot be in a WhatsApp message without a second template and the provider's approval. It reaches the console, the app and email immediately. Carry the number anyway; the plumbing is then already there.

---

## 10. The contradictions, and which way I went

| the disagreement                                                         | chosen                                                                                                                               | why                                                                                                                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Severity table on the alert type, or on the rule?                        | **Both, split.** Whoever measured sets it; the alert type holds a named fallback table and a ceiling                                 | putting it only on the rule breaks the no-rule path; only on the type breaks two tiers under one name                             |
| Does the alert type's threshold field survive?                           | **Yes, but only as a severity table** — named, unit-bearing, uncapped. The trigger half moves to a rule; the display half is deleted | measured: it holds three units in a 0–100 field with a 300 already in it                                                          |
| "All of these are true" when one reading is missing — no, or can't tell? | **Keep "no" first, as shipped, and let a rule declare otherwise**                                                                    | short-circuiting is defensible and is what runs; absence rules need the other and get it by declaration, not by changing everyone |
| Auto-create an unknown alert type name?                                  | **No.** Keep the refusal, add an "Unrecognised alerts" list                                                                          | an auto-created type has no recipients, looks configured, and messages nobody — the worst of both                                 |
| A "straight to notification" path?                                       | **Closed** as a door, kept as a declared "not kept" flag                                                                             | a message with no record is unanswerable when the customer rings                                                                  |
| Recipients: alert type or notification policy?                           | **The policy owns them; the type points at one**                                                                                     | it is the only change that makes attaching a person cost one edit instead of nineteen                                             |
| Is "activity, no count" a new reading kind or a field?                   | **Both** — "how sure" on every reading _and_ a distinct activity reading                                                             | the field alone can't serve a supplier that can't count at all; the kind alone loses the count-and-confidence case                |
| Carve the vocabulary by use case, or by what kind of number it is?       | **By kind of number**                                                                                                                | by use case, every new thing a supplier learns to measure is a release                                                            |
| Crowd density in v1?                                                     | **Out** — and the shape is opened so it's a row later, not a redesign                                                                | needs calibration we don't collect, and decimals we don't accept                                                                  |
| Region-relation "already possible with 16 bindings"?                     | **Rejected — measured false.** A rule holds **one** shape and **one** camera; the sixteen are readings on that one shape             | this was asserted in one draft and the tree contradicts it                                                                        |

---

## The two sentences to keep if everything else is forgotten

> **A rule watches a subject and reads named signals from it. A shape you drew is one kind of source, not the only one.**

> **Every path produces an incident, and nothing may notify without one.**

The first ends the special cases: cameras-offline stops borrowing another layer's numbers, and every trip-point in the product ends up in one place. The second makes the owner's "no drawing, no rule" case an ordinary path rather than an exception, and makes everything after it — the name, the severity, the message, the record, the report — written once.
