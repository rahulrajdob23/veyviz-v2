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

# Research: the rule screen, which does not exist in the product today

Read the tree. Design below is built on what is actually there, and I flag the three places the code contradicts the brief.

---

# THE RULE SCREEN

_Design spec. Written for a shopkeeper, built against `apps/web` as it stands today._

---

## 0 · Four measured facts that shaped every decision below

1. **`/admin/tools/drawing/page.tsx` is already a `Tabs` container with exactly one tab** and an unused `tabs.features` key sitting in both locale files. A second tab costs one trigger and one content block — no new menu id, no new route, no new permission matcher, so session 26's menu-agreement gate stays green by construction.
2. **A drawing has no name of its own.** `DrawingGeometryRevisionV2Schema` is points and a type — the comment says so deliberately. The human name lives on the calibration ROI (`CalibrationRoi.name`, **optional**). So "unnamed shape" is a real state this screen must handle, not a hypothetical.
3. **`objectClass` ("people only / vehicles only") lives on the binding, not the rule.** So does the staleness limit. This screen must show them and must not pretend to own them.
4. **A rule points at `measurementBindingIds`, not at a geometry + a kind.** The operator must never learn the word "binding". One control on screen; two objects on save.

---

## 1 · Where it lives, and how the operator reaches it

**Route:** `/[locale]/admin/tools/drawing?tab=rules` — a second tab on the page that already exists.

Not a new top-level menu item. A rule is meaningless without the shape it watches, and the operator draws the shape three feet away. Splitting them into two menu entries means two page loads and a lost mental thread.

```
Drawings                                    ← existing sidebar item, unchanged
  ├── Drawing   (the canvas, as today)
  └── Rules     (new)
```

Make the `Tabs` controlled off `useSearchParams()` so `?tab=rules&rule=<id>` deep-links. That is the only structural change to `page.tsx`.

**Five doors in:**

| from                                                                        | what it does                                       |
| --------------------------------------------------------------------------- | -------------------------------------------------- |
| Sidebar → Drawings → **Rules**                                              | the list                                           |
| Drawing tab, a saved shape selected → **"Use this in a rule"**              | Rules tab, new-rule sheet open, shape pre-selected |
| Alert detail → **"See the rule that raised this"**                          | Rules tab, that rule's sheet open                  |
| Alerts screen when the tenant has zero rules → **"Set up your first rule"** | Rules tab, first-use state                         |
| Direct link in an email/report                                              | same                                               |

**Permission:** reuse `ADMIN_DRAWING_TOOL_ACCESS` unchanged. Anyone who can draw can rule. A separate approve permission is out of v1 (§8).

---

## 2 · Information architecture

### 2.1 The Rules tab — the list

```
┌────────────────────────────────────────────────────────────────────┐
│  ⚠  Rules are not switched on for your account yet.                │  ← only when engine is off
│     Set them up now — they start working when we switch them on.   │
├────────────────────────────────────────────────────────────────────┤
│  Rules                                    [ Camera ▾ ] [ + New rule ]│
│  4 rules · 2 switched on                  [ All / On / Off ▾ ]      │
├────────────────────────────────────────────────────────────────────┤
│ ┌────────────────────────────────────────────────────────────────┐ │
│ │ Shop floor too busy                          [ On ●] [ ⋯ ]     │ │
│ │ While more than 80 people are on the Shop floor,               │ │
│ │ 9:00am–9:00pm → Store busy · Medium                             │ │
│ │ Front camera · Shop floor          Last 7 days: 14 alerts       │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ ┌────────────────────────────────────────────────────────────────┐ │
│ │ Yard after hours                    ⚠ Needs checking  [On ●][⋯]│ │
│ │ The area was changed after this rule was made.                 │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ ┌────────────────────────────────────────────────────────────────┐ │
│ │ Front door footfall                          [ On ●] [ ⋯ ]     │ │
│ │ Count everyone who crosses Front door. Recorded only —          │ │
│ │ nobody is told.                                                 │ │
│ └────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────┘
```

Each card carries: name · the read-back sentence (2 lines, clamped) · camera + shape · alert type badge + severity badge **or** the "recorded only" line · a live On/Off `Switch` · last-7-days alert count · a kebab (Edit / Duplicate / Delete).

Sort: camera, then name. Filter: camera, state. Nothing else — a search box on four rules is furniture.

**Card states:** `on` · `off` · `not_switched_on` (engine off for tenant — switch disabled, tooltip) · `needs_checking` (`reviewStatus: 'review_required'`, i.e. the calibration version moved under it) · `no_readings` (this camera has sent nothing in 24h — amber, not red).

### 2.2 The editor — a `Sheet` on desktop, a `Drawer` on mobile

`sm:max-w-2xl`, right-side, scrollable body, **pinned footer band**. Not a Dialog: the operator keeps the list in view, and the sheet already degrades to a drawer on small screens with primitives that exist.

```
┌─ New rule ─────────────────────────────── ✕ ─┐
│                                               │
│  ① What are you watching?                     │
│  ② When does it count as happening?           │
│  ③ When is this rule switched on?             │
│  ④ What is it called?                         │
│  ⑤ Who gets told?                             │
│                                               │
├───────────────────────────────────────────────┤
│  WHAT THIS RULE WILL DO            (pinned)   │
│  While more than 80 people are on the Shop    │
│  floor → Store busy (Medium). 2 people get a  │
│  WhatsApp.                                    │
│  ▁▃▂▅▂▁▃  Last 7 days: 14 alerts, ~2 a day    │
├───────────────────────────────────────────────┤
│                    [ Cancel ]  [ Save rule ]  │
└───────────────────────────────────────────────┘
```

Sections ① ② ③ ④ ⑤ are always open. Each carries at most one **"More settings"** disclosure. That disclosure auto-opens, with a dot on the summary, whenever the rule holds a non-default value inside it — so an edited rule never hides what somebody changed.

No global Simple/Advanced mode toggle. That is one more concept to explain and Grafana only gets away with it because its users are engineers.

### 2.3 Before the editor: the template picker

**"+ New rule" does not open a blank form.** It opens a picker of nine named cards. This is the single decision that makes the screen survive a shopkeeper.

```
┌─ What do you want to watch for? ──────────────────────────┐
│ ┌──────────────────────┐ ┌──────────────────────┐         │
│ │ 🚪 Count people      │ │ 👥 Too many people   │         │
│ │ through a door       │ │ in an area           │         │
│ │ Records footfall.    │ │ Tells you when a      │        │
│ │ No alerts.           │ │ space gets crowded.   │        │
│ └──────────────────────┘ └──────────────────────┘         │
│ ┌──────────────────────┐ ┌──────────────────────┐         │
│ │ ⏳ Queue too long    │ │ 🚫 Someone where     │         │
│ │                      │ │ they shouldn't be    │         │
│ └──────────────────────┘ └──────────────────────┘         │
│ ┌──────────────────────┐ ┌──────────────────────┐         │
│ │ ⏱ Someone stays      │ │ 🌙 Activity when     │         │
│ │ too long             │ │ we're closed         │         │
│ └──────────────────────┘ └──────────────────────┘         │
│ ┌──────────────────────┐ ┌──────────────────────┐         │
│ │ 📈 A rush of         │ │ 🚗 Vehicle at        │         │
│ │ crossings            │ │ the barrier          │         │
│ └──────────────────────┘ └──────────────────────┘         │
│ ┌──────────────────────────────────────────────┐          │
│ │ ⚙ Something else — start from scratch        │          │
│ └──────────────────────────────────────────────┘          │
└───────────────────────────────────────────────────────────┘
```

A template pre-fills: which shapes are offered, the reading, the comparison, a starting number, the schedule, a suggested alert type, a severity, and the "when is it over" numbers. **The operator changes numbers, not structure.** "Something else" is the escape hatch that stops the catalogue from being a cage — it opens the same form with the reading picker unconstrained.

Templates map to what the contract actually supports:

| card                            | shape kind                                  | predicate                        | verb    |
| ------------------------------- | ------------------------------------------- | -------------------------------- | ------- |
| Count people through a door     | `entry_line` / `exit_line` / `passage_line` | _none — measure only_            | —       |
| Too many people in an area      | `count_zone`                                | `occupancy_count`                | WHILE   |
| Queue too long                  | `queue_zone`                                | `queue_depth`                    | WHILE   |
| Someone where they shouldn't be | `restricted_zone`                           | `presence_count ≥ 1`             | WHILE   |
| Someone stays too long          | `dwell_zone` / `restricted_zone`            | `individual_dwell`               | WHILE   |
| Activity when we're closed      | `restricted_zone`                           | `detection_confidence` + windows | WHILE   |
| A rush of crossings             | any line                                    | `line_crossing_count` + window   | WHEN    |
| Vehicle at the barrier          | `lpr_gate`                                  | `lpr_policy_outcome`             | WHEN    |
| Something else                  | any                                         | any of the seven                 | derived |

---

## 3 · Every control

### ① What are you watching?

| control  | label                     | help                                 | type                                               | default                                                    | behaviour                                                                                                                                                   |
| -------- | ------------------------- | ------------------------------------ | -------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera   | **Camera**                | —                                    | `Select`                                           | the camera open on the Drawing tab, else first with shapes | Changing it clears the shape. Cameras with no published calibration are listed and disabled with "No areas drawn yet".                                      |
| Shape    | **Area or line**          | "The shape you drew on this camera." | `Select`, grouped by kind, colour dot from the ROI | only shape matching the template, if exactly one           | Filtered to the template's geometry kind. Unnamed ROIs render as **"Unnamed area (polygon, 6 points)"** with an inline link "Name it on the Drawing tab".   |
| Reading  | **What we measure there** | —                                    | `Select`                                           | template's                                                 | Options come from `DRAWING_INTENT_MEASUREMENT_KINDS` for that shape's intent. **Hidden entirely when there is only one option**, which is most of the time. |
| Counting | **Counting: People**      | —                                    | read-only text + "Change" link                     | from the binding                                           | Opens the binding's object class inline. Says plainly: "This applies to every rule using this area."                                                        |

**Under "More settings":** _Ignore readings older than \_\_ seconds_ (`freshnessThresholdSeconds`, default 120). Help: "If the camera hasn't reported for longer than this, we say we can't tell — never that nothing is happening."

### ② When does it count as happening?

Rendered as a **sentence with controls in it**, not a stack of labelled fields.

```
While   [ more than ▾ ]  [ 80 ]   people are inside
```

- **Verb** — `While` / `When`. **Static text, derived from the reading.** The operator never picks it. Crossings and plate reads are `When`; everything else is `While`. This is the one place the research is unanimous: users who choose between them get it wrong.
- **Comparison** — `Select`: _more than · at least · fewer than · at most · exactly_ → `gt / gte / lt / lte / eq`.
- **Value** — `Input type="number"`, `min=0`, integer. Suffix unit chip: _people · seconds · crossings_.
- **Reading name** — static text from the reading choice.

Per-template extra controls:

| reading                | extra                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `line_crossing_count`  | **Direction**: _coming in · going out · either way_. **Within**: `Select` 1/5/15/30/60 minutes → `rollingIntervalSeconds`. |
| `individual_dwell`     | **At least [1] person** · **for more than [2] minutes** (minutes in, seconds stored).                                      |
| `detection_confidence` | **and we are at least [60] % sure** — slider + number, step 5, 0–100 shown, 0–1 stored. **A shopkeeper never sees 0.6.**   |
| `lpr_policy_outcome`   | **Outcome**: _allowed · not allowed · unrecognised_.                                                                       |

**"+ Add another condition"** appears under the sentence. Adding a second one reveals a two-option toggle worded **"Both must be true" / "Either one is enough"** → `all` / `any`. The words AND and OR never appear.

**Under "More settings":**

- _Only count what we're at least \_\_% sure of_ — **shown only on `individual_dwell` and `lpr_policy_outcome`**, because those are the only two predicates in the contract that carry an optional confidence floor. On the others it is not shown and it is not faked. (Recorded gap, §8.)
- _Must be true in ** of the last ** readings_ — noise immunity. **Client-side only in v1** — see §8; the field is present but disabled with "Coming soon" until the contract carries it. Actually: **omit it in v1**. A disabled control is a promise, and this one has no server field to write to.

### ③ When is this rule switched on?

| control   | label                                     | type                       | default                                                                          |
| --------- | ----------------------------------------- | -------------------------- | -------------------------------------------------------------------------------- |
| Mode      | **Always on** / **Only at certain times** | radio pair                 | Always on (template "Activity when we're closed" defaults to the second)         |
| Days      | **Days**                                  | seven toggle chips Mon–Sun | all                                                                              |
| From / To | **From** / **To**                         | two `Input type="time"`    | 20:00 / 06:00 for the after-hours template                                       |
| Timezone  | **Times are in**                          | `Select`                   | the site's timezone, resolved from the browser and shown, never silently assumed |

Overnight windows are legal. When `end < start`, show a quiet hint under the row: **"This runs overnight — 8:00pm one day to 6:00am the next."** Do not error.

Up to 32 windows (`.max(32)`), "+ Add another time" under the last one.

Help under the section heading: **"Outside these times the rule is off and nothing is recorded for it. Quiet hours for messages are set separately, on the alert type."** That sentence exists because the contract's own comment says these are two different schedules and somebody will otherwise conflate them.

### ④ What is it called?

| control    | label              | help                                                                   | type                                                                                                 | default                                                                                                            |
| ---------- | ------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Name       | **Name this rule** | "So you recognise it in the list."                                     | `Input`, max 200                                                                                     | auto-generated from template + shape: _"Shop floor too busy"_ — editable, and it is a real value not a placeholder |
| Outcome    | —                  | —                                                                      | radio pair                                                                                           | **Raise an alert** / **Just record the numbers — nobody is told**                                                  |
| Alert type | **Call it**        | "The name your team will see. Add new ones in Settings → Alert types." | `Select` of the tenant's enabled types, grouped operational/suspicious, with a search field once >12 | template's suggestion if that type exists and is in scope, else empty                                              |
| Severity   | **How serious**    | "Leave as suggested unless you know better."                           | `Select`: _Use the alert type's setting · Low · Medium · High · Critical_                            | _Use the alert type's setting_ → `severityOverride` omitted                                                        |

Choosing **"Just record the numbers"** hides Alert type, Severity, and section ⑤ entirely, and the read-back sentence ends _"…just record it. Nobody is told."_ This is `alertTypeKey` omitted — a first-class, legal, common end state, not a mistake.

**Under "More settings — when is it over?"** — three fields, and these are the anti-flood controls:

| control  | label                                                                           | default                            | maps to                    |
| -------- | ------------------------------------------------------------------------------- | ---------------------------------- | -------------------------- |
| Clear    | **It's over once it's been clear for \_\_ seconds**                             | 30 (60 for dwell, 0 for crossings) | `clearDurationSeconds`     |
| Cooldown | **Don't raise this again for \_\_ minutes afterwards**                          | 5 (15 dwell, 1 crossings)          | `cooldownSeconds`          |
| Grace    | **If the camera stops reporting, wait \_\_ seconds before treating it as over** | 60                                 | `evidenceLossGraceSeconds` |

Cooldown's help text earns its keep: **"This is what stops a busy doorway sending you a message every few seconds."**

### ⑤ Who gets told?

**Read-only.** This screen does not own recipients.

```
Store busy → WhatsApp: Priya, Sam · Email: manager@…
Only for Medium and above.
                                          [ Change in Settings → ]
```

Three states:

- recipients exist → as above.
- none → **amber**: _"Nobody is set up to receive Store busy alerts. The alert will be recorded and searchable, but no message will be sent."_ This is the most common real state — eighteen of nineteen seeded alert types ship with nobody attached — so it must be loud, and it must not block Save.
- the chosen severity is below the type's notify list → **amber**: _"Store busy only messages people for High and above. At Medium this will be recorded but not sent."_

---

## 4 · One screen, three wildly different rules

This is the whole design question. The answer is that all three are **the same sentence with different blanks**, and the form is that sentence.

### A · Counting — "how busy is my shop floor"

```
① Camera            Front camera
   Area or line     ▪ Shop floor  (polygon, 8 points)
   Counting         People                              [Change]

② While  [ more than ▾ ]  [ 80 ]  people are inside

③ ● Only at certain times
   [Mon][Tue][Wed][Thu][Fri][Sat][Sun]   From 09:00  To 21:00
   Times are in Asia/Kolkata

④ Name          Shop floor too busy
   ● Raise an alert
   Call it       Store busy
   How serious   Medium
   ▸ More settings — when is it over?  ● (clear 30s · again after 5 min)

⑤ WhatsApp: Priya, Sam. Only for Medium and above.

── WHAT THIS RULE WILL DO ─────────────────────────────────
While more than 80 people are on the Shop floor, between
9:00am and 9:00pm → Store busy (Medium). 2 people get a WhatsApp.
▁▃▂▅▂▁▃   Last 7 days: 14 alerts · about 2 a day · busiest Sat (6)
```

### B · Intrusion — "nobody should be in the yard"

```
① Camera            Yard camera
   Area or line     ▪ The yard  (polygon, 5 points)
   Counting         People                              [Change]

② While  [ at least ▾ ]  [ 1 ]  person is inside

③ ● Always on

④ Name          Someone in the yard
   ● Raise an alert
   Call it       Intruder
   How serious   Critical
   ▸ More settings — when is it over?  ● (clear 60s · again after 2 min)

⑤ WhatsApp: Control room. Email: security@… All severities.

── WHAT THIS RULE WILL DO ─────────────────────────────────
While at least 1 person is in The yard → Intruder (Critical).
2 recipients are messaged.
▁▁▁▂▁▁▁   Last 7 days: 3 alerts · about 0 a day
```

**Nothing about the form changed.** The comparison went from _more than_ to _at least_, the number from 80 to 1, the schedule from windows to always. Same four controls in ②.

### C · After-hours confidence — "tell me if anything moves in the office at night"

The owner's own example. **No count exists anywhere in this rule.**

```
① Camera            Office floor camera
   Area or line     ▪ Open plan  (polygon, 12 points)
   Counting         People                              [Change]
   Reading          How sure we are that something is happening

② While  activity is reported  and we are at least  [ 60 ] % sure
                                ├───────●──────────┤

③ ● Only at certain times
   [Mon][Tue][Wed][Thu][Fri]   From 20:00  To 06:30
   ↳ This runs overnight — 8:00pm one day to 6:30am the next.
   + Add another time         [Sat][Sun]  From 00:00  To 23:59

④ Name          Office activity out of hours
   ● Raise an alert
   Call it       after_hours_activity
   How serious   High

⑤ WhatsApp: Ravi. Only for High and above.

── WHAT THIS RULE WILL DO ─────────────────────────────────
While activity is reported on the Open plan and we are at
least 60% sure, on weeknights 8:00pm–6:30am and all weekend
→ after_hours_activity (High). 1 person gets a WhatsApp.
   We cannot show you what this would have done — this camera
   has not sent this reading yet.
```

The only structural difference: the number field became a percent slider and the comparison select disappeared, because "how sure" only ever has a floor. **That is one conditional branch in ②, not a second screen.** Sections ①, ③, ④, ⑤ and the whole preview band are byte-identical across all three.

---

## 5 · Seeing what the rule will do before saving

Three things in the pinned band, in this order.

### 5.1 The read-back sentence — instant, no server

Rebuilt on every keystroke from form state. Assembled from copy-deck fragments so it translates and reads right-to-left in Arabic.

```
{verb} {condition}{, in {shape}}{, {schedule}} → {outcome}. {recipients}.
```

The mechanism nobody notices and everybody relies on: **if the operator cannot read the sentence back and recognise their own intent, they have configured the wrong rule.** It costs nothing and catches most mistakes.

### 5.2 The backtest — the control that actually reduces false alarms

Debounced 800ms after any change. Replays this exact condition against the last 7 days of stored measurement history for this camera + shape, server-side.

```
▁▃▂▅▂▁▃   Last 7 days: 14 alerts · about 2 a day · busiest Sat (6)
```

Seven inline `<svg>` bars, one per day. No chart library.

**States** — and none of them blocks Save:

| state        | text                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loading`    | _Working out what this would have done…_                                                                                                           |
| `result`     | as above                                                                                                                                           |
| `zero`       | _This would not have raised a single alert in the last 7 days. Check the number is right._                                                         |
| `no_history` | _We cannot show you what this would have done — this camera has not sent this reading yet. The rule will still work once readings start arriving._ |
| `partial`    | _Only N days of readings available._                                                                                                               |
| `error`      | _We could not check this. The rule will still save._                                                                                               |

### 5.3 The nudge — a percentile lookup, not a model

When the result exceeds ~20/day:

> **That's about 43 a day. Most people find that too many.**
> Try **more than 95** — that would have been about 3 a day. **[Use 95]**

Computed by asking the same history what value sits at the 97th percentile. One click fills the field and re-runs the backtest.

And when the tenant already has rules:

> You already get about 30 alerts a day across 4 rules. This adds 2.

That second line exists because an operator configuring one camera physically cannot feel what forty cameras will do, and the fleet arithmetic is the one thing the product can do for them.

---

## 6 · Copy deck

Namespace **`drawingTool.rules`** — the `drawingTool` namespace already exists in **both** `i18n/messages/en.json` and `i18n/messages/ar.json`, so English and Arabic go into those two files at the same path. No new namespace, no new loader entry.

```
drawingTool.tabs.rules = "Rules"

# ── list ──────────────────────────────────────────────────────────
rules.title                        = "Rules"
rules.subtitle                     = "{total, plural, one {# rule} other {# rules}} · {on} switched on"
rules.new                          = "New rule"
rules.filterCamera                 = "Camera"
rules.filterCameraAll              = "All cameras"
rules.filterState                  = "Show"
rules.filterState.all              = "All"
rules.filterState.on               = "Switched on"
rules.filterState.off              = "Switched off"
rules.card.edit                    = "Edit"
rules.card.duplicate               = "Make a copy"
rules.card.delete                  = "Delete"
rules.card.recentAlerts            = "Last 7 days: {count, plural, one {# alert} other {# alerts}}"
rules.card.recordedOnly            = "Recorded only — nobody is told."
rules.card.never                   = "Has not raised anything yet"
rules.state.on                     = "On"
rules.state.off                    = "Off"
rules.state.needsChecking          = "Needs checking"
rules.state.needsCheckingWhy       = "The area was changed after this rule was made. Open it and check it still means what you want."
rules.state.noReadings             = "No readings"
rules.state.noReadingsWhy          = "This camera has not sent readings for this area in the last day."
rules.state.notSwitchedOn          = "Not switched on yet"

rules.engineOff.title              = "Rules are not switched on for your account yet."
rules.engineOff.body               = "You can set them up now. They start working as soon as we switch them on."

# ── first use ─────────────────────────────────────────────────────
rules.empty.title                  = "Turn a drawing into an alert"
rules.empty.body                   = "You have drawn areas on your cameras. A rule says what should happen when something occurs in one of them."
rules.empty.pick                   = "Pick what you want to watch for:"
rules.noShapes.title               = "Draw an area first"
rules.noShapes.body                = "A rule watches a shape on a camera. Draw one on the Drawing tab, then come back here."
rules.noShapes.cta                 = "Go to Drawing"
rules.noCameras.title              = "No cameras are set up yet"
rules.noCameras.body               = "Add a camera under Cameras & Sites before making a rule."

# ── template picker ───────────────────────────────────────────────
rules.templates.title              = "What do you want to watch for?"
rules.templates.subtitle           = "Pick the closest one. You can change every number afterwards."
rules.tpl.count.name               = "Count people through a door"
rules.tpl.count.desc               = "Records how many come and go. Does not alert anyone."
rules.tpl.crowd.name               = "Too many people in an area"
rules.tpl.crowd.desc               = "Tells you when a space gets crowded."
rules.tpl.queue.name               = "Queue too long"
rules.tpl.queue.desc               = "Tells you when people are waiting."
rules.tpl.intrusion.name           = "Someone where they shouldn't be"
rules.tpl.intrusion.desc           = "Tells you the moment anyone enters."
rules.tpl.dwell.name               = "Someone stays too long"
rules.tpl.dwell.desc               = "Loitering, a car left in a fire lane, a bag put down."
rules.tpl.afterHours.name          = "Activity when we're closed"
rules.tpl.afterHours.desc          = "No counting — just tells you something is moving."
rules.tpl.surge.name               = "A rush of crossings"
rules.tpl.surge.desc               = "Tells you when a lot of people pass at once."
rules.tpl.plate.name               = "Vehicle at the barrier"
rules.tpl.plate.desc               = "Tells you about a number plate you do or don't know."
rules.tpl.blank.name               = "Something else"
rules.tpl.blank.desc               = "Start from scratch and choose everything yourself."

# ── section 1 ─────────────────────────────────────────────────────
rules.form.newTitle                = "New rule"
rules.form.editTitle               = "Edit rule"
rules.s1.heading                   = "What are you watching?"
rules.s1.camera                    = "Camera"
rules.s1.cameraPlaceholder         = "Choose a camera"
rules.s1.cameraNoShapes            = "No areas drawn yet"
rules.s1.shape                     = "Area or line"
rules.s1.shapeHelp                 = "The shape you drew on this camera."
rules.s1.shapePlaceholder          = "Choose an area"
rules.s1.shapeUnnamed              = "Unnamed {kind} ({points} points)"
rules.s1.shapeNameIt               = "Give it a name on the Drawing tab"
rules.s1.shapeNoneForKind          = "No {kind} drawn on this camera yet."
rules.s1.reading                   = "What we measure there"
rules.s1.counting                  = "Counting: {objectClass}"
rules.s1.countingChange            = "Change"
rules.s1.countingShared            = "This applies to every rule using this area."
rules.s1.freshness                 = "Ignore readings older than"
rules.s1.freshnessHelp             = "If the camera hasn't reported for longer than this, we say we can't tell — never that nothing is happening."

rules.reading.occupancy            = "people are inside"
rules.reading.queue_depth          = "people are waiting"
rules.reading.line_crossing        = "crossings"
rules.reading.dwell                = "someone has been there"
rules.reading.restricted_presence  = "person is inside"
rules.reading.lpr_recognition      = "a plate is read"
rules.reading.confidence           = "activity is reported"

# ── section 2 ─────────────────────────────────────────────────────
rules.s2.heading                   = "When does it count as happening?"
rules.s2.while                     = "While"
rules.s2.when                      = "When"
rules.s2.cmp.gt                    = "more than"
rules.s2.cmp.gte                   = "at least"
rules.s2.cmp.lt                    = "fewer than"
rules.s2.cmp.lte                   = "at most"
rules.s2.cmp.eq                    = "exactly"
rules.s2.unit.people               = "people"
rules.s2.unit.seconds              = "seconds"
rules.s2.unit.minutes              = "minutes"
rules.s2.unit.crossings            = "crossings"
rules.s2.direction                 = "Direction"
rules.s2.direction.in              = "coming in"
rules.s2.direction.out             = "going out"
rules.s2.direction.either          = "either way"
rules.s2.within                    = "within"
rules.s2.dwellSubjects             = "At least {count, plural, one {# person} other {# people}}"
rules.s2.dwellFor                  = "for more than"
rules.s2.confidenceLead            = "and we are at least"
rules.s2.confidenceTail            = "% sure"
rules.s2.confidenceHelp            = "Lower means you hear about more, including things that turn out to be nothing."
rules.s2.plateOutcome              = "Outcome"
rules.s2.plateOutcome.allowed      = "a plate we allow"
rules.s2.plateOutcome.denied       = "a plate we do not allow"
rules.s2.plateOutcome.unknown      = "a plate we do not recognise"
rules.s2.addCondition              = "Add another condition"
rules.s2.removeCondition           = "Remove"
rules.s2.joinAll                   = "Both must be true"
rules.s2.joinAny                   = "Either one is enough"
rules.s2.confidenceFloor           = "Only count what we're at least {n}% sure of"

# ── section 3 ─────────────────────────────────────────────────────
rules.s3.heading                   = "When is this rule switched on?"
rules.s3.note                      = "Outside these times the rule is off and nothing is recorded for it. Quiet hours for messages are set separately, on the alert type."
rules.s3.always                    = "Always on"
rules.s3.windows                   = "Only at certain times"
rules.s3.days                      = "Days"
rules.s3.from                      = "From"
rules.s3.to                        = "To"
rules.s3.timezone                  = "Times are in"
rules.s3.overnight                 = "This runs overnight — {start} one day to {end} the next."
rules.s3.addWindow                 = "Add another time"
rules.s3.removeWindow              = "Remove this time"
rules.s3.day.mon                   = "Mon"   (…tue, wed, thu, fri, sat, sun)

# ── section 4 ─────────────────────────────────────────────────────
rules.s4.heading                   = "What is it called?"
rules.s4.name                      = "Name this rule"
rules.s4.nameHelp                  = "So you recognise it in the list."
rules.s4.outcomeAlert              = "Raise an alert"
rules.s4.outcomeRecord             = "Just record the numbers — nobody is told"
rules.s4.outcomeRecordHelp         = "The readings still feed your reports and dashboards."
rules.s4.alertType                 = "Call it"
rules.s4.alertTypeHelp             = "The name your team will see. Add new ones in Settings → Alert types."
rules.s4.alertTypePlaceholder      = "Choose an alert type"
rules.s4.alertTypeSearch           = "Search alert types"
rules.s4.alertTypeGroup.operational= "Day to day"
rules.s4.alertTypeGroup.suspicious = "Security"
rules.s4.severity                  = "How serious"
rules.s4.severityHelp              = "Leave as suggested unless you know better."
rules.s4.severityInherit           = "Use the alert type's setting ({severity})"
rules.s4.over                      = "More settings — when is it over?"
rules.s4.clear                     = "It's over once it's been clear for"
rules.s4.cooldown                  = "Don't raise this again for"
rules.s4.cooldownHelp              = "This is what stops a busy doorway sending you a message every few seconds."
rules.s4.grace                     = "If the camera stops reporting, wait"
rules.s4.graceTail                 = "before treating it as over"

# ── section 5 ─────────────────────────────────────────────────────
rules.s5.heading                   = "Who gets told?"
rules.s5.whatsapp                  = "WhatsApp: {names}"
rules.s5.email                     = "Email: {names}"
rules.s5.severities                = "Only for {severity} and above."
rules.s5.allSeverities             = "All severities."
rules.s5.change                    = "Change in Settings"
rules.s5.nobody                    = "Nobody is set up to receive {alertType} alerts. The alert will be recorded and searchable, but no message will be sent."
rules.s5.belowThreshold            = "{alertType} only messages people for {severity} and above. At {chosen} this will be recorded but not sent."

# ── preview ───────────────────────────────────────────────────────
rules.preview.heading              = "What this rule will do"
rules.preview.sentenceAlert        = "{verb} {condition}{shape}{schedule} → {alertType} ({severity})."
rules.preview.sentenceRecord       = "{verb} {condition}{shape}{schedule} — just record it. Nobody is told."
rules.preview.inShape              = " in {shape}"
rules.preview.recipients           = "{count, plural, one {# person gets} other {# people get}} a message."
rules.preview.recipientsNone       = "Nobody is messaged."
rules.preview.loading              = "Working out what this would have done…"
rules.preview.result               = "Last 7 days: {count, plural, one {# alert} other {# alerts}} · about {perDay} a day · busiest {day} ({peak})"
rules.preview.zero                 = "This would not have raised a single alert in the last 7 days. Check the number is right."
rules.preview.noHistory            = "We cannot show you what this would have done — this camera has not sent this reading yet. The rule will still work once readings start arriving."
rules.preview.partial              = "Only {days, plural, one {# day} other {# days}} of readings available."
rules.preview.error                = "We could not check this. The rule will still save."
rules.preview.tooMany              = "That's about {perDay} a day. Most people find that too many."
rules.preview.suggest              = "Try {comparison} {value} — that would have been about {perDay} a day."
rules.preview.useSuggestion        = "Use {value}"
rules.preview.fleet                = "You already get about {existing} alerts a day across {rules, plural, one {# rule} other {# rules}}. This adds {added}."
rules.preview.expand               = "What this rule will do"

# ── actions & results ─────────────────────────────────────────────
rules.save                         = "Save rule"
rules.saving                       = "Saving…"
rules.cancel                       = "Cancel"
rules.saved                        = "Rule saved. It is switched on."
rules.savedOff                     = "Rule saved. It is switched off — turn it on when you're ready."
rules.turnedOn                     = "{name} is now on."
rules.turnedOff                    = "{name} is now off."
rules.deleteConfirm.title          = "Delete this rule?"
rules.deleteConfirm.body           = "{name} will stop watching. Alerts it has already raised are kept."
rules.deleteConfirm.confirm        = "Delete rule"
rules.deleted                      = "Rule deleted."
rules.discardConfirm.title         = "Discard your changes?"
rules.discardConfirm.body          = "You have unsaved changes to this rule."
rules.discardConfirm.confirm       = "Discard"
rules.discardConfirm.keep          = "Keep editing"

# ── errors ────────────────────────────────────────────────────────
rules.err.nameRequired             = "Give this rule a name."
rules.err.nameTooLong              = "That name is too long — keep it under 200 characters."
rules.err.shapeRequired            = "Choose the area or line this rule watches."
rules.err.readingRequired          = "Choose what to measure."
rules.err.valueRequired            = "Enter a number."
rules.err.valueNotNumber           = "That needs to be a number."
rules.err.valueNegative            = "That cannot be less than zero."
rules.err.valueTooLarge            = "That is higher than we can handle. The most is {max}."
rules.err.valueZeroPresence        = "Use at least 1 — zero people would mean this is always true."
rules.err.daysRequired             = "Pick at least one day."
rules.err.timeSame                 = "The start and end times are the same."
rules.err.windowOverlap            = "Two of these times overlap. Merge them or change one."
rules.err.alertTypeRequired        = "Choose what to call this, or choose to just record the numbers."
rules.err.alertTypeUnknown         = "{key} is not set up for your account. Add it in Settings → Alert types."
rules.err.alertTypeDisabled        = "{name} is switched off. Switch it on in Settings, or pick another."
rules.err.alertTypeOutOfScope      = "{name} does not apply to this camera. Pick another, or widen it in Settings."
rules.err.shapeCannotMeasure       = "{shape} cannot measure that. Pick a different area or a different measurement."
rules.err.shapeChanged             = "{shape} was changed after this rule was made. Check the rule still means what you want."
rules.err.shapeChangedRecheck      = "Re-check"
rules.err.shapeDeleted             = "{shape} no longer exists. Pick another area, or delete this rule."
rules.err.conflict                 = "Someone else changed this rule while you had it open. Reload to see their version."
rules.err.conflictReload           = "Reload"
rules.err.forbidden                = "You no longer have permission to change rules."
rules.err.saveFailed               = "We could not save this rule. Try again."
rules.err.loadFailed               = "We could not load your rules. Try again."
rules.err.retry                    = "Try again"
rules.err.offline                  = "You are offline. Your changes are not saved yet."
rules.err.tooManyRules             = "You have reached the most rules we allow on one camera ({max})."
rules.err.tooManyConditions        = "You can have at most {max} conditions in one rule."
```

Arabic mirrors every key at the same path in `ar.json`. Two constraints the RTL pass must respect and the sentence-building code must be written for:

- **Do not concatenate the read-back sentence from ordered fragments in code.** Build it from one ICU template per shape (`preview.sentenceAlert`) with named placeholders, so Arabic can reorder verb / condition / schedule freely. A hand-joined `${verb} ${condition}` is how this reads as nonsense in Arabic.
- Number inputs stay LTR inside an RTL page (`dir="ltr"` on the input, `text-align` follows locale). Time inputs likewise.

---

## 7 · Mobile, first use, and every error state

### Mobile (< 640px)

- Editor is a `Drawer`, full height, sticky header and sticky footer. Never a Sheet.
- Section ② stops being one line and stacks: label above control, one control per row. The verb becomes a bold lead-in line — _"While…"_ — rather than an inline chip.
- Preview band collapses to a **single line with a chevron**: _"What this rule will do ⌄"_. Tapping expands it over the form. It stays reachable at all times because it sits in the sticky footer above the buttons.
- Template picker is a single-column list, not a grid.
- List cards go single-column; the On/Off switch keeps a 44px tap target; the kebab becomes a long-press action sheet.
- **No canvas.** The shape picker is a plain `Select` of names, with the ROI colour dot and a thumbnail if the calibration snapshot has one. Drawing stays desktop-only — that is already true today and this screen does not change it.

### First use

Three distinct states, and picking the wrong one is how the blank canvas kills a product:

1. **No cameras** → _"No cameras are set up yet."_ + link to Cameras & Sites.
2. **Cameras but no shapes** → _"Draw an area first."_ + button to the Drawing tab. Do not show templates the operator cannot complete.
3. **Shapes but no rules** → the **template picker rendered inline as the empty state**, not an empty box with a button. The first thing a new operator sees is nine things they might want, not a void.

### Every error state

| where       | trigger                                                       | behaviour                                                                                    |
| ----------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Field       | name empty / >200                                             | inline under the field, red, on blur and on submit                                           |
| Field       | value empty / non-numeric / negative / above schema max       | inline; Save disabled while any field error stands                                           |
| Field       | presence rule with value 0                                    | inline: _"Use at least 1 — zero people would mean this is always true."_                     |
| Section ③   | no days selected                                              | inline on the day chips                                                                      |
| Section ③   | start == end                                                  | inline; start > end is **not** an error, it shows the overnight hint                         |
| Section ③   | two windows overlap                                           | inline on the second one                                                                     |
| Section ④   | no alert type and not "record only"                           | inline                                                                                       |
| Section ④   | alert type unknown / disabled / out of scope for this camera  | three different sentences, each naming the fix. Never one generic "invalid"                  |
| Section ①   | the shape cannot produce the chosen reading                   | should be impossible by construction; if a stale form reaches it, inline + reset the reading |
| Banner      | `reviewStatus: 'review_required'` — calibration version moved | amber banner at the top of the sheet with a **Re-check** button; the rule keeps running      |
| Banner      | the shape was deleted                                         | red banner; Save disabled until another shape is picked; Delete rule offered                 |
| Banner      | engine off for this tenant                                    | grey banner on the list; the switch is disabled; **saving still works**                      |
| Toast       | 409 save conflict                                             | _"Someone else changed this rule…"_ + Reload                                                 |
| Toast       | 403 mid-session                                               | _"You no longer have permission…"_; the sheet becomes read-only rather than vanishing        |
| Toast       | 5xx / network                                                 | Save fails, form state kept, Try again                                                       |
| Preview     | backtest fails / no history / partial                         | **advisory text only, never blocks Save**                                                    |
| Section ⑤   | no recipients, or severity below the notify list              | amber, informational, **never blocks Save**                                                  |
| Sheet close | unsaved changes                                               | discard confirmation `Dialog`                                                                |
| List        | load failed                                                   | inline retry, list not replaced with a spinner forever                                       |

The rule running through all of it: **a warning about the world (no recipients, no history, engine off) is amber and never blocks. An error about the form (missing name, bad number) is red and blocks.** Blocking Save on a warning is how an operator learns to click past warnings.

---

## 8 · Deliberately out of v1, and what triggers building it

| out                                                    | why                                                                                                                                                                                           | build it when                                                                                                                                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **One rule across many cameras**                       | `DrawingRuleRevisionV2` holds exactly one `cameraId` and one `geometryId`. A multi-camera rule needs a subject + shape-role on the contract first.                                            | A customer has the same shape on more than about ten cameras. Duplicate-and-edit covers fewer than that. The car-park-with-100-bays case is what forces it.                        |
| **Rules with no drawing** (camera offline, tamper)     | Today cameras-offline reads its numbers off the alert type. Moving it here is the fix, but it needs the alert-type threshold split first.                                                     | The alert-type threshold field is split into a severity table. The shape picker's first question is already "which camera", so "the whole camera" is a new option, not a redesign. |
| **A confidence floor on occupancy / queue / presence** | Only `individual_dwell` and `lpr_policy_outcome` carry `minimumConfidence` in the contract. Showing it on the others would be a control that writes nowhere.                                  | The observation shapes carry a general confidence field. Until then this screen shows the floor on exactly the two predicates that have one, and shows nothing on the rest.        |
| **"Must be true in K of the last M readings"**         | No server field exists. A client-only version would be a lie.                                                                                                                                 | The rule condition carries a debounce. This is the cheapest false-alarm control there is, so it should be early.                                                                   |
| **"Held for N seconds"** on a threshold                | _"While the queue has been over 8 for two minutes"_ has nowhere to go — `queue_depth` is instantaneous and `individual_dwell` is about a person, not a number.                                | The predicate union gains a sustained-for wrapper. Until then the read-back sentence must not imply it.                                                                            |
| **Notification policy editing**                        | Recipients live inline on the alert type, and there is no policy object. Section ⑤ links out rather than duplicating authority.                                                               | The notification policy object exists. Then ⑤ becomes a `Select` of policies with the same read-back.                                                                              |
| **Approval / two-person review**                       | `reviewStatus` exists but no permission distinguishes an author from an approver.                                                                                                             | A customer asks, or an operator changes a rule they should not have. One new permission key, one banner, no redesign.                                                              |
| **Retiring the legacy AI Rule Criteria panel**         | It is the **only** live rule authoring in the product. The v2 engine is off three separate ways in the deployed config. Removing it first leaves customers with no way to make a rule at all. | This screen is live on a tenant, and its four templates cover the legacy panel's four intents. Then the legacy panel becomes a redirect.                                           |
| **Sequence rules** ("the same vehicle at A then B")    | Needs a stable object handle across shapes. Not in the contract.                                                                                                                              | Drive-thru timing or journey time is sold.                                                                                                                                         |
| **Density (people per m²)**                            | Needs floor calibration we do not collect, and every comparison value in the contract is a non-negative **integer** — 4.2 has nowhere to live.                                                | Comparison values accept decimals and units, and calibration is captured.                                                                                                          |

---

## The two sentences to keep

> **The form is one sentence with six blanks. Counting, intrusion and after-hours-confidence differ only in what fills the blanks — never in which controls exist.**

> **Show the operator how many alerts the rule would have raised last week, before they press Save. Nothing else on this screen moves the false-alarm rate as much.**

---

**Skipped in this design:** a global Simple/Advanced mode toggle (one "More settings" per section is self-evident and needs no explaining); a search box on the rule list (furniture under ~20 rules); a chart library for the sparkline (7 inline `<svg>` rects); a new i18n namespace and loader entry (`drawingTool` already exists in both locale files). **Add the mode toggle when a customer holds more than ~20 rules on one camera.**
