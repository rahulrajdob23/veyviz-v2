# VIP1 Product Definition (owner-supplied, 2026-08-26 — BINDING)

This is the owner's own definition of what the program must produce, recorded verbatim below
the rule. Its closing instruction is the program's framing rule: **the execution packs are
built against this complete product definition, not against a narrow Drawing-only
interpretation.** Every lane reads this FIRST — before the architecture document — because it
defines the customer-facing language, the five jobs, the vocabulary, and the ownership split
the architecture then implements. Where this narrative and the architecture document differ on
storage mechanics, `REPO_RECONCILIATION.md` §9 records the resolution.

---

# Veyviz, properly defined

Yes. I understand the product much more clearly now.

The mistake was treating **Drawing → Rule → Alert → Notification** as though that were the whole product. It is only one operational path inside a much larger product.

## Veyviz in one sentence

**Veyviz is a configurable CCTV intelligence platform that lets customers buy AI capabilities, assign them to cameras, tell the AI what each camera should observe, receive structured results from different AI services, convert those results into business events, alerts and actions, and continuously explain what is happening through analytics, searchable evidence and periodic AI-generated business reports.**

The complete product cycle is:

```text
Buy
  ↓
Configure cameras and AI features
  ↓
AI observes video
  ↓
Veyviz receives structured measurements and events
  ↓
Veyviz understands the business meaning
  ↓
Rules decide when something matters
  ↓
Incidents, alerts and notifications are created
  ↓
Historical data is analysed
  ↓
LLM explains patterns, changes and recommendations
  ↓
Customer investigates the exact evidence when needed
```

That is the product.

---

# First: “Calibration” is currently the wrong customer-facing word

What Veyviz currently calls calibration is mostly not physical calibration.

Drawing a queue area, entrance line or restricted zone is really:

> **Telling the AI where and what to observe.**

Therefore, the customer-facing feature should be called something such as:

# **Camera AI Setup**

Inside it, the customer chooses:

- Which camera
- Which AI feature
- Whether it applies to the whole camera or only part of it
- What should be measured
- What business rule should apply
- What should happen when the rule is met

The term **calibration** should be reserved for genuine physical mapping such as:

- Pixel distance to metres
- People per square metre
- Vehicle speed in km/h
- Object height
- Real-world distance

Veyviz does not need to perform those calculations itself now.

The AI service can own the physical calibration process. Veyviz should only:

1. Collect any setup information the AI service requires.
2. Send it to that AI service.
3. Store whether the provider says the camera is calibrated.
4. Store the units and calibration version returned.
5. Never display physical units unless the provider explicitly supplies them.

Therefore:

```text
No physical calibration:
42 people
Crowding level: High
Area occupancy score: 82/100
```

With provider-confirmed calibration:

```text
42 people
1.7 people per square metre
```

Veyviz must not invent the second result from the first.

---

# What Veyviz owns and what the AI service owns

## The AI service owns

- Reading the camera stream
- Running the computer-vision model
- Detecting and tracking people, vehicles, faces, plates and objects
- Applying the areas, lines or scene configuration supplied by Veyviz
- Producing counts, durations, classes, directions, identities or confidence scores
- Performing physical calibration when that AI capability requires it
- Reporting model version and processing health

## Veyviz owns

- What the customer purchased
- Which cameras have which features
- The camera and site structure
- The customer-facing setup workflow
- Whole-camera, area, line, corridor and asset configuration
- The instructions sent to the AI service
- The exact output format the AI service must return
- Historical data storage
- Business rules
- Incident tracking
- Alert naming
- Notification recipients and delivery
- Dashboards
- Analytics and comparisons
- Reports
- LLM summaries
- Search and investigation
- Billing, entitlements and audit

This separation allows Veyviz to change AI vendors or models later without rebuilding the entire product.

As long as every AI service returns data in the **Veyviz standard format**, the rest of the application continues working.

---

# The five jobs of Veyviz

The product can be understood through five simple verbs.

## 1. Configure

The customer tells Veyviz:

> “Use this camera for queue monitoring.”
> “Monitor the complete view.”

or:

> “Only monitor this checkout queue area.”

or:

> “Count people crossing this entrance line.”

Veyviz converts those answers into an AI configuration and sends it to the appropriate AI service.

## 2. Observe

The AI service returns structured information such as:

```text
Camera: Checkout Camera 2
Area: Checkout Queue
People waiting: 11
Estimated average wait: 3 minutes 10 seconds
Longest current wait: 5 minutes 4 seconds
Measurement available: Yes
Confidence: 91%
Time: 6:08 PM
```

That is an **observation**.

It is not automatically an alert.

## 3. Understand

Veyviz adds the customer’s business context:

```text
Tenant: ABC Supermarket
Site: Kochi Branch
Floor: Ground Floor
Business area: Checkout
Camera: Checkout Camera 2
AI feature: Queue Monitoring
```

Now it is no longer meaningless machine output.

It becomes a business fact:

> “There were 11 people waiting at the Kochi checkout queue at 6:08 PM.”

## 4. Act

A customer rule may say:

> “When more than 10 people remain in the queue for at least two minutes, create an incident.”

Veyviz then creates one continuing incident:

```text
Checkout Queue Too Long
Opened: 6:07 PM
Current queue: 11 people
Current estimated wait: 3m 10s
Duration: 1m 42s
Severity: High
```

It does **not** create a new alert every second.

The Alert Type gives the incident its business name:

> **Checkout Queue Too Long**

The recipient setup decides who should know:

```text
Store Operations Group
Minimum severity: High
Store Manager:
WhatsApp + mobile push
Duty Supervisor:
Mobile push
Regional Manager:
Email
```

## 5. Learn

Veyviz continuously studies historical data:

- Hourly
- Daily
- Weekly
- Monthly

It identifies:

- Peak times
- Repeated problems
- Deviations from normal behaviour
- Correlated changes
- Long-term trends
- Camera-health effects
- Differences between locations
- Potential business improvements

The LLM converts that analysis into a human-readable story.

---

# A complete customer story

A supermarket purchases **People Intelligence** for four cameras.

## Entrance camera

The customer selects:

```text
Feature: Footfall
Scope: Entrance line
Measure:
- People entering
- People leaving
- Net occupancy contribution
```

No alert rule is necessary.

The data is used for reports and occupancy analytics.

## Checkout camera

The customer selects:

```text
Feature: Queue Monitoring
Scope: Drawn checkout queue area
Measure:
- Queue depth
- Average wait estimate
- Longest wait
```

The customer creates a rule:

> “While more than 10 people are waiting for at least two minutes.”

They select the Alert Type:

> “Checkout Queue Too Long.”

## Sales-floor camera

The customer selects:

```text
Feature: Occupancy and Heatmap
Scope: Complete camera view
Measure:
- Current people count
- Position distribution
- Dwell distribution
```

No area needs to be drawn.

## Rear-door camera

The customer selects:

```text
Feature: After-hours activity
Scope: Complete camera view
Active time: 10 PM–7 AM
Measure:
- Activity confidence
- Person presence
```

A rule creates:

> “Rear Door After-Hours Activity.”

The customer did not need to understand models, tracking, Redis, schemas or rule revisions. They answered understandable business questions.

---

# The vocabulary Veyviz should permanently use

| Product term           | What it means to a customer                                            |
| ---------------------- | ---------------------------------------------------------------------- |
| **Package**            | A commercial bundle such as People Intelligence or Safety Intelligence |
| **Feature**            | One capability such as Queue Monitoring or LPR                         |
| **Camera assignment**  | Which feature runs on which camera                                     |
| **Scope**              | Whole camera, area, line, corridor, path, asset or excluded area       |
| **Observation**        | Something the AI measured or recognised                                |
| **Rule**               | When an observation becomes important                                  |
| **Incident**           | One continuing business situation                                      |
| **Alert Type**         | The customer’s name for that situation                                 |
| **Recipient Group**    | The people who should know                                             |
| **Channel Preference** | How each person wants to receive notifications                         |
| **Finding**            | A pattern discovered from historical data                              |
| **Report**             | The customer-facing business explanation                               |

The UI must avoid exposing terms such as:

- `measurementBindingId`
- `geometryRevisionId`
- `predicate`
- `payloadHash`
- `ruleEpisode`

Those can exist internally. They should never become the customer’s burden.

---

# Every AI feature should be defined as a reusable “Feature Recipe”

Instead of independently coding each of your eleven packages, Veyviz should maintain a **Feature Recipe** for every capability.

A Feature Recipe defines:

1. What the customer calls the feature.
2. Which AI capability is required.
3. Which camera arrangements are suitable.
4. Which scopes are allowed.
5. What configuration the AI service needs.
6. What structured results it must return.
7. Which rules are available.
8. Which analytics should be generated.
9. Which report questions it can answer.
10. What evidence is required.
11. How it is priced.

For example:

## Queue Monitoring Recipe

```text
Package:
People Intelligence
Allowed scopes:
- Whole camera
- Queue area
- Queue corridor
AI requirement:
Person detection and tracking
AI returns:
- Current queue count
- Estimated average wait
- Longest wait
- Measurement quality
- Confidence
- Data freshness
Available rules:
- Queue above N people
- Wait above N minutes
- Queue remained above N for N minutes
Analytics:
- Average queue
- Maximum queue
- Peak queue periods
- Wait-time distribution
- Service-level compliance
- Repeated problem periods
Reporting:
- When queues were worst
- Whether footfall increases preceded queue increases
- Which periods may require additional staffing
Billing unit:
Per camera
```

The same structure can define:

- LPR
- PPE
- Camera Health
- Illegal Parking
- Face Watchlist
- Fire and Smoke
- Perimeter Intrusion
- Heatmaps
- Vehicle Analytics
- Future Retail Analytics

This makes the product expandable without redesigning the complete architecture for every new feature.

---

# The customer-facing application

The full product should have these connected experiences.

## 1. Plans and AI Features

The customer sees:

- Available packages
- Included features
- Camera quantity
- Retention
- Report frequency
- Add-ons
- Exact price

They select what they need and pay.

## 2. Cameras and Readiness

The customer sees every camera and what it can support:

```text
Entrance Camera
Footfall: Ready
Face Attendance: Setup required
LPR: Not suitable
Camera Health: Ready
```

Payment gives the customer permission to use the feature.

It does not prove the camera can support it.

## 3. Camera AI Setup

The setup asks:

```text
What do you want this camera to do?
Where should it apply?
What should the AI return?
```

Scope choices:

- Entire camera
- Draw an area
- Draw a line
- Create a corridor
- Mark an asset or parking bay
- Exclude an area

## 4. Rules

The user creates rules as sentences:

> “While more than 12 people are in Checkout Queue for at least two minutes.”

> “When a vehicle remains in Fire Lane for more than five minutes.”

> “When activity is detected in Rear Yard after 10 PM.”

## 5. Alert and Notification Setup

The customer selects:

- What the incident is called
- How severity is calculated
- Which recipient groups should know
- The minimum severity for each group
- Each person’s preferred channels
- Quiet hours, where appropriate
- Escalation behaviour

## 6. Live Operations and Alerts

The customer sees:

- Current measurements
- Active incidents
- Camera health
- Evidence
- Acknowledgements
- Resolution status

## 7. Analytics

The customer sees business questions, not technical metrics:

- When are we busiest?
- How long do customers wait?
- Which entrances are most used?
- Which areas receive little traffic?
- When do safety violations occur?
- Which cameras are producing unreliable data?

## 8. Reports and AI Briefings

The customer receives:

- Daily operational briefing
- Weekly performance report
- Monthly management summary
- Exception reports
- Location comparisons
- Recommendations

## 9. Search and Investigation

The customer can search:

> “Show all after-hours rear-yard incidents last month.”

> “Why was the checkout queue marked critical on Tuesday?”

> “Find vehicle KL-07-AB-1234.”

> “Show the journey of this vehicle across the site.”

---

# The data must be prepared for human explanation

The LLM must not receive cryptic records such as:

```text
metric_key: queue_wait_p95
scope_ref: geo_81
value: 248
```

Veyviz needs a **Business Meaning Layer** that converts machine facts into complete human-ready facts:

```text
Site:
Kochi Supermarket
Business area:
Checkout Queue
Metric:
Estimated customer waiting time
Value:
4 minutes 8 seconds
Normal value for this period:
2 minutes 5 seconds
Change:
98% above normal
Data coverage:
99%
Camera condition:
Healthy
Period:
Tuesday, 5:30 PM–7:00 PM
Related events:
3 queue incidents
Evidence:
Incident IDs and video references
```

This structured fact package is what the LLM should read.

The LLM should not be responsible for guessing:

- What the metric means
- What the unit is
- Which camera it came from
- Whether data was missing
- Whether the number is abnormal
- Whether the camera was healthy

The backend decides those things.

The LLM explains them.

---

# How interval analysis and cumulative LLM summaries should work

Your idea is correct, with one important safety correction.

## Step 1: Store detailed observations

For example, every few seconds:

```text
Queue count: 11
Estimated wait: 190 seconds
Camera healthy: Yes
```

## Step 2: Produce interval summaries

Veyviz calculates:

### Minute level

- Average
- Maximum
- Minimum
- Sample coverage
- Data quality

### Hourly level

- Peak values
- Time above target
- Number of incidents
- Comparison with recent equivalent hours

### Daily level

- Total footfall
- Peak period
- Queue performance
- Safety incidents
- Camera coverage
- Major deviations

### Weekly and monthly level

- Repeated patterns
- Trend direction
- Location comparison
- Behaviour changes
- Long-term exceptions
- Operational recommendations

## Step 3: Run data exploration before the LLM

The non-LLM analytics system identifies:

- A meaningful increase or decrease
- Repeated time patterns
- Unusual deviations
- Relationships between metrics
- Data-quality problems
- Configuration or camera changes
- Possible causes worth investigating

For example:

```text
Finding:
Queue wait repeatedly rises 10–15 minutes after entrance footfall increases.
Occurrences:
6 of the last 8 Tuesdays.
Data coverage:
97%.
Confidence:
Moderate.
Alternative explanation:
Two checkout counters were closed during four of those periods.
```

## Step 4: Give the LLM an evidence package

The LLM receives:

- Calculated facts
- Detected findings
- Baselines
- Comparisons
- Data coverage
- Related incidents
- Evidence references
- Previous unresolved findings
- Previous approved summaries

## Step 5: Generate a human report

> Footfall was 18% above the normal Tuesday level between 5:30 PM and 7:00 PM. Queue wait rose from the usual 2.1 minutes to 5.8 minutes approximately twelve minutes later. All relevant cameras remained healthy. Consider scheduling one additional checkout operator during this period.

## Step 6: Store the generated summary

The saved summary must contain:

- Time period
- Facts used
- Incident references
- Data version
- LLM model version
- Generated text
- Human edits, if any
- Previous summaries referenced

---

# Should the LLM fetch its own previous summaries?

**Yes, but previous summaries must be treated as memory—not as truth.**

A monthly report should not merely summarize four weekly summaries. That causes errors to accumulate.

The correct process is:

```text
Fresh monthly data
+ freshly calculated monthly findings
+ previous summaries for continuity
+ unresolved recommendations from previous periods
= new monthly report
```

Every current number must be recalculated from the actual data.

Previous summaries help the LLM understand:

- What problems were previously identified
- Which recommendations were made
- Whether they were resolved
- Whether a pattern is continuing
- What changed after a customer action

Example:

### Previous weekly summary

> Checkout congestion repeatedly occurred on Tuesday evenings.

### New weekly data

> The customer added one cashier.

### New report

> After the staffing change, average Tuesday queue wait fell from 5.8 minutes to 3.1 minutes. It remains above the two-minute target but has improved by 47%.

That is genuinely useful cumulative intelligence.

---

# LLM and non-LLM responsibilities

## The product must work without the LLM

Without an LLM, Veyviz must still provide:

- Accurate dashboards
- Metrics
- Charts
- Alerts
- Evidence
- Search filters
- Reports with calculated numbers
- Incident timelines

## The LLM adds

- Plain-language explanation
- Cross-metric interpretation
- Summarisation
- Prior-period continuity
- Recommendations
- Natural-language search assistance

## The LLM must not

- Create measurements
- Decide whether the AI detected something
- Invent missing values
- Automatically change rules
- Send critical real-time alerts
- Claim causation without evidence
- Hide poor data quality

Critical alert wording should be deterministic:

> “Checkout Queue Too Long — 14 people waiting for 3 minutes at Kochi Branch.”

The LLM is for analysis and explanation, not for creating emergency facts.

---

# How deviations and learned business rules should work

Veyviz should support two forms of rules.

## Fixed customer rules

> Queue above 12 people.

> Vehicle parked for over 10 minutes.

> Activity after 10 PM.

## Learned baseline findings

> Queue depth is 80% higher than normal for this time.

> Footfall is unusually low compared with recent Fridays.

> Rear-door activity has increased for three consecutive weeks.

The system should initially present learned findings as:

> **Suggested insight**

or:

> **Suggested rule**

It should not silently create or alter operational rules.

The customer or authorized administrator approves the change.

---

# Camera health is part of every business result

Veyviz must never report:

> “Footfall fell by 40%.”

when the true reason is:

> “The entrance camera was degraded for four hours.”

Every aggregate and report must include:

- Data coverage
- Camera-health status
- Missing periods
- Model changes
- Camera-position changes
- Configuration changes

When a camera moves or an AI model changes, Veyviz must record that change so comparisons before and after it are interpreted correctly.

---

# The current system and the future product are two parallel workstreams

## Workstream A: repair the current live chain

The current web setup still uses the older `ai-rule-criteria` API instead of the newer geometry, measurement-binding and drawing-rule APIs.

The newer routes already exist, but they are not yet the working customer interface.

The immediate corrections are:

### 1. Fix V1 rule replacement

Currently the old active revision can be deactivated before the new revision is safely created. That must become one transaction so failure leaves the old rule active.

### 2. Store measurements even when a rule is outside its schedule

The current V1 path can reject the measurement before Analytics stores it. The corrected behaviour is:

```text
Store valid measurement always
Evaluate rule only during its active schedule
```

### 3. Correct mixed Alert Type thresholds

The current generic thresholds are capped at 100 even though they are being used for seconds, people and percentages.

Trigger values must move to rules.

Severity should use properly named, unit-aware grading profiles.

### 4. Prevent alert storms

One continuing business problem must produce one incident episode, not one alert per AI sample.

### 5. Unify notification logic

Email, WhatsApp and push must follow the same recipient and severity decision.

### 6. Never notify without an incident record

Every message must be traceable back to:

- The observation
- The rule or trusted AI decision
- The incident
- The alert
- The recipient decision
- The delivery result

## Workstream B: build the complete product foundation

This includes:

- Feature Recipes
- Self-service packages and camera assignments
- AI-provider configuration adapters
- Standard observation format
- New Camera AI Setup experience
- Universal rule and incident engine
- Historical analytics
- Data exploration
- LLM briefings
- Search and investigation
- Commercial plans and payment
- Runtime entitlements

The V2 flags are currently safely disabled by default, so this can continue in staging without exposing unfinished behaviour to production.

---

# The build order in human terms

## Stage 1 — Protect what already works

- Fix unsafe rule replacement
- Stop schedules from discarding analytics
- Repair threshold units
- Stop repeated alerts
- Preserve current customer behaviour

## Stage 2 — Establish one language for every AI feature

- Feature Recipes
- Standard scope types
- Standard AI output format
- Standard business labels and units
- Standard data-quality rules

## Stage 3 — Build the new Camera AI Setup

- Buy feature
- Assign camera
- Choose whole scene or drawing
- Configure AI
- Test result
- Create rule
- Choose Alert Type
- Choose recipients

## Stage 4 — Complete the measurement and incident foundation

- Durable observations
- Replay protection
- Current state
- History
- Rules
- Episodes
- Alerts
- Notifications

## Stage 5 — Build business analytics

- Minute/hour/day/week/month summaries
- Comparisons
- Anomaly detection
- Correlations
- Camera-health coverage
- Multi-site analysis

## Stage 6 — Add the LLM intelligence layer

- Evidence packages
- Daily briefings
- Weekly reports
- Monthly executive summaries
- Previous-summary continuity
- Natural-language investigation

## Stage 7 — Complete self-service commerce

- Real plan catalogue
- Package versions
- Per-camera pricing
- Payments
- Entitlements
- Upgrade/downgrade
- Suspension and reactivation
- Customer-visible provisioning progress

---

# The final product definition

Veyviz is not merely:

- CCTV AI
- A drawing tool
- An alerts screen
- A reporting dashboard
- An LLM wrapper

It is the system between the cameras, AI services and the customer’s business:

```text
Customer intention
        ↓
Camera and AI configuration
        ↓
Structured visual observations
        ↓
Business meaning
        ↓
Rules and incidents
        ↓
Alerts and human response
        ↓
Historical intelligence
        ↓
LLM explanation and recommendations
        ↓
Searchable evidence and continuous improvement
```

The simplest way to describe Veyviz to a customer is:

> **Veyviz tells your existing cameras what to watch, converts what they see into business information, alerts the right people when action is needed, and explains what is changing in your operations over time.**

The next execution packs should be built against this complete product definition—not against a narrow Drawing-only interpretation.
