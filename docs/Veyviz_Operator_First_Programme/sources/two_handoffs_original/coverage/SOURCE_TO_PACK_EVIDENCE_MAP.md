# Complete source-to-pack evidence map

Original wording is retained for every nonempty paragraph/table row (Word) and nonempty line (Markdown). All implementation evidence is NOT_EXECUTED. Source unit counts include headings/context/code, not a claimed count of separate product requirements.

| Source ID | Original section | Pack owner(s) | Allocation | Original text | Execution evidence |
| --- | --- | --- | --- | --- | --- |
| EDGE-P0001 | Front matter | E12 | document context / governing control | Veyviz Edge AI Integration Engineering Handoff | NOT_EXECUTED |
| EDGE-P0002 | Front matter | E12 | document context / governing control | Required Veyviz changes from the Edge AI Product API UI Ownership and Data Contract | NOT_EXECUTED |
| EDGE-P0003 | Front matter | E12 | document context / governing control | Purpose | NOT_EXECUTED |
| EDGE-P0004 | Front matter | E12 | document context / governing control | Turn the external Edge AI contract into buildable Veyviz requirements. This handoff separates what works today, what Veyviz must change, what the AI vendor must prove, and what Veyviz must refuse. | NOT_EXECUTED |
| EDGE-P0005 | Front matter | E12 | document context / governing control | Decision | NOT_EXECUTED |
| EDGE-P0006 | Front matter | E12 | document context / governing control | Keep the current AI alert and evidence upload path. Build the missing Veyviz records, review flow, report fact flow, screens, safety checks, and rollout tests around it. Do not copy the vendor's proposed database layout or accept local AI experiments as customer truth. | NOT_EXECUTED |
| EDGE-P0007 | Front matter | E12 | document context / governing control | Status | NOT_EXECUTED |
| EDGE-P0008 | Front matter | E12 | document context / governing control | Engineering handoff only. No deployment, cloud change, or vendor activation is authorised by this document. | NOT_EXECUTED |
| EDGE-P0009 | What engineering should build | E12 | document context / governing control | What engineering should build | NOT_EXECUTED |
| EDGE-T01-R01 | What engineering should build | E12 | table header | Priority \| Build \| Why | NOT_EXECUTED |
| EDGE-T01-R02 | What engineering should build | E01, E02 | cross-cutting requirement | P0 \| Locked source event and retry protection \| One real camera finding must create one Veyviz event even when many AI services retry asynchronously. | NOT_EXECUTED |
| EDGE-T01-R03 | What engineering should build | E03, E10 | cross-cutting requirement | P0 \| Picture review intake and alert detail section \| Veyviz currently cannot accept, save, or show a picture-review result separately from the base alert. | NOT_EXECUTED |
| EDGE-T01-R04 | What engineering should build | E09, D05 | cross-cutting requirement | P0 \| Report fact snapshot and source check \| Writing AI must receive checked Veyviz facts, not query cameras or write unsupported claims. | NOT_EXECUTED |
| EDGE-T01-R05 | What engineering should build | E04, E08 | cross-cutting requirement | P0 \| Safe alert lifecycle and notification link \| Every customer message must point to a saved alert and every action must be visible later. | NOT_EXECUTED |
| EDGE-T01-R06 | What engineering should build | E05, E06, E07, E10 | cross-cutting requirement | P1 \| Applied setup, health history, analytics quality, evidence lifecycle \| Customer needs to know whether AI is configured, working, complete, and safe to trust. | NOT_EXECUTED |
| EDGE-T01-R07 | What engineering should build | E12 | cross-cutting requirement | P1 \| Migration, replay, wrong-customer, and outage tests \| The contract requires proof before more cameras or publishers are enabled. | NOT_EXECUTED |
| EDGE-P0011 | Contents | E12 | document context / governing control | Contents | NOT_EXECUTED |
| EDGE-P0012 | Contents | E12 | document context / governing control | Product story and direct answers | NOT_EXECUTED |
| EDGE-P0013 | Contents | E12 | document context / governing control | Current Veyviz position | NOT_EXECUTED |
| EDGE-P0014 | Contents | E12 | document context / governing control | Engineering requirements | NOT_EXECUTED |
| EDGE-P0015 | Contents | E12 | document context / governing control | Large enterprise association rules | NOT_EXECUTED |
| EDGE-P0016 | Contents | E12 | document context / governing control | Report-writing flow | NOT_EXECUTED |
| EDGE-P0017 | Contents | E12 | document context / governing control | Screen requirements | NOT_EXECUTED |
| EDGE-P0018 | Contents | E12 | document context / governing control | External AI input contracts | NOT_EXECUTED |
| EDGE-P0019 | Contents | E12 | document context / governing control | Pseudocode | NOT_EXECUTED |
| EDGE-P0020 | Contents | E12 | document context / governing control | Security retention failure and migration requirements | NOT_EXECUTED |
| EDGE-P0021 | Contents | E12 | document context / governing control | Contract traceability and engineering checklist | NOT_EXECUTED |
| EDGE-P0023 | 1 Product story and direct answers | E01, E03, E09 | product story | 1 Product story and direct answers | NOT_EXECUTED |
| EDGE-P0024 | 1 Product story and direct answers | E01, E03, E09 | product story | The contract describes three moments in one customer journey. | NOT_EXECUTED |
| EDGE-T02-R01 | 1 Product story and direct answers | E12 | table header | Moment \| Question answered \| When \| Where customer looks | NOT_EXECUTED |
| EDGE-T02-R02 | 1 Product story and direct answers | E01, E08 | cross-cutting requirement | Immediate alert \| Did something important happen? \| Seconds \| Alerts tab and WhatsApp or email | NOT_EXECUTED |
| EDGE-T02-R03 | 1 Product story and direct answers | E03 | cross-cutting requirement | Picture review \| Does this selected image support the alert? \| Seconds after alert \| Inside the same alert detail | NOT_EXECUTED |
| EDGE-T02-R04 | 1 Product story and direct answers | E09 | cross-cutting requirement | Report \| What happened across a time period and how complete is the data? \| Hourly daily weekly or manual request \| Reports tab and report email | NOT_EXECUTED |
| EDGE-P0026 | 1 Product story and direct answers | E01, E03, E09 | product story | Picture-review AI looks at one image from one alert. Report-writing AI looks at a saved Veyviz fact package for many alerts, cameras, and health records. The report writer never sends immediate alerts. The picture reviewer never becomes the long-term report source. | NOT_EXECUTED |
| EDGE-P0027 | 1 Product story and direct answers | E01, E03, E09 | product story | Camera 4 detects possible fall at 10:02 | NOT_EXECUTED |
| EDGE-P0028 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0029 | 1 Product story and direct answers | E01, E03, E09 | product story |         v | NOT_EXECUTED |
| EDGE-P0030 | 1 Product story and direct answers | E01, E03, E09 | product story | Veyviz saves Event 781 and creates alert now | NOT_EXECUTED |
| EDGE-P0031 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0032 | 1 Product story and direct answers | E01, E03, E09 | product story |         +--> sends WhatsApp or email now | NOT_EXECUTED |
| EDGE-P0033 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0034 | 1 Product story and direct answers | E01, E03, E09 | product story |         +--> picture-review AI returns result for Event 781 | NOT_EXECUTED |
| EDGE-P0035 | 1 Product story and direct answers | E01, E03, E09 | product story |         \|       Veyviz adds it inside same alert | NOT_EXECUTED |
| EDGE-P0036 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0037 | 1 Product story and direct answers | E01, E03, E09 | product story |         v | NOT_EXECUTED |
| EDGE-P0038 | 1 Product story and direct answers | E01, E03, E09 | product story | At 18:00 Veyviz collects accepted Event 781 plus all other saved facts | NOT_EXECUTED |
| EDGE-P0039 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0040 | 1 Product story and direct answers | E01, E03, E09 | product story |         v | NOT_EXECUTED |
| EDGE-P0041 | 1 Product story and direct answers | E01, E03, E09 | product story | Veyviz sends a limited fact package to report-writing AI | NOT_EXECUTED |
| EDGE-P0042 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0043 | 1 Product story and direct answers | E01, E03, E09 | product story |         v | NOT_EXECUTED |
| EDGE-P0044 | 1 Product story and direct answers | E01, E03, E09 | product story | Veyviz checks returned summary against the same fact package | NOT_EXECUTED |
| EDGE-P0045 | 1 Product story and direct answers | E01, E03, E09 | product story |         \| | NOT_EXECUTED |
| EDGE-P0046 | 1 Product story and direct answers | E01, E03, E09 | product story |         v | NOT_EXECUTED |
| EDGE-P0047 | 1 Product story and direct answers | E01, E03, E09 | product story | Customer opens Daily Report | NOT_EXECUTED |
| EDGE-P0048 | 1 Product story and direct answers | E01, E03, E09 | product story | Direct answers | NOT_EXECUTED |
| EDGE-T03-R01 | 1 Product story and direct answers | E12 | table header | Question \| Answer | NOT_EXECUTED |
| EDGE-T03-R02 | 1 Product story and direct answers | E03 | cross-cutting requirement | Does Veyviz already accept picture-review AI results? \| No. Current alert intake can carry generic extra information, but Veyviz has no defined picture-review result, separate saved review, or screen section. | NOT_EXECUTED |
| EDGE-T03-R03 | 1 Product story and direct answers | E09, D05 | cross-cutting requirement | Does Veyviz already send trusted report facts to writing AI? \| Partly. Current report code can send calculated values to an optional writing provider. It does not yet create the contract-required fixed fact package and source check. Current report sources also have a known empty-data problem. | NOT_EXECUTED |
| EDGE-T03-R04 | 1 Product story and direct answers | E01, E11, E12 | cross-cutting requirement | Does AI service keep every event? \| No under the contract. AI keeps only a small temporary retry list and limited local audit. Veyviz keeps long-term customer history. | NOT_EXECUTED |
| EDGE-T03-R05 | 1 Product story and direct answers | E03 | cross-cutting requirement | Can VLM replace camera AI alert? \| No. Base safety alert remains when picture review rejects, times out, or is unavailable. | NOT_EXECUTED |
| EDGE-T03-R06 | 1 Product story and direct answers | E09, E08 | cross-cutting requirement | Can writing AI create alert or message customer? \| No. It may write a report summary from saved facts only. | NOT_EXECUTED |
| EDGE-P0050 | 2 Current Veyviz position | E12 | document context / governing control | 2 Current Veyviz position | NOT_EXECUTED |
| EDGE-T04-R01 | 2 Current Veyviz position | E12 | table header | Area \| Current Veyviz position \| Contract gap | NOT_EXECUTED |
| EDGE-T04-R02 | 2 Current Veyviz position | E01, E02, E05 | cross-cutting requirement | Base alert and evidence \| Secure alert upload permission, media upload, and alert intake exist. \| Needs immutable source event, digest conflict handling, evidence lifecycle, and full replay outcome. | NOT_EXECUTED |
| EDGE-T04-R03 | 2 Current Veyviz position | E04, E10 | cross-cutting requirement | Alert storage and screen \| Alert record, dedupe key, acknowledgement, alerts list, detail panel, evidence preview, and notification delivery view exist. \| No full transition history, incident grouping, source event view, or picture-review section. | NOT_EXECUTED |
| EDGE-T04-R04 | 2 Current Veyviz position | E03 | cross-cutting requirement | Picture review \| No VLM implementation found in Veyviz services, web app, or shared contracts. \| Entire customer-safe review lane is missing. | NOT_EXECUTED |
| EDGE-T04-R05 | 2 Current Veyviz position | E09, D05 | cross-cutting requirement | Reports and writing AI \| Optional writing provider exists and report text is inserted into generated report. \| Default off. No source-fact seal or check. Report source collections have no writers, so values can be false zero. | NOT_EXECUTED |
| EDGE-T04-R06 | 2 Current Veyviz position | E06, E07 | cross-cutting requirement | Configuration \| Drawing and AI rule setup exists. Some newer revision routes exist. \| Customer flow does not show desired versus actually applied setup. Current schedule validation can discard measurements. | NOT_EXECUTED |
| EDGE-T04-R07 | 2 Current Veyviz position | E07, E10 | cross-cutting requirement | Health and analytics \| Heartbeats and narrow perimeter analytics exist. \| No complete AI estate view, health history, completeness watermarks, or broad event record. | NOT_EXECUTED |
| EDGE-P0052 | 3 Engineering requirements | E12 | document context / governing control | 3 Engineering requirements | NOT_EXECUTED |
| EDGE-P0053 | 3 Engineering requirements | E12 | document context / governing control | Requirements below are Veyviz work. The external AI vendor must supply matching contracts, test fixtures, and failure proof. "Must" means required before enabling that lane for customers. | NOT_EXECUTED |
| EDGE-P0054 | 3 Engineering requirements | E01 | primary requirement | R1 Permanent source event for every accepted AI finding | NOT_EXECUTED |
| EDGE-P0055 | 3 Engineering requirements | E01 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0056 | 3 Engineering requirements | E01 | primary requirement | Give every accepted AI finding a permanent Veyviz case file. The first statement from AI remains unchanged. Team actions and later AI reviews attach to it. | NOT_EXECUTED |
| EDGE-P0057 | 3 Engineering requirements | E01 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0058 | 3 Engineering requirements | E01 | primary requirement | Event 781 says "possible fall, Camera 4, Aisle B, 10:02." Ravi acknowledges at 10:04. Ravi's action is added to history; Event 781 remains unchanged. | NOT_EXECUTED |
| EDGE-P0059 | 3 Engineering requirements | E01 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0060 | 3 Engineering requirements | E01 | primary requirement | Alerts tab. Clicking an alert opens a detail panel with "What camera AI found" above "What your team did." | NOT_EXECUTED |
| EDGE-P0061 | 3 Engineering requirements | E01 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T05-R01 | 3 Engineering requirements | E01 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T05-R02 | 3 Engineering requirements | E01 | primary requirement | event number \| Public number supplied by AI and used in every retry and link | NOT_EXECUTED |
| EDGE-T05-R03 | 3 Engineering requirements | E01 | primary requirement | publisher \| Which approved AI service sent it | NOT_EXECUTED |
| EDGE-T05-R04 | 3 Engineering requirements | E01 | primary requirement | customer and camera \| Who owns it and where it happened | NOT_EXECUTED |
| EDGE-T05-R05 | 3 Engineering requirements | E01 | primary requirement | event time and received time \| When camera saw it and when Veyviz received it | NOT_EXECUTED |
| EDGE-T05-R06 | 3 Engineering requirements | E01 | primary requirement | original finding \| Original type, severity suggestion, rule, values, and safe source description | NOT_EXECUTED |
| EDGE-T05-R07 | 3 Engineering requirements | E01 | primary requirement | lineage \| Camera setup, area, rule, and model versions active at event time | NOT_EXECUTED |
| EDGE-T05-R08 | 3 Engineering requirements | E01 | primary requirement | body seal \| Fingerprints exact incoming content so changed retry is detected | NOT_EXECUTED |
| EDGE-P0063 | 3 Engineering requirements | E01 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0064 | 3 Engineering requirements | E01 | primary requirement | Create one source-event record separate from the customer alert record. Never update source-event content after acceptance. Store later changes as new action or review records. Preserve the current public alert route while it writes this record. | NOT_EXECUTED |
| EDGE-P0065 | 3 Engineering requirements | E01 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0066 | 3 Engineering requirements | E01 | primary requirement | Current input accepts an alert plus generic metadata. Current alert storage keeps a generic payload, one status, and optional acknowledgement. No separate permanent source-event record exists. | NOT_EXECUTED |
| EDGE-P0067 | 3 Engineering requirements | E02 | primary requirement | R2 One event once across many cameras and AI services | NOT_EXECUTED |
| EDGE-P0068 | 3 Engineering requirements | E02 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0069 | 3 Engineering requirements | E02 | primary requirement | Large sites need a matching rule. Veyviz must know which exact camera finding every later message belongs to. Never match by camera name or time alone. | NOT_EXECUTED |
| EDGE-P0070 | 3 Engineering requirements | E02 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0071 | 3 Engineering requirements | E02 | primary requirement | Mall has 800 cameras and three AI services. Detection service sends Event 781 for Camera C4. Picture-review service sends Review 92 for Event 781. Event 781 is retried twice. Veyviz creates one alert and attaches Review 92 to it. | NOT_EXECUTED |
| EDGE-P0072 | 3 Engineering requirements | E02 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0073 | 3 Engineering requirements | E02 | primary requirement | Customer sees one alert for Camera C4. Customer never sees duplicate alerts because network retries occurred. | NOT_EXECUTED |
| EDGE-P0074 | 3 Engineering requirements | E02 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T06-R01 | 3 Engineering requirements | E02 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T06-R02 | 3 Engineering requirements | E02 | primary requirement | customer identity \| Taken from approved machine identity, not trusted from message body | NOT_EXECUTED |
| EDGE-T06-R03 | 3 Engineering requirements | E02 | primary requirement | publisher identity \| Exact AI service that sent message | NOT_EXECUTED |
| EDGE-T06-R04 | 3 Engineering requirements | E02 | primary requirement | event family \| Base alert, measurement, review, health, report fact, or setup receipt | NOT_EXECUTED |
| EDGE-T06-R05 | 3 Engineering requirements | E02 | primary requirement | source event number \| AI's unique number within that publisher | NOT_EXECUTED |
| EDGE-T06-R06 | 3 Engineering requirements | E02 | primary requirement | body seal \| Exact contents of that event | NOT_EXECUTED |
| EDGE-T06-R07 | 3 Engineering requirements | E02 | primary requirement | base event number \| Required on a later picture-review result | NOT_EXECUTED |
| EDGE-T06-R08 | 3 Engineering requirements | E02 | primary requirement | review number \| Unique number for a specific review attempt | NOT_EXECUTED |
| EDGE-T06-R09 | 3 Engineering requirements | E02 | primary requirement | canonical camera ID \| Veyviz camera record; client camera names are only labels | NOT_EXECUTED |
| EDGE-P0076 | 3 Engineering requirements | E02 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0077 | 3 Engineering requirements | E02 | primary requirement | Use a compound match: customer plus publisher plus contract version plus event family plus source event number. For review, require base event number and verify same customer, camera, site, and permitted publisher. Do not join on timestamp. Store review arriving before base event in a bounded waiting state or return a retryable "base event not received yet" response; quarantine it after deadline. A review with different customer or camera is rejected. | NOT_EXECUTED |
| EDGE-P0078 | 3 Engineering requirements | E02 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0079 | 3 Engineering requirements | E02 | primary requirement | Current alert dedupe uses tenant and dedupe key. Contract requires broader event identity and changed-body conflict handling across AI publishers and event families. | NOT_EXECUTED |
| EDGE-P0080 | 3 Engineering requirements | E03 | primary requirement | R3 Picture review intake and storage | NOT_EXECUTED |
| EDGE-P0081 | 3 Engineering requirements | E03 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0082 | 3 Engineering requirements | E03 | primary requirement | Picture-review AI is a second opinion about one selected alert image. It must be attached to base event. It does not create an alert by itself. | NOT_EXECUTED |
| EDGE-P0083 | 3 Engineering requirements | E03 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0084 | 3 Engineering requirements | E03 | primary requirement | Base Event 781 creates a fall alert at 10:02:00. Picture-review result at 10:02:04 says "confirmed, person appears on floor." If it times out, alert stays open. | NOT_EXECUTED |
| EDGE-P0085 | 3 Engineering requirements | E03 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0086 | 3 Engineering requirements | E03 | primary requirement | Alerts tab, same alert detail. Add a "Picture review" block below original camera finding and above team actions. | NOT_EXECUTED |
| EDGE-P0087 | 3 Engineering requirements | E03 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T07-R01 | 3 Engineering requirements | E03 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T07-R02 | 3 Engineering requirements | E03 | primary requirement | base event number \| Which accepted event was reviewed | NOT_EXECUTED |
| EDGE-T07-R03 | 3 Engineering requirements | E03 | primary requirement | review number \| Unique review attempt | NOT_EXECUTED |
| EDGE-T07-R04 | 3 Engineering requirements | E03 | primary requirement | result \| Confirmed, rejected, timed out, unavailable, local advisory, or missing | NOT_EXECUTED |
| EDGE-T07-R05 | 3 Engineering requirements | E03 | primary requirement | safe description \| Short approved customer text only | NOT_EXECUTED |
| EDGE-T07-R06 | 3 Engineering requirements | E03 | primary requirement | certainty \| Model estimate; label as certainty, never accuracy | NOT_EXECUTED |
| EDGE-T07-R07 | 3 Engineering requirements | E03 | primary requirement | review model and prompt version \| Which approved reviewer generated result | NOT_EXECUTED |
| EDGE-T07-R08 | 3 Engineering requirements | E03 | primary requirement | finished time and delay \| When review completed and how long it took | NOT_EXECUTED |
| EDGE-T07-R09 | 3 Engineering requirements | E03 | primary requirement | qualification state \| Whether this output may appear in customer view | NOT_EXECUTED |
| EDGE-P0089 | 3 Engineering requirements | E03 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0090 | 3 Engineering requirements | E03 | primary requirement | Add a new dedicated AI review intake route. Route name is a Veyviz proposal, not fixed by contract: POST /ingest-api/api/ai/vlm-reviews. Validate base association before save. Save review separately. Base alert must never wait for review. Reject review text that is unbounded, raw, or unsafe. Do not accept a review only as generic alert metadata. | NOT_EXECUTED |
| EDGE-P0091 | 3 Engineering requirements | E03 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0092 | 3 Engineering requirements | E03 | primary requirement | No VLM implementation exists in Veyviz source. Current generic alert metadata could technically carry fields, but Veyviz does not understand, validate, separate, or display them. | NOT_EXECUTED |
| EDGE-P0093 | 3 Engineering requirements | E04 | primary requirement | R4 Alert lifecycle and incident grouping | NOT_EXECUTED |
| EDGE-P0094 | 3 Engineering requirements | E04 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0095 | 3 Engineering requirements | E04 | primary requirement | One camera event creates an alert. Repeated related alerts can form one incident. Customer actions become visible history. | NOT_EXECUTED |
| EDGE-P0096 | 3 Engineering requirements | E04 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0097 | 3 Engineering requirements | E04 | primary requirement | Camera C4 sends 11 queue breaches in 15 minutes. Customer sees 11 source events linked to one "Checkout 3 queue incident," not 11 WhatsApp messages. | NOT_EXECUTED |
| EDGE-P0098 | 3 Engineering requirements | E04 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0099 | 3 Engineering requirements | E04 | primary requirement | Alerts tab lists current alerts. Incident detail groups related alerts. Alert detail shows Open, Acknowledged, Resolved, Suppressed, or Reopened and full action history. | NOT_EXECUTED |
| EDGE-P0100 | 3 Engineering requirements | E04 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T08-R01 | 3 Engineering requirements | E04 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T08-R02 | 3 Engineering requirements | E04 | primary requirement | alert number \| Customer-facing alert | NOT_EXECUTED |
| EDGE-T08-R03 | 3 Engineering requirements | E04 | primary requirement | source event links \| All AI findings behind alert or incident | NOT_EXECUTED |
| EDGE-T08-R04 | 3 Engineering requirements | E04 | primary requirement | incident number \| Groups related alerts when business rule says one real-world problem | NOT_EXECUTED |
| EDGE-T08-R05 | 3 Engineering requirements | E04 | primary requirement | state changes \| From, to, actor, time, reason, note | NOT_EXECUTED |
| EDGE-T08-R06 | 3 Engineering requirements | E04 | primary requirement | version number \| Stops two managers silently overwriting each other | NOT_EXECUTED |
| EDGE-P0102 | 3 Engineering requirements | E04 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0103 | 3 Engineering requirements | E04 | primary requirement | Add append-only lifecycle history and incident engine. Keep single-row alert summary for fast list view. Require expected version for user action. Do not create an incident from every sample. Fix existing rule path so repeated samples do not become uncontrolled independent alerts. | NOT_EXECUTED |
| EDGE-P0104 | 3 Engineering requirements | E04 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0105 | 3 Engineering requirements | E04 | primary requirement | Current alert record has one status and acknowledgement. Full resolve, suppress, reopen, assignment, incident, and versioned history are not complete. | NOT_EXECUTED |
| EDGE-P0106 | 3 Engineering requirements | E05 | primary requirement | R5 Evidence ownership and customer access | NOT_EXECUTED |
| EDGE-P0107 | 3 Engineering requirements | E05 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0108 | 3 Engineering requirements | E05 | primary requirement | Veyviz owns proof image after AI uploads it. AI keeps local blurred copy only until Veyviz confirms receipt. Customer receives temporary viewing access after permission check. | NOT_EXECUTED |
| EDGE-P0109 | 3 Engineering requirements | E05 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0110 | 3 Engineering requirements | E05 | primary requirement | Event 781 has 24 KB blurred JPEG. Veyviz stores where it is, its size, its seal, its privacy level, and when it expires. At 10:30 Ravi opens it from Alert detail. | NOT_EXECUTED |
| EDGE-P0111 | 3 Engineering requirements | E05 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0112 | 3 Engineering requirements | E05 | primary requirement | Alert detail shows evidence preview, "Evidence unavailable," or "Evidence deleted under retention policy." It never shows storage links. | NOT_EXECUTED |
| EDGE-P0113 | 3 Engineering requirements | E05 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T09-R01 | 3 Engineering requirements | E05 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T09-R02 | 3 Engineering requirements | E05 | primary requirement | artifact number \| Veyviz evidence identity | NOT_EXECUTED |
| EDGE-T09-R03 | 3 Engineering requirements | E05 | primary requirement | base event number \| Which finding it proves | NOT_EXECUTED |
| EDGE-T09-R04 | 3 Engineering requirements | E05 | primary requirement | storage location \| Internal object location only | NOT_EXECUTED |
| EDGE-T09-R05 | 3 Engineering requirements | E05 | primary requirement | content type and size \| Expected JPEG or video and file size | NOT_EXECUTED |
| EDGE-T09-R06 | 3 Engineering requirements | E05 | primary requirement | file seal \| Detects changed file | NOT_EXECUTED |
| EDGE-T09-R07 | 3 Engineering requirements | E05 | primary requirement | capture time \| When image was captured | NOT_EXECUTED |
| EDGE-T09-R08 | 3 Engineering requirements | E05 | primary requirement | privacy state \| Blurred and allowed for this alert | NOT_EXECUTED |
| EDGE-T09-R09 | 3 Engineering requirements | E05 | primary requirement | availability and deletion state \| Available, expired, quarantined, deleted, or object error | NOT_EXECUTED |
| EDGE-P0115 | 3 Engineering requirements | E05 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0116 | 3 Engineering requirements | E05 | primary requirement | Preserve current upload-permission then upload then alert route. Add evidence record and receipt. Do not persist public or signed links. Add orphan cleanup when image upload succeeds but alert save fails. Keep alert when proof later disappears. | NOT_EXECUTED |
| EDGE-P0117 | 3 Engineering requirements | E05 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0118 | 3 Engineering requirements | E05 | primary requirement | Current Veyviz has controlled media upload and proxy display. Alert record stores bucket/object information, but full evidence lifecycle and contract metadata are incomplete. | NOT_EXECUTED |
| EDGE-P0119 | 3 Engineering requirements | E06 | primary requirement | R6 Desired versus applied camera setup | NOT_EXECUTED |
| EDGE-P0120 | 3 Engineering requirements | E06 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0121 | 3 Engineering requirements | E06 | primary requirement | A customer clicking Save does not prove AI box uses new setup. Veyviz must show what customer asked for and what AI box actually runs. | NOT_EXECUTED |
| EDGE-P0122 | 3 Engineering requirements | E06 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0123 | 3 Engineering requirements | E06 | primary requirement | Customer changes queue limit from 8 to 12. Veyviz shows "Requested 12." AI box keeps running 8 because new area shape is invalid. Customer sees "Not applied. Camera still uses previous setup." | NOT_EXECUTED |
| EDGE-P0124 | 3 Engineering requirements | E06 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0125 | 3 Engineering requirements | E06 | primary requirement | Cameras and Sites, then Camera AI Setup. Add clear status: Pending, Delivering, Applying, Applied, Rejected, Drifted, Stale, Superseded. | NOT_EXECUTED |
| EDGE-P0126 | 3 Engineering requirements | E06 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T10-R01 | 3 Engineering requirements | E06 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T10-R02 | 3 Engineering requirements | E06 | primary requirement | requested revision \| Customer-approved setting | NOT_EXECUTED |
| EDGE-T10-R03 | 3 Engineering requirements | E06 | primary requirement | applied revision \| Setting AI box confirms it runs | NOT_EXECUTED |
| EDGE-T10-R04 | 3 Engineering requirements | E06 | primary requirement | apply state \| Current result | NOT_EXECUTED |
| EDGE-T10-R05 | 3 Engineering requirements | E06 | primary requirement | reason code \| Short safe rejection reason | NOT_EXECUTED |
| EDGE-T10-R06 | 3 Engineering requirements | E06 | primary requirement | received time \| When AI box confirmed result | NOT_EXECUTED |
| EDGE-T10-R07 | 3 Engineering requirements | E06 | primary requirement | previous good revision \| Fallback setup still running | NOT_EXECUTED |
| EDGE-P0128 | 3 Engineering requirements | E06 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0129 | 3 Engineering requirements | E06 | primary requirement | Add setup-apply receipt intake and customer read model. Preserve prior working setup on rejection. Treat target-map changes as controlled restart until live reload is separately proved. | NOT_EXECUTED |
| EDGE-P0130 | 3 Engineering requirements | E06 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0131 | 3 Engineering requirements | E06 | primary requirement | Current Veyviz has setup and drawing work, but customer path does not fully show requested versus applied state. Current measurement schedule handling can discard events and must be corrected. | NOT_EXECUTED |
| EDGE-P0132 | 3 Engineering requirements | E07 | primary requirement | R7 Measurements analytics and health truth | NOT_EXECUTED |
| EDGE-P0133 | 3 Engineering requirements | E07 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0134 | 3 Engineering requirements | E07 | primary requirement | Veyviz must keep valid observations even when an alert rule is inactive. Rules decide whether customer gets alert; they do not erase what camera reported. Veyviz must show missing data honestly. | NOT_EXECUTED |
| EDGE-P0135 | 3 Engineering requirements | E07 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0136 | 3 Engineering requirements | E07 | primary requirement | Camera reports occupancy 6 at 10:00 while queue alert schedule is off. Veyviz stores occupancy 6. It does not send queue alert. At 10:15 Camera 8 stops reporting. Daily report says 7 of 8 cameras reported, not zero occupancy for Camera 8. | NOT_EXECUTED |
| EDGE-P0137 | 3 Engineering requirements | E07 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0138 | 3 Engineering requirements | E07 | primary requirement | Analytics shows coverage, incomplete, provisional, stale, offline, no active rule, empty but complete, and permission denied as separate messages. Operations shows AI health and delivery backlog. | NOT_EXECUTED |
| EDGE-P0139 | 3 Engineering requirements | E07 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T11-R01 | 3 Engineering requirements | E07 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T11-R02 | 3 Engineering requirements | E07 | primary requirement | measurement event \| One reported count, queue depth, dwell, activity, or safety value | NOT_EXECUTED |
| EDGE-T11-R03 | 3 Engineering requirements | E07 | primary requirement | coverage \| Expected cameras and reporting cameras | NOT_EXECUTED |
| EDGE-T11-R04 | 3 Engineering requirements | E07 | primary requirement | complete through time \| Latest point at which data is complete | NOT_EXECUTED |
| EDGE-T11-R05 | 3 Engineering requirements | E07 | primary requirement | quality state \| Complete, incomplete, provisional, stale, or offline | NOT_EXECUTED |
| EDGE-T11-R06 | 3 Engineering requirements | E07 | primary requirement | health sample \| AI box resource and readiness information | NOT_EXECUTED |
| EDGE-T11-R07 | 3 Engineering requirements | E07 | primary requirement | operational incident \| Backlog, heat, storage, restart, or configuration failure | NOT_EXECUTED |
| EDGE-P0141 | 3 Engineering requirements | E07 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0142 | 3 Engineering requirements | E07 | primary requirement | Build validated measurement, health-sample, and hourly-fact intake only through versioned contracts. Store raw accepted facts plus current state and rollups. Do not convert missing values to zero. Veyviz decides stale/offline from missed reports; AI box cannot declare itself offline. | NOT_EXECUTED |
| EDGE-P0143 | 3 Engineering requirements | E07 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0144 | 3 Engineering requirements | E07 | primary requirement | Current Veyviz has narrow perimeter analytics and heartbeat data. Known issue: gateway schedule validation can discard a measurement before analytics stores it. Full quality/read model is absent. | NOT_EXECUTED |
| EDGE-P0145 | 3 Engineering requirements | E08 | primary requirement | R8 Safe alert messages | NOT_EXECUTED |
| EDGE-P0146 | 3 Engineering requirements | E08 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0147 | 3 Engineering requirements | E08 | primary requirement | Customer message must be created from a saved alert. It must never be a free message from AI or a message for an alert that does not exist. | NOT_EXECUTED |
| EDGE-P0148 | 3 Engineering requirements | E08 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0149 | 3 Engineering requirements | E08 | primary requirement | Event 781 saves successfully. Veyviz creates delivery job for high-severity Safety recipients. WhatsApp succeeds for two people and email retries for one person. Alert detail shows delivery result. | NOT_EXECUTED |
| EDGE-P0150 | 3 Engineering requirements | E08 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0151 | 3 Engineering requirements | E08 | primary requirement | Alert detail shows "Delivered," "Retrying," "Failed," or "No recipient configured." It does not pretend message was sent. | NOT_EXECUTED |
| EDGE-P0152 | 3 Engineering requirements | E08 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T12-R01 | 3 Engineering requirements | E08 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T12-R02 | 3 Engineering requirements | E08 | primary requirement | alert number \| Which saved alert generated message | NOT_EXECUTED |
| EDGE-T12-R03 | 3 Engineering requirements | E08 | primary requirement | recipient group and channel \| Who receives WhatsApp or email | NOT_EXECUTED |
| EDGE-T12-R04 | 3 Engineering requirements | E08 | primary requirement | delivery job \| One requested send | NOT_EXECUTED |
| EDGE-T12-R05 | 3 Engineering requirements | E08 | primary requirement | delivery outcome \| Accepted, retrying, failed, delivered, read | NOT_EXECUTED |
| EDGE-T12-R06 | 3 Engineering requirements | E08 | primary requirement | correlation number \| Links provider callback to Veyviz alert | NOT_EXECUTED |
| EDGE-P0154 | 3 Engineering requirements | E08 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0155 | 3 Engineering requirements | E08 | primary requirement | Create notification work in same durable save boundary as alert. Fix callers that invoke notification without stored alert. Dedupe per alert, recipient, and channel. | NOT_EXECUTED |
| EDGE-P0156 | 3 Engineering requirements | E08 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0157 | 3 Engineering requirements | E08 | primary requirement | Current compliant alert creation has delivery workflow. Known bypass alerts.notify can send without saving alert and must be removed from external AI paths. | NOT_EXECUTED |
| EDGE-P0158 | 3 Engineering requirements | E09 | primary requirement | R9 Report fact snapshot and report-writing AI | NOT_EXECUTED |
| EDGE-P0159 | 3 Engineering requirements | E09 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0160 | 3 Engineering requirements | E09 | primary requirement | Report-writing AI receives a limited package that Veyviz has already calculated and frozen for one report. It never asks Veyviz for arbitrary data and never reads cameras directly. | NOT_EXECUTED |
| EDGE-P0161 | 3 Engineering requirements | E09 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0162 | 3 Engineering requirements | E09 | primary requirement | At 18:00 Veyviz builds Daily Warehouse Report 441. It freezes: 8 expected cameras, 7 reporting, Camera 8 missing, 4 fall alerts, 3 picture reviews confirmed, 1 unavailable. It sends only this package to writing AI. Writing AI returns two sentences. Veyviz checks they belong to Report 441 package before showing them. | NOT_EXECUTED |
| EDGE-P0163 | 3 Engineering requirements | E09 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0164 | 3 Engineering requirements | E09 | primary requirement | Reports tab. Report top section shows summary and "Data incomplete: 1 of 8 cameras did not report." If fact check fails, show "Summary unavailable. Source data changed or could not be verified." | NOT_EXECUTED |
| EDGE-P0165 | 3 Engineering requirements | E09 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T13-R01 | 3 Engineering requirements | E09 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T13-R02 | 3 Engineering requirements | E09 | primary requirement | report number \| One report run | NOT_EXECUTED |
| EDGE-T13-R03 | 3 Engineering requirements | E09 | primary requirement | report window and filters \| Time and selected site/cameras | NOT_EXECUTED |
| EDGE-T13-R04 | 3 Engineering requirements | E09 | primary requirement | fact package \| Exact approved counts, alert IDs, coverage, quality, and limitations | NOT_EXECUTED |
| EDGE-T13-R05 | 3 Engineering requirements | E09 | primary requirement | fact seal \| Fingerprints the exact package sent to writer | NOT_EXECUTED |
| EDGE-T13-R06 | 3 Engineering requirements | E09 | primary requirement | writer output \| Returned short summary | NOT_EXECUTED |
| EDGE-T13-R07 | 3 Engineering requirements | E09 | primary requirement | writer and version \| Who generated text | NOT_EXECUTED |
| EDGE-T13-R08 | 3 Engineering requirements | E09 | primary requirement | writer returned seal \| Must equal fact package seal | NOT_EXECUTED |
| EDGE-T13-R09 | 3 Engineering requirements | E09 | primary requirement | validation outcome \| Passed, failed, incomplete, or hidden | NOT_EXECUTED |
| EDGE-P0167 | 3 Engineering requirements | E09 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0168 | 3 Engineering requirements | E09 | primary requirement | Replace current report-writer input with a report fact snapshot built from authoritative Veyviz alerts, analytics, health, and evidence records. Send this snapshot outward; writing provider cannot query Veyviz stores. Require returned fact seal. If missing data, source mismatch, or no facts, suppress writer text and show quality state. AI hourly narrative input may be accepted only as advisory until it carries matching fact seal and Veyviz independently validates facts. | NOT_EXECUTED |
| EDGE-P0169 | 3 Engineering requirements | E09 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0170 | 3 Engineering requirements | E09 | primary requirement | Current Reports code can call optional writing provider with calculated values. It is default-off. It checks nonempty output and language, not fact seal. Reports currently reads own copies with no writers, so current numbers can be false zero. | NOT_EXECUTED |
| EDGE-P0171 | 3 Engineering requirements | E10 | primary requirement | R10 Customer screens and quality messages | NOT_EXECUTED |
| EDGE-P0172 | 3 Engineering requirements | E10 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0173 | 3 Engineering requirements | E10 | primary requirement | Customer must understand what is known, unknown, late, missing, or unavailable. Blank and zero are not sufficient. | NOT_EXECUTED |
| EDGE-P0174 | 3 Engineering requirements | E10 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0175 | 3 Engineering requirements | E10 | primary requirement | One camera is offline. Dashboard must say "1 of 8 cameras missing." It must not show "0 people" and make customer believe site was empty. | NOT_EXECUTED |
| EDGE-P0176 | 3 Engineering requirements | E10 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0177 | 3 Engineering requirements | E10 | primary requirement | Add AI Estate status to Cameras and Sites. Add picture-review and lifecycle blocks to Alert detail. Add coverage and source-check blocks to Analytics and Reports. | NOT_EXECUTED |
| EDGE-P0178 | 3 Engineering requirements | E10 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T14-R01 | 3 Engineering requirements | E10 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T14-R02 | 3 Engineering requirements | E10 | primary requirement | screen state \| Loading, complete empty, no rule, provisional, incomplete, stale, offline, denied, evidence unavailable, unsupported, or error | NOT_EXECUTED |
| EDGE-T14-R03 | 3 Engineering requirements | E10 | primary requirement | limitation text \| Safe plain explanation for customer | NOT_EXECUTED |
| EDGE-T14-R04 | 3 Engineering requirements | E10 | primary requirement | last known time \| When Veyviz last received source data | NOT_EXECUTED |
| EDGE-T14-R05 | 3 Engineering requirements | E10 | primary requirement | coverage counts \| Expected versus reporting cameras | NOT_EXECUTED |
| EDGE-P0180 | 3 Engineering requirements | E10 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0181 | 3 Engineering requirements | E10 | primary requirement | Implement all mandatory screen states from contract. Do not dump raw AI metadata as fallback. Use product read models so customer screens read safe prepared answers only. | NOT_EXECUTED |
| EDGE-P0182 | 3 Engineering requirements | E10 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0183 | 3 Engineering requirements | E10 | primary requirement | Current Alerts detail has generic summary/evidence. Analytics and dashboard have some unknown handling. Contract-wide quality states and AI estate screen do not exist. | NOT_EXECUTED |
| EDGE-P0184 | 3 Engineering requirements | E11 | primary requirement | R11 Tenant safety privacy retention and deletion | NOT_EXECUTED |
| EDGE-P0185 | 3 Engineering requirements | E11 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0186 | 3 Engineering requirements | E11 | primary requirement | Every AI message must be accepted only for its assigned customer and cameras. Evidence access must be checked when customer opens it. Long-term retention belongs to Veyviz, not AI box. | NOT_EXECUTED |
| EDGE-P0187 | 3 Engineering requirements | E11 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0188 | 3 Engineering requirements | E11 | primary requirement | AI service assigned to Customer A tries to send an alert for Customer B Camera 9. Veyviz rejects it. A manager without evidence access opens alert. Veyviz refuses image. | NOT_EXECUTED |
| EDGE-P0189 | 3 Engineering requirements | E11 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0190 | 3 Engineering requirements | E11 | primary requirement | Customer sees safe refusal or "Evidence unavailable." Customer never sees keys, storage paths, raw prompts, raw AI replies, or another customer's data. | NOT_EXECUTED |
| EDGE-P0191 | 3 Engineering requirements | E11 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T15-R01 | 3 Engineering requirements | E11 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T15-R02 | 3 Engineering requirements | E11 | primary requirement | machine identity \| Approved AI sender | NOT_EXECUTED |
| EDGE-T15-R03 | 3 Engineering requirements | E11 | primary requirement | customer and camera scope \| Allowed ownership boundary | NOT_EXECUTED |
| EDGE-T15-R04 | 3 Engineering requirements | E11 | primary requirement | privacy classification \| Blurred image and restricted identity category | NOT_EXECUTED |
| EDGE-T15-R05 | 3 Engineering requirements | E11 | primary requirement | retention policy \| How long evidence/facts may stay | NOT_EXECUTED |
| EDGE-T15-R06 | 3 Engineering requirements | E11 | primary requirement | legal hold \| Deletion pause when required | NOT_EXECUTED |
| EDGE-T15-R07 | 3 Engineering requirements | E11 | primary requirement | deletion outcome \| What Veyviz removed and when | NOT_EXECUTED |
| EDGE-P0193 | 3 Engineering requirements | E11 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0194 | 3 Engineering requirements | E11 | primary requirement | Keep user sign-in and AI machine identity separate. Derive customer from approved machine identity. Apply tenant checks in every read/write. Keep identity-sensitive Watchlist work separate from anonymous analytics. Enforce evidence authorization at viewing time. Add retention worker, legal hold handling, deletion record, and orphan-media cleanup. | NOT_EXECUTED |
| EDGE-P0195 | 3 Engineering requirements | E11 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0196 | 3 Engineering requirements | E11 | primary requirement | Current machine ingest guard and media proxy establish direction. Contract-required broad event, review, retention, and evidence lifecycle enforcement still needs work. | NOT_EXECUTED |
| EDGE-P0197 | 3 Engineering requirements | E12 | primary requirement | R12 Migration acceptance and vendor proof | NOT_EXECUTED |
| EDGE-P0198 | 3 Engineering requirements | E12 | primary requirement | What this means | NOT_EXECUTED |
| EDGE-P0199 | 3 Engineering requirements | E12 | primary requirement | Do not replace current path overnight. Add safe records first, compare results, test one camera, then expand. | NOT_EXECUTED |
| EDGE-P0200 | 3 Engineering requirements | E12 | primary requirement | Example | NOT_EXECUTED |
| EDGE-P0201 | 3 Engineering requirements | E12 | primary requirement | For Camera C4, force Veyviz outage, restart AI box, retry Event 781, upload proof before final alert, send duplicate Event 781, send changed Event 781, and send wrong-camera review. Expected result: one alert, one authorized proof, no cross-customer leak. | NOT_EXECUTED |
| EDGE-P0202 | 3 Engineering requirements | E12 | primary requirement | What customer sees | NOT_EXECUTED |
| EDGE-P0203 | 3 Engineering requirements | E12 | primary requirement | Customer sees one alert, clear evidence status, clear setup status, and no duplicate message during test. | NOT_EXECUTED |
| EDGE-P0204 | 3 Engineering requirements | E12 | primary requirement | What Veyviz keeps | NOT_EXECUTED |
| EDGE-T16-R01 | 3 Engineering requirements | E12 | primary requirement | Item \| Meaning | NOT_EXECUTED |
| EDGE-T16-R02 | 3 Engineering requirements | E12 | primary requirement | test event number \| Same fixed test event across retry | NOT_EXECUTED |
| EDGE-T16-R03 | 3 Engineering requirements | E12 | primary requirement | expected outcome \| One accepted alert and one evidence item | NOT_EXECUTED |
| EDGE-T16-R04 | 3 Engineering requirements | E12 | primary requirement | request references \| Veyviz receipt references for troubleshooting | NOT_EXECUTED |
| EDGE-T16-R05 | 3 Engineering requirements | E12 | primary requirement | quarantine result \| Why malformed or conflicting event was isolated | NOT_EXECUTED |
| EDGE-T16-R06 | 3 Engineering requirements | E12 | primary requirement | rollback marker \| Previous route and configuration version | NOT_EXECUTED |
| EDGE-P0206 | 3 Engineering requirements | E12 | primary requirement | Engineering requirement | NOT_EXECUTED |
| EDGE-P0207 | 3 Engineering requirements | E12 | primary requirement | Use expand, dual write, read migration, one-camera canary, cohort cutover, then cleanup. One publisher per customer/camera/rule. Preserve old public fields/routes until consumer audit passes. Require vendor outbox, masking, retry, delete-after-receipt, and corruption-recovery proof. | NOT_EXECUTED |
| EDGE-P0208 | 3 Engineering requirements | E12 | primary requirement | Current proof | NOT_EXECUTED |
| EDGE-P0209 | 3 Engineering requirements | E12 | primary requirement | Contract requires these gates. Existing current N100 route must be preserved while new records and screens are introduced. | NOT_EXECUTED |
| EDGE-P0211 | 4 Large enterprise association rules | E02 | association context | 4 Large enterprise association rules | NOT_EXECUTED |
| EDGE-P0212 | 4 Large enterprise association rules | E02 | association context | This section answers how Veyviz associates asynchronous messages from many cameras and many AI services. The association must be deterministic even when messages arrive late, twice, or out of order. | NOT_EXECUTED |
| EDGE-T17-R01 | 4 Large enterprise association rules | E12 | table header | Situation \| Required association rule \| Example | NOT_EXECUTED |
| EDGE-T17-R02 | 4 Large enterprise association rules | E01, E02 | cross-cutting requirement | Base alert \| Match by customer from machine identity, sender identity, contract version, event family, and sender event number. \| Detection service A sends base event DET-A-781 for Camera C4. | NOT_EXECUTED |
| EDGE-T17-R03 | 4 Large enterprise association rules | E01, E02, E08 | cross-cutting requirement | Exact retry \| Same match key and same body seal returns original receipt. No second alert. \| DET-A-781 arrives again after timeout. | NOT_EXECUTED |
| EDGE-T17-R04 | 4 Large enterprise association rules | E01, E02 | cross-cutting requirement | Changed retry \| Same match key and changed body seal is conflict. Quarantine and alert Operations. \| DET-A-781 changes from Camera C4 to C5. | NOT_EXECUTED |
| EDGE-T17-R05 | 4 Large enterprise association rules | E02, E03 | cross-cutting requirement | Picture review \| Match using base event key plus review number. Verify customer, camera, site, and allowed reviewer. \| Review service B sends REV-B-92 for DET-A-781. | NOT_EXECUTED |
| EDGE-T17-R06 | 4 Large enterprise association rules | E02, E03 | cross-cutting requirement | Review before base \| Hold briefly in pending-review state or return retryable "base not yet received." Never attach to guessed alert. \| REV-B-92 reaches Veyviz 2 seconds before DET-A-781. | NOT_EXECUTED |
| EDGE-T17-R07 | 4 Large enterprise association rules | E02, E03, E11 | cross-cutting requirement | Different camera \| Reject. A review for C5 cannot attach to C4 event. \| REV-B-92 claims base DET-A-781 but camera C5. | NOT_EXECUTED |
| EDGE-T17-R08 | 4 Large enterprise association rules | E02, E12 | cross-cutting requirement | Two base services \| One customer/camera/rule has one authoritative base publisher. Other service must use different event family or be disabled. \| Detection service A and generic measurement service cannot both create same fall alert. | NOT_EXECUTED |
| EDGE-P0214 | 4 Large enterprise association rules | E02 | association context | Required association fields | NOT_EXECUTED |
| EDGE-T18-R01 | 4 Large enterprise association rules | E02 | association field | Field \| Why engineering needs it | NOT_EXECUTED |
| EDGE-T18-R02 | 4 Large enterprise association rules | E02 | association field | Customer identity from machine pass \| Stops sender claiming another customer in message. | NOT_EXECUTED |
| EDGE-T18-R03 | 4 Large enterprise association rules | E02 | association field | Publisher identity \| Separates Detection Service A from Picture Review Service B. | NOT_EXECUTED |
| EDGE-T18-R04 | 4 Large enterprise association rules | E02 | association field | Contract version \| Allows safe future message changes. | NOT_EXECUTED |
| EDGE-T18-R05 | 4 Large enterprise association rules | E02 | association field | Event family \| Separates base alert, review, health, measurement, setup result, and report fact. | NOT_EXECUTED |
| EDGE-T18-R06 | 4 Large enterprise association rules | E02 | association field | Source event number \| Makes exact retries safe. | NOT_EXECUTED |
| EDGE-T18-R07 | 4 Large enterprise association rules | E02 | association field | Body seal \| Finds same event number with changed content. | NOT_EXECUTED |
| EDGE-T18-R08 | 4 Large enterprise association rules | E02 | association field | Canonical camera ID \| Matches Veyviz inventory, not local camera label. | NOT_EXECUTED |
| EDGE-T18-R09 | 4 Large enterprise association rules | E02 | association field | Base event reference \| Links asynchronous picture review to correct finding. | NOT_EXECUTED |
| EDGE-T18-R10 | 4 Large enterprise association rules | E02 | association field | Review number \| Allows retry of one review without duplicate review record. | NOT_EXECUTED |
| EDGE-T18-R11 | 4 Large enterprise association rules | E02 | association field | Configuration lineage \| Explains which rule and setup created result. | NOT_EXECUTED |
| EDGE-P0216 | 5 External AI input contracts | E12, E02 | input-contract boundary | 5 External AI input contracts | NOT_EXECUTED |
| EDGE-P0217 | 5 External AI input contracts | E12, E02 | input-contract boundary | Current alert upload route remains. Names below marked "proposed" are Veyviz naming choices; contract requires their behaviour, not literal route spelling. | NOT_EXECUTED |
| EDGE-T19-R01 | 5 External AI input contracts | E12 | table header | Input \| Status \| What sender does \| What Veyviz does | NOT_EXECUTED |
| EDGE-T19-R02 | 5 External AI input contracts | E05, E11 | cross-cutting requirement | Alert media upload permission \| Keep \| Asks permission for one blurred evidence file. \| Checks sender/camera; issues short-lived upload permission. | NOT_EXECUTED |
| EDGE-T19-R03 | 5 External AI input contracts | E05 | cross-cutting requirement | Alert evidence upload \| Keep \| Uploads approved image/video bytes. \| Records upload receipt and evidence metadata. | NOT_EXECUTED |
| EDGE-T19-R04 | 5 External AI input contracts | E01, E05, E08 | cross-cutting requirement | Base alert \| Keep and expand \| Sends immutable event and evidence reference. \| Validates; saves source event, alert, evidence link, and delivery work. | NOT_EXECUTED |
| EDGE-T19-R05 | 5 External AI input contracts | E02, E03 | cross-cutting requirement | Picture review result \| Add proposed route \| Sends base event reference, review number, result, safe description, certainty, and model lineage. \| Validates association; saves separate review; exposes safe UI result. | NOT_EXECUTED |
| EDGE-T19-R06 | 5 External AI input contracts | E07, D01, D03 | cross-cutting requirement | Measurement \| Add after versioned contract \| Sends occupancy/queue/dwell etc. \| Saves facts even when alert schedule inactive; derives rollups. | NOT_EXECUTED |
| EDGE-T19-R07 | 5 External AI input contracts | E07 | cross-cutting requirement | Health sample \| Add after versioned contract \| Sends cleaned resource/readiness state. \| Builds health history and stale/offline state. | NOT_EXECUTED |
| EDGE-T19-R08 | 5 External AI input contracts | E06 | cross-cutting requirement | Setup apply receipt \| Add \| Says which requested setup is applied or rejected. \| Shows desired versus applied state. | NOT_EXECUTED |
| EDGE-T19-R09 | 5 External AI input contracts | E07, E09 | cross-cutting requirement | Hourly fact package \| Add only after contract \| Sends verified hourly facts; no customer narrative authority. \| Validates and stores facts before report use. | NOT_EXECUTED |
| EDGE-P0219 | 6 Report-writing flow | E09 | report process | 6 Report-writing flow | NOT_EXECUTED |
| EDGE-P0220 | 6 Report-writing flow | E09 | report process | Veyviz must push a narrow fact package to report-writing AI. Report-writing AI must not pull arbitrary data, connect to Veyviz internal stores, or see raw camera video. | NOT_EXECUTED |
| EDGE-P0221 | 6 Report-writing flow | E09 | report process | Trigger: scheduled report or manager presses Generate Report | NOT_EXECUTED |
| EDGE-P0222 | 6 Report-writing flow | E09 | report process |     1. Veyviz selects report window and customer scope. | NOT_EXECUTED |
| EDGE-P0223 | 6 Report-writing flow | E09 | report process |     2. Veyviz reads accepted alert, measurement, review, health, and coverage facts. | NOT_EXECUTED |
| EDGE-P0224 | 6 Report-writing flow | E09 | report process |     3. Veyviz freezes a report fact package and computes its fact seal. | NOT_EXECUTED |
| EDGE-P0225 | 6 Report-writing flow | E09 | report process |     4. Veyviz sends only that package to the writing provider. | NOT_EXECUTED |
| EDGE-P0226 | 6 Report-writing flow | E09 | report process |     5. Provider returns short summary plus echoed fact seal. | NOT_EXECUTED |
| EDGE-P0227 | 6 Report-writing flow | E09 | report process |     6. Veyviz compares returned seal with saved fact seal. | NOT_EXECUTED |
| EDGE-P0228 | 6 Report-writing flow | E09 | report process |     7. Match: save and display summary. No match: hide summary and show data issue. | NOT_EXECUTED |
| EDGE-T20-R01 | 6 Report-writing flow | E09 | report boundary | Question \| Required answer | NOT_EXECUTED |
| EDGE-T20-R02 | 6 Report-writing flow | E09 | report boundary | Does writing AI receive data from Veyviz? \| Yes. Veyviz pushes one fixed report fact package to it at report time. | NOT_EXECUTED |
| EDGE-T20-R03 | 6 Report-writing flow | E09 | report boundary | Does writing AI ask Veyviz for database access? \| No. It receives no direct data access and no ability to search customer history. | NOT_EXECUTED |
| EDGE-T20-R04 | 6 Report-writing flow | E09 | report boundary | Does it use immediate notification data? \| No. Immediate messages are sent from saved alert. Report writer uses later saved history. | NOT_EXECUTED |
| EDGE-T20-R05 | 6 Report-writing flow | E09 | report boundary | Can picture-review result appear in report? \| Yes as saved fact, for example "3 confirmed and 1 unavailable." It is never raw review text. | NOT_EXECUTED |
| EDGE-T20-R06 | 6 Report-writing flow | E09 | report boundary | Can AI box send report text directly? \| No customer authority. AI box may later send verified hourly facts under a separate contract; Veyviz validates them before report use. | NOT_EXECUTED |
| EDGE-P0230 | 7 Required screen descriptions | E10 | screen context | 7 Required screen descriptions | NOT_EXECUTED |
| EDGE-T21-R01 | 7 Required screen descriptions | E12 | table header | Screen \| Required change \| Customer wording example | NOT_EXECUTED |
| EDGE-T21-R02 | 7 Required screen descriptions | E10, E03, E05 | cross-cutting requirement | Alerts list \| One row per customer alert, not per retry. Show evidence and review state badges. \| Possible fall \| Camera 4 \| Open \| Picture review confirmed | NOT_EXECUTED |
| EDGE-T21-R03 | 7 Required screen descriptions | E10, E01, E03, E04, E05 | cross-cutting requirement | Alert detail \| Add four ordered blocks: original AI finding, picture review, evidence, team action history. \| What camera AI found / Picture review / Evidence / Activity history | NOT_EXECUTED |
| EDGE-T21-R04 | 7 Required screen descriptions | E10, E04 | cross-cutting requirement | Incident detail \| Group related alerts and source events. Show one current incident state and linked alert count. \| Checkout 3 queue incident \| 11 related observations | NOT_EXECUTED |
| EDGE-T21-R05 | 7 Required screen descriptions | E10, E06 | cross-cutting requirement | Camera AI Setup \| Show requested versus actually applied configuration and rejection/drift. \| Requested version 12. Camera runs version 11. Update rejected. | NOT_EXECUTED |
| EDGE-T21-R06 | 7 Required screen descriptions | E10, E07 | cross-cutting requirement | Cameras and Sites \| Add estate health rollup and per-camera readiness. \| 7 of 8 cameras reporting. Camera 8 stale for 18 minutes. | NOT_EXECUTED |
| EDGE-T21-R07 | 7 Required screen descriptions | E10, E07, D04 | cross-cutting requirement | Analytics \| Show coverage and limitation before totals. Distinguish empty complete from missing data. \| Occupancy unavailable. One expected camera did not report. | NOT_EXECUTED |
| EDGE-T21-R08 | 7 Required screen descriptions | E10, E09, D05 | cross-cutting requirement | Reports \| Add source check and coverage summary. Hide writer text when source fact check fails. \| Daily summary unavailable because source data changed. | NOT_EXECUTED |
| EDGE-T21-R09 | 7 Required screen descriptions | E10, E07, E02, E08 | cross-cutting requirement | Operations \| Show delivery backlog, quarantined messages, storage/heat/restart, and configuration drift. \| Critical: Camera 4 alert delivery queue is full. | NOT_EXECUTED |
| EDGE-P0232 | 8 Pseudocode for engineering | E12 | source pseudocode | 8 Pseudocode for engineering | NOT_EXECUTED |
| EDGE-P0233 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode | Base alert intake | NOT_EXECUTED |
| EDGE-P0234 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode | receiveBaseAlert(machinePass, alert): | NOT_EXECUTED |
| EDGE-P0235 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     sender = verifyMachinePass(machinePass) | NOT_EXECUTED |
| EDGE-P0236 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     customer = sender.customer | NOT_EXECUTED |
| EDGE-P0237 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     requireSenderMayUseCamera(sender, alert.camera) | NOT_EXECUTED |
| EDGE-P0238 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     requireKnownCamera(customer, alert.camera) | NOT_EXECUTED |
| EDGE-P0239 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     requireKnownAppliedRule(alert.ruleVersion) | NOT_EXECUTED |
| EDGE-P0241 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     key = [customer, sender.id, alert.contractVersion, "base-alert", alert.eventNumber] | NOT_EXECUTED |
| EDGE-P0242 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     seal = fingerprint(alert.immutableBody) | NOT_EXECUTED |
| EDGE-P0244 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     existing = findSourceEvent(key) | NOT_EXECUTED |
| EDGE-P0245 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     if existing and existing.seal == seal: | NOT_EXECUTED |
| EDGE-P0246 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         return existing.originalReceipt | NOT_EXECUTED |
| EDGE-P0247 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     if existing and existing.seal != seal: | NOT_EXECUTED |
| EDGE-P0248 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         quarantine(alert, "same event number changed") | NOT_EXECUTED |
| EDGE-P0249 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         return conflict | NOT_EXECUTED |
| EDGE-P0251 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     inOneSave: | NOT_EXECUTED |
| EDGE-P0252 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         sourceEvent = saveLockedSourceEvent(key, seal, alert) | NOT_EXECUTED |
| EDGE-P0253 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         evidence = linkValidatedEvidence(alert.evidence) | NOT_EXECUTED |
| EDGE-P0254 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         customerAlert = createAlertFrom(sourceEvent, evidence) | NOT_EXECUTED |
| EDGE-P0255 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |         createNotificationWork(customerAlert) | NOT_EXECUTED |
| EDGE-P0257 | 8 Pseudocode for engineering | E01, E02, E05, E08 | source pseudocode |     return accepted(sourceEvent, customerAlert) | NOT_EXECUTED |
| EDGE-P0258 | 8 Pseudocode for engineering | E02, E03 | source pseudocode | Picture review intake | NOT_EXECUTED |
| EDGE-P0259 | 8 Pseudocode for engineering | E02, E03 | source pseudocode | receivePictureReview(machinePass, review): | NOT_EXECUTED |
| EDGE-P0260 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     sender = verifyMachinePass(machinePass) | NOT_EXECUTED |
| EDGE-P0261 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     customer = sender.customer | NOT_EXECUTED |
| EDGE-P0262 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     requireAllowedReviewSender(sender) | NOT_EXECUTED |
| EDGE-P0264 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     base = findSourceEvent(customer, review.baseEventNumber) | NOT_EXECUTED |
| EDGE-P0265 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     if base is missing: | NOT_EXECUTED |
| EDGE-P0266 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |         savePendingReviewForShortWindow(review) | NOT_EXECUTED |
| EDGE-P0267 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |         return retryLater("base event not received") | NOT_EXECUTED |
| EDGE-P0269 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     requireSameCamera(base, review.camera) | NOT_EXECUTED |
| EDGE-P0270 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     requireSameSite(base, review.site) | NOT_EXECUTED |
| EDGE-P0271 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     requireSafeShortDescription(review.description) | NOT_EXECUTED |
| EDGE-P0273 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     reviewKey = [customer, sender.id, "picture-review", review.reviewNumber] | NOT_EXECUTED |
| EDGE-P0274 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     saveOneReviewOnly(reviewKey, base.id, review) | NOT_EXECUTED |
| EDGE-P0275 | 8 Pseudocode for engineering | E02, E03 | source pseudocode |     return accepted | NOT_EXECUTED |
| EDGE-P0276 | 8 Pseudocode for engineering | E09 | source pseudocode | Report-writing flow | NOT_EXECUTED |
| EDGE-P0277 | 8 Pseudocode for engineering | E09 | source pseudocode | buildAndWriteReport(customer, scope, period): | NOT_EXECUTED |
| EDGE-P0278 | 8 Pseudocode for engineering | E09 | source pseudocode |     facts = collectAcceptedVeyvizFacts(customer, scope, period) | NOT_EXECUTED |
| EDGE-P0279 | 8 Pseudocode for engineering | E09 | source pseudocode |     quality = calculateCoverageAndCompleteness(facts) | NOT_EXECUTED |
| EDGE-P0280 | 8 Pseudocode for engineering | E09 | source pseudocode |     snapshot = saveFrozenReportFactPackage(facts, quality) | NOT_EXECUTED |
| EDGE-P0282 | 8 Pseudocode for engineering | E09 | source pseudocode |     if snapshot.hasNoFacts or quality.isUnsafeToDescribe: | NOT_EXECUTED |
| EDGE-P0283 | 8 Pseudocode for engineering | E09 | source pseudocode |         return showReportWithoutWriterText(snapshot) | NOT_EXECUTED |
| EDGE-P0285 | 8 Pseudocode for engineering | E09 | source pseudocode |     response = askWritingProvider({ | NOT_EXECUTED |
| EDGE-P0286 | 8 Pseudocode for engineering | E09 | source pseudocode |         reportNumber: snapshot.reportNumber, | NOT_EXECUTED |
| EDGE-P0287 | 8 Pseudocode for engineering | E09 | source pseudocode |         factSeal: snapshot.factSeal, | NOT_EXECUTED |
| EDGE-P0288 | 8 Pseudocode for engineering | E09 | source pseudocode |         facts: snapshot.safeFactsOnly | NOT_EXECUTED |
| EDGE-P0289 | 8 Pseudocode for engineering | E09 | source pseudocode |     }) | NOT_EXECUTED |
| EDGE-P0291 | 8 Pseudocode for engineering | E09 | source pseudocode |     if response.factSeal != snapshot.factSeal: | NOT_EXECUTED |
| EDGE-P0292 | 8 Pseudocode for engineering | E09 | source pseudocode |         saveWriterFailure(snapshot, "source facts do not match") | NOT_EXECUTED |
| EDGE-P0293 | 8 Pseudocode for engineering | E09 | source pseudocode |         return showReportWithoutWriterText(snapshot) | NOT_EXECUTED |
| EDGE-P0295 | 8 Pseudocode for engineering | E09 | source pseudocode |     saveValidatedWriterSummary(snapshot, response.text) | NOT_EXECUTED |
| EDGE-P0296 | 8 Pseudocode for engineering | E09 | source pseudocode |     return showReport(snapshot) | NOT_EXECUTED |
| EDGE-P0297 | 9 Security privacy retention failure and migration | E11, E12 | shared safety | 9 Security privacy retention failure and migration | NOT_EXECUTED |
| EDGE-T22-R01 | 9 Security privacy retention failure and migration | E12 | table header | Area \| Engineering requirement | NOT_EXECUTED |
| EDGE-T22-R02 | 9 Security privacy retention failure and migration | E11, E02 | cross-cutting requirement | Machine sender identity \| AI identity and human customer login remain separate. Customer scope comes from approved machine identity, never message body. | NOT_EXECUTED |
| EDGE-T22-R03 | 9 Security privacy retention failure and migration | E11, E02, E10 | cross-cutting requirement | Customer isolation \| Every incoming event, review, evidence read, report, and cursor read checks customer and camera scope. | NOT_EXECUTED |
| EDGE-T22-R04 | 9 Security privacy retention failure and migration | E11 | cross-cutting requirement | Privacy \| Accept only blurred evidence when contract says blurred. Keep raw prompts, raw AI replies, face/ReID data, employee scoring, attendance, and identity journeys out of anonymous analytics. | NOT_EXECUTED |
| EDGE-T22-R05 | 9 Security privacy retention failure and migration | E05, E11 | cross-cutting requirement | Evidence \| Authorize at view time. Store object identity and file seal; never permanent public link. | NOT_EXECUTED |
| EDGE-T22-R06 | 9 Security privacy retention failure and migration | E05, E11 | cross-cutting requirement | Retention \| AI deletes local evidence after Veyviz receipt. Veyviz applies customer policy, legal hold, deletion record, and orphan cleanup. | NOT_EXECUTED |
| EDGE-T22-R07 | 9 Security privacy retention failure and migration | E01, E02, E12 | cross-cutting requirement | Network outage \| AI retries immutable event. Veyviz accepts exact retry once. | NOT_EXECUTED |
| EDGE-T22-R08 | 9 Security privacy retention failure and migration | E01, E02 | cross-cutting requirement | Changed retry \| Veyviz quarantines same event number with changed body. | NOT_EXECUTED |
| EDGE-T22-R09 | 9 Security privacy retention failure and migration | E05 | cross-cutting requirement | Missing proof \| Keep alert. Show Evidence unavailable. Do not attach unrelated newer image. | NOT_EXECUTED |
| EDGE-T22-R10 | 9 Security privacy retention failure and migration | E03 | cross-cutting requirement | Review failure \| Keep base safety alert. Show review unavailable or timed out. | NOT_EXECUTED |
| EDGE-T22-R11 | 9 Security privacy retention failure and migration | E06 | cross-cutting requirement | Configuration rejection \| Keep prior working setup. Show desired versus applied drift. | NOT_EXECUTED |
| EDGE-T22-R12 | 9 Security privacy retention failure and migration | E12 | cross-cutting requirement | Migration \| Expand records first, dual write, compare, one-camera canary, cohort cutover, cleanup only after consumer audit. | NOT_EXECUTED |
| EDGE-P0299 | 10 What Veyviz must refuse or remove | E11, E12 | refusal boundary | 10 What Veyviz must refuse or remove | NOT_EXECUTED |
| EDGE-T23-R01 | 10 What Veyviz must refuse or remove | E12 | table header | Contract item \| Veyviz position | NOT_EXECUTED |
| EDGE-T23-R02 | 10 What Veyviz must refuse or remove | E11, D06 | cross-cutting requirement | Vendor single PostgreSQL layout \| Refuse literal implementation. Preserve safety semantics using Veyviz service ownership and approved data stores. | NOT_EXECUTED |
| EDGE-T23-R03 | 10 What Veyviz must refuse or remove | E11, E10 | cross-cutting requirement | Direct customer UI to AI box or raw storage \| Refuse. All customer access stays through Veyviz. | NOT_EXECUTED |
| EDGE-T23-R04 | 10 What Veyviz must refuse or remove | E11 | cross-cutting requirement | Continuous raw video in AI event history \| Refuse. | NOT_EXECUTED |
| EDGE-T23-R05 | 10 What Veyviz must refuse or remove | E11, E03 | cross-cutting requirement | Local snapshot AI as customer truth \| Refuse until separate approved contract and qualification. | NOT_EXECUTED |
| EDGE-T23-R06 | 10 What Veyviz must refuse or remove | E11 | cross-cutting requirement | Office observer employee activity or productivity \| Refuse. Keep disabled and local advisory only. | NOT_EXECUTED |
| EDGE-T23-R07 | 10 What Veyviz must refuse or remove | E11 | cross-cutting requirement | Persistent ReID identity in anonymous analytics \| Refuse. Watchlist/LPR remain separate governed features. | NOT_EXECUTED |
| EDGE-T23-R08 | 10 What Veyviz must refuse or remove | E11 | cross-cutting requirement | Dynamic arbitrary model upload from customer UI \| Refuse. | NOT_EXECUTED |
| EDGE-T23-R09 | 10 What Veyviz must refuse or remove | E02, E11, E12 | cross-cutting requirement | Two authoritative base alert publishers for same camera/rule \| Refuse. | NOT_EXECUTED |
| EDGE-T23-R10 | 10 What Veyviz must refuse or remove | E10, E11 | cross-cutting requirement | Raw metadata fallback in UI \| Remove. Show safe prepared summary or unavailable state. | NOT_EXECUTED |
| EDGE-T23-R11 | 10 What Veyviz must refuse or remove | E08, E11 | cross-cutting requirement | Notification without persisted alert \| Remove from external AI path. | NOT_EXECUTED |
| EDGE-P0301 | 11 Contract traceability | E12 | document context / governing control | 11 Contract traceability | NOT_EXECUTED |
| EDGE-P0302 | 11 Contract traceability | E12 | document context / governing control | Every contract section is accounted for below. "Vendor proof" means Veyviz source does not contain edge implementation and acceptance depends on supplied evidence. | NOT_EXECUTED |
| EDGE-T24-R01 | 11 Contract traceability | E12 | original contract traceability / disposition | Contract part \| Meaning for Veyviz \| Requirement or disposition | NOT_EXECUTED |
| EDGE-T24-R02 | 11 Contract traceability | E01, E02, E03, E04, E05, E06, E07, E08, E09, E10, E11, E12 | original contract traceability / disposition | Action summary \| Build source event, review, health, evidence, read models, migration \| R1 to R12 | NOT_EXECUTED |
| EDGE-T24-R03 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | 1 Authority levels \| Keep deployed alert lane; version broader/future lanes \| Keep and stage | NOT_EXECUTED |
| EDGE-T24-R04 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | 2 System boundary \| Customer UI uses Veyviz only \| Keep | NOT_EXECUTED |
| EDGE-T24-R05 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | 3 Ownership matrix \| AI runs inference; Veyviz owns customer truth \| Keep | NOT_EXECUTED |
| EDGE-T24-R06 | 11 Contract traceability | E12 | original contract traceability / disposition | 4.1 Durable edge assets \| Edge retains release/model/current config/credentials only \| Vendor proof | NOT_EXECUTED |
| EDGE-T24-R07 | 11 Contract traceability | E12 | original contract traceability / disposition | 4.2 Edge layout \| Vendor appliance layout and bounded folders \| Vendor proof | NOT_EXECUTED |
| EDGE-T24-R08 | 11 Contract traceability | E11, E12 | original contract traceability / disposition | 4.3 Volatile state \| Frames/tracks/ReID temporary only \| Vendor proof and R11 | NOT_EXECUTED |
| EDGE-T24-R09 | 11 Contract traceability | E01, E12 | original contract traceability / disposition | 4.4 Alert outbox \| Durable retry, body unchanged, quarantine, no eviction \| Vendor proof and R1 R12 | NOT_EXECUTED |
| EDGE-T24-R10 | 11 Contract traceability | E05, E12 | original contract traceability / disposition | 4.5 Evidence \| Blurred bounded proof, delete local after receipt \| R5 and vendor proof | NOT_EXECUTED |
| EDGE-T24-R11 | 11 Contract traceability | E03, E10, E11 | original contract traceability / disposition | 4.6 VLM and advisory \| Qualified review separate; local advisory excluded \| R3 R10 R11 | NOT_EXECUTED |
| EDGE-T24-R12 | 11 Contract traceability | E07, E12 | original contract traceability / disposition | 4.7 Health reports logs \| Clean bounded edge samples and hourly facts \| R7 vendor proof | NOT_EXECUTED |
| EDGE-T24-R13 | 11 Contract traceability | E11, E12 | original contract traceability / disposition | 4.8 Secrets \| Restricted files, no logs/report exposure \| R11 vendor proof | NOT_EXECUTED |
| EDGE-T24-R14 | 11 Contract traceability | E11 | original contract traceability / disposition | 4.9 Prohibited edge data \| No raw media, persistent identity, business state, unlimited history \| R11 | NOT_EXECUTED |
| EDGE-T24-R15 | 11 Contract traceability | E12 | original contract traceability / disposition | 4.10 Restart replacement \| Preserve outbox/config; reset volatile state \| R12 vendor proof | NOT_EXECUTED |
| EDGE-T24-R16 | 11 Contract traceability | E01, E02, E03, E04, E05, E06, E07, E08, E09, E10, E11 | original contract traceability / disposition | 5 Product permanent record \| Veyviz long-term truth \| R1 to R11 | NOT_EXECUTED |
| EDGE-T24-R17 | 11 Contract traceability | E01, E11 | original contract traceability / disposition | 5.1 Store separation \| Preserve semantic ownership; reject literal vendor store plan \| R1 R11 | NOT_EXECUTED |
| EDGE-T24-R18 | 11 Contract traceability | E02, E06 | original contract traceability / disposition | 5.2 Registry configuration \| Canonical camera and desired/applied revisions \| R2 R6 | NOT_EXECUTED |
| EDGE-T24-R19 | 11 Contract traceability | E01, E02 | original contract traceability / disposition | 5.3 Ingest identity \| Immutable event identity and changed-body conflict \| R1 R2 | NOT_EXECUTED |
| EDGE-T24-R20 | 11 Contract traceability | E07 | original contract traceability / disposition | 5.4 Analytics current state \| Fact history, current state, freshness \| R7 | NOT_EXECUTED |
| EDGE-T24-R21 | 11 Contract traceability | E01, E03, E04 | original contract traceability / disposition | 5.5 Alerts incidents VLM \| Separate source event, review, lifecycle, incident \| R1 R3 R4 | NOT_EXECUTED |
| EDGE-T24-R22 | 11 Contract traceability | E05, E11 | original contract traceability / disposition | 5.6 Media LPR Forensics \| Evidence record and governed domain links \| R5 R11 | NOT_EXECUTED |
| EDGE-T24-R23 | 11 Contract traceability | E07 | original contract traceability / disposition | 5.7 Health \| Veyviz detects stale/offline and operational incident \| R7 | NOT_EXECUTED |
| EDGE-T24-R24 | 11 Contract traceability | D08, E07 | original contract traceability / disposition | 5.8 Partitioning indexes \| Typed searchable fields and bounded extensions \| Engineering design | NOT_EXECUTED |
| EDGE-T24-R25 | 11 Contract traceability | E05 | original contract traceability / disposition | 6.1 Current alert lane \| Keep upload permission upload alert sequence \| R5 | NOT_EXECUTED |
| EDGE-T24-R26 | 11 Contract traceability | E12 | original contract traceability / disposition | 6.2 Broader routes \| Version and enable one publisher at a time \| R12 | NOT_EXECUTED |
| EDGE-T24-R27 | 11 Contract traceability | E03, E06, E07, E09 | original contract traceability / disposition | 6.3 Required endpoints \| Add review, health, setup receipt, measurement/fact lanes \| R3 R6 R7 R9 | NOT_EXECUTED |
| EDGE-T24-R28 | 11 Contract traceability | E01, E08 | original contract traceability / disposition | 6.4 Ingest transaction \| Validate save once notify after save \| R1 R8 | NOT_EXECUTED |
| EDGE-T24-R29 | 11 Contract traceability | E12 | original contract traceability / disposition | 6.5 and 6.6 examples \| Use as fixtures, not active contract \| R12 | NOT_EXECUTED |
| EDGE-T24-R30 | 11 Contract traceability | E10 | original contract traceability / disposition | 7 UI APIs \| Prepared customer-safe answers for operations alerts analytics reports evidence config \| R10 | NOT_EXECUTED |
| EDGE-T24-R31 | 11 Contract traceability | E07, E09, E10 | original contract traceability / disposition | 7.5 Quality \| Coverage completeness lineage limitation not false zero \| R7 R9 R10 | NOT_EXECUTED |
| EDGE-T24-R32 | 11 Contract traceability | E10 | original contract traceability / disposition | 7.6 Pagination errors \| Stable feeds safe errors and request references \| Engineering design | NOT_EXECUTED |
| EDGE-T24-R33 | 11 Contract traceability | E03, E04, E06, E07, E09, E10 | original contract traceability / disposition | 8 Screens \| Estate camera alert incident analytics reports operations \| R3 R4 R6 R7 R9 R10 | NOT_EXECUTED |
| EDGE-T24-R34 | 11 Contract traceability | E10 | original contract traceability / disposition | 8.1 States \| Loading empty no rule incomplete stale offline denied evidence unavailable unsupported error \| R10 | NOT_EXECUTED |
| EDGE-T24-R35 | 11 Contract traceability | E03 | original contract traceability / disposition | 8.2 VLM display \| Review shown separately and safely \| R3 | NOT_EXECUTED |
| EDGE-T24-R36 | 11 Contract traceability | E11 | original contract traceability / disposition | 8.3 Analytics limits \| No employee scoring or identity journey \| R11 | NOT_EXECUTED |
| EDGE-T24-R37 | 11 Contract traceability | E11 | original contract traceability / disposition | 9 Security tenancy privacy \| Machine scope, customer isolation, safe media access, audit \| R11 | NOT_EXECUTED |
| EDGE-T24-R38 | 11 Contract traceability | E05, E11 | original contract traceability / disposition | 10 Retention deletion \| Veyviz policy legal hold deletion record; edge bounded local data \| R5 R11 | NOT_EXECUTED |
| EDGE-T24-R39 | 11 Contract traceability | E01, E03, E05, E06, E07, E12 | original contract traceability / disposition | 11 Failure contract \| Retry conflict missing proof review failure setup failure outbox failure \| R1 R3 R5 R6 R7 R12 | NOT_EXECUTED |
| EDGE-T24-R40 | 11 Contract traceability | E12 | original contract traceability / disposition | 12 Migration \| Expand dual write read migration canary cohort cleanup \| R12 | NOT_EXECUTED |
| EDGE-T24-R41 | 11 Contract traceability | E12 | original contract traceability / disposition | 13 Definition of Done \| Required test matrix and joint proof \| R12 | NOT_EXECUTED |
| EDGE-T24-R42 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | 14 Non-goals \| Refuse unsafe/direct/unqualified/duplicate-publisher work \| Section 10 | NOT_EXECUTED |
| EDGE-T24-R43 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | 15 Sign-off \| AI Product API UI QA Security Operations sign-off \| Section 12 | NOT_EXECUTED |
| EDGE-T24-R44 | 11 Contract traceability | E01, E02, E03, E09 | original contract traceability / disposition | Appendix A fields \| Map into source event review evidence and fact package \| R1 R2 R3 R9 | NOT_EXECUTED |
| EDGE-T24-R45 | 11 Contract traceability | E10 | original contract traceability / disposition | Appendix B read models \| Create customer-safe screen answers \| R10 | NOT_EXECUTED |
| EDGE-T24-R46 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | Appendix C decisions \| Freeze before cutover \| Section 12 | NOT_EXECUTED |
| EDGE-T24-R47 | 11 Contract traceability | E12 | original contract traceability / disposition | Appendix D references \| Edge source unavailable in Veyviz workspace \| Vendor proof | NOT_EXECUTED |
| EDGE-T24-R48 | 11 Contract traceability | E12, E11 | original contract traceability / disposition | Appendix E acknowledgement \| Track owner release risk and evidence \| Section 12 | NOT_EXECUTED |
| EDGE-P0304 | 12 Owners decisions tests and sign-off | E12 | document context / governing control | 12 Owners decisions tests and sign-off | NOT_EXECUTED |
| EDGE-T25-R01 | 12 Owners decisions tests and sign-off | E12 | table header | Owner \| Must decide or deliver | NOT_EXECUTED |
| EDGE-T25-R02 | 12 Owners decisions tests and sign-off | E12 | cross-cutting requirement | Product owner \| Approve customer meaning of review results, severity, incident grouping, report wording, retention, and identity boundaries. | NOT_EXECUTED |
| EDGE-T25-R03 | 12 Owners decisions tests and sign-off | E01, E02, E03, E04, E08 | cross-cutting requirement | Alerts engineering \| R1 R2 R3 R4 R8. Base events, reviews, lifecycle, incidents, notifications. | NOT_EXECUTED |
| EDGE-T25-R04 | 12 Owners decisions tests and sign-off | E02, E06 | cross-cutting requirement | Topology engineering \| R2 R6. Canonical camera identity and requested/applied configuration. | NOT_EXECUTED |
| EDGE-T25-R05 | 12 Owners decisions tests and sign-off | E07, E09 | cross-cutting requirement | Analytics engineering \| R7 R9. Measurements, coverage, health facts, report fact package. | NOT_EXECUTED |
| EDGE-T25-R06 | 12 Owners decisions tests and sign-off | E09, E10 | cross-cutting requirement | Reports engineering \| R9 R10. Fact-sealed report writer flow and customer quality display. | NOT_EXECUTED |
| EDGE-T25-R07 | 12 Owners decisions tests and sign-off | E03, E04, E06, E07, E09, E10 | cross-cutting requirement | Web/mobile engineering \| R3 R4 R6 R7 R9 R10. Screens and safe states. | NOT_EXECUTED |
| EDGE-T25-R08 | 12 Owners decisions tests and sign-off | E11 | cross-cutting requirement | Security and privacy \| R11. Machine identity, evidence access, retention, Watchlist separation. | NOT_EXECUTED |
| EDGE-T25-R09 | 12 Owners decisions tests and sign-off | E12, E05, E07, E06 | cross-cutting requirement | AI vendor \| Outbox/retry/masking/delete/restart proof, event/review fixtures, source ownership, health and setup receipts. | NOT_EXECUTED |
| EDGE-T25-R10 | 12 Owners decisions tests and sign-off | E12 | cross-cutting requirement | QA \| R12. Customer isolation, duplicates, replay, wrong camera, outage, review ordering, report fact mismatch. | NOT_EXECUTED |
| EDGE-T25-R11 | 12 Owners decisions tests and sign-off | E12, E07, E02, E05, E08 | cross-cutting requirement | Operations \| Quarantine, backlog, health, certificate rotation, orphan cleanup, rollback runbooks. | NOT_EXECUTED |
| EDGE-P0306 | 12 Owners decisions tests and sign-off | E12 | document context / governing control | Required acceptance scenarios | NOT_EXECUTED |
| EDGE-T26-R01 | 12 Owners decisions tests and sign-off | E12 | table header | Scenario \| Pass condition | NOT_EXECUTED |
| EDGE-T26-R02 | 12 Owners decisions tests and sign-off | E01, E02, E08, E12 | source acceptance | Exact base retry \| One source event, one alert, one message decision. | NOT_EXECUTED |
| EDGE-T26-R03 | 12 Owners decisions tests and sign-off | E01, E02, E12 | source acceptance | Changed base retry \| Conflict and quarantine; no mutation. | NOT_EXECUTED |
| EDGE-T26-R04 | 12 Owners decisions tests and sign-off | E03, E12 | source acceptance | Review arrives late \| Attaches to correct base event and displays separately. | NOT_EXECUTED |
| EDGE-T26-R05 | 12 Owners decisions tests and sign-off | E02, E03, E12 | source acceptance | Review arrives early \| Bounded pending/retry; never attaches to guessed alert. | NOT_EXECUTED |
| EDGE-T26-R06 | 12 Owners decisions tests and sign-off | E02, E03, E11, E12 | source acceptance | Wrong customer/camera review \| Denied and recorded safely. | NOT_EXECUTED |
| EDGE-T26-R07 | 12 Owners decisions tests and sign-off | E03, E12 | source acceptance | VLM timeout \| Base safety alert remains; UI says review unavailable. | NOT_EXECUTED |
| EDGE-T26-R08 | 12 Owners decisions tests and sign-off | E05, E12 | source acceptance | Evidence upload before final alert failure \| No leak; retry/cleanup controlled. | NOT_EXECUTED |
| EDGE-T26-R09 | 12 Owners decisions tests and sign-off | E07, E10, D05, E12 | source acceptance | One camera missing \| Analytics/report says incomplete, never zero. | NOT_EXECUTED |
| EDGE-T26-R10 | 12 Owners decisions tests and sign-off | E09, E12 | source acceptance | Report fact mismatch \| Writer summary hidden; report says source mismatch. | NOT_EXECUTED |
| EDGE-T26-R11 | 12 Owners decisions tests and sign-off | E06, E12 | source acceptance | Config apply rejected \| Old working setup continues; customer sees drift. | NOT_EXECUTED |
| EDGE-T26-R12 | 12 Owners decisions tests and sign-off | E01, E02, E12 | source acceptance | Outbox restart \| Same immutable event later accepted once. | NOT_EXECUTED |
| EDGE-T26-R13 | 12 Owners decisions tests and sign-off | E11, E12 | source acceptance | Cross-customer read \| Denied for alert, evidence, report, and review. | NOT_EXECUTED |
| EDGE-P0308 | Final engineering instruction | E12 | document context / governing control | Final engineering instruction | NOT_EXECUTED |
| EDGE-P0309 | Final engineering instruction | E12 | document context / governing control | Do not implement the vendor document as one new database or one large AI service. Build Veyviz-owned customer records and screens around the current alert path. The AI service sends bounded facts. Veyviz decides customer meaning, stores history, controls evidence, explains quality, and writes reports from checked Veyviz facts. | NOT_EXECUTED |
| DATA-L0001 | Front matter | E12 | document scope / governing control | # Enterprise data corrections — engineering handoff | NOT_EXECUTED |
| DATA-L0003 | Front matter | E12 | document scope / governing control | **Scope.** This is a source-audited handoff for the persistent-data and analytics problems found in the repository at revision `2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1`. It is not a claim that every defect has been observed in a live tenant: no live database was queried for this document. “Current behaviour” means the checked source; the release owner must run the acceptance checks below against a controlled tenant before enabling any change. | NOT_EXECUTED |
| DATA-L0005 | What needs to be true when this work is complete | E12 | document scope / governing control | ## What needs to be true when this work is complete | NOT_EXECUTED |
| DATA-L0007 | What needs to be true when this work is complete | E12 | document scope / governing control | A person looking at the product must be able to tell, without guessing: | NOT_EXECUTED |
| DATA-L0009 | What needs to be true when this work is complete | E12 | document scope / governing control | - whether a number is **people counted in one named area**, **crossings through a boundary**, or a **mall-wide estimate from entry minus exit**; | NOT_EXECUTED |
| DATA-L0010 | What needs to be true when this work is complete | E12 | document scope / governing control | - what time period it covers, in the tenant’s own business timezone; | NOT_EXECUTED |
| DATA-L0011 | What needs to be true when this work is complete | E12 | document scope / governing control | - whether it is fresh and complete enough to act on; | NOT_EXECUTED |
| DATA-L0012 | What needs to be true when this work is complete | E12 | document scope / governing control | - which service owns the data and which services are only allowed to read it; | NOT_EXECUTED |
| DATA-L0013 | What needs to be true when this work is complete | E12 | document scope / governing control | - whether an automated answer was calculated from verified facts rather than guessed by an LLM. | NOT_EXECUTED |
| DATA-L0015 | What needs to be true when this work is complete | E12 | document scope / governing control | The work below is ordered by risk. `P0` means it can display a materially false operational number or report. `P1` means it can make enterprise operation, audit, migration, or scale unsafe. `P2` means it blocks safe automation or a dependable lightweight-LLM retrieval experience. | NOT_EXECUTED |
| DATA-L0017 | The target measurement contract | D01, D04, D09, E07 | source target contract | ## The target measurement contract | NOT_EXECUTED |
| DATA-L0019 | The target measurement contract | D01, D04, D09, E07 | source target contract | Do not keep one generic “occupancy” number. Create an additive, versioned measurement envelope and return it from a new response version before retiring old fields. | NOT_EXECUTED |
| DATA-L0021 | The target measurement contract | D01, D04, D09, E07 | source target contract | ```ts | NOT_EXECUTED |
| DATA-L0022 | The target measurement contract | D01, D04, D09, E07 | source target contract | type MeasurementV2 = { | NOT_EXECUTED |
| DATA-L0023 | The target measurement contract | D01, D04, D09, E07 | source target contract |   contractVersion: 2; | NOT_EXECUTED |
| DATA-L0024 | The target measurement contract | D01, D04, D09, E07 | source target contract |   metric: | NOT_EXECUTED |
| DATA-L0025 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'mall_occupancy_estimate' | NOT_EXECUTED |
| DATA-L0026 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'area_people_count' | NOT_EXECUTED |
| DATA-L0027 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'entry_crossings' | NOT_EXECUTED |
| DATA-L0028 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'exit_crossings' | NOT_EXECUTED |
| DATA-L0029 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'dwell_duration' | NOT_EXECUTED |
| DATA-L0030 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'queue_depth' | NOT_EXECUTED |
| DATA-L0031 | The target measurement contract | D01, D04, D09, E07 | source target contract |     \| 'availability_percent'; | NOT_EXECUTED |
| DATA-L0032 | The target measurement contract | D01, D04, D09, E07 | source target contract |   value: number; | NOT_EXECUTED |
| DATA-L0033 | The target measurement contract | D01, D04, D09, E07 | source target contract |   unit: 'people' \| 'crossings' \| 'seconds' \| 'percent'; | NOT_EXECUTED |
| DATA-L0034 | The target measurement contract | D01, D04, D09, E07 | source target contract |   calculation: 'direct_reading' \| 'entry_exit_balance' \| 'sum_of_non_overlapping_areas'; | NOT_EXECUTED |
| DATA-L0035 | The target measurement contract | D01, D04, D09, E07 | source target contract |   scope: { | NOT_EXECUTED |
| DATA-L0036 | The target measurement contract | D01, D04, D09, E07 | source target contract |     kind: 'mall' \| 'site' \| 'floor' \| 'named_area' \| 'boundary'; | NOT_EXECUTED |
| DATA-L0037 | The target measurement contract | D01, D04, D09, E07 | source target contract |     id: string; | NOT_EXECUTED |
| DATA-L0038 | The target measurement contract | D01, D04, D09, E07 | source target contract |     label: string; | NOT_EXECUTED |
| DATA-L0039 | The target measurement contract | D01, D04, D09, E07 | source target contract |   }; | NOT_EXECUTED |
| DATA-L0040 | The target measurement contract | D01, D04, D09, E07 | source target contract |   observedAt: string;       // ISO timestamp | NOT_EXECUTED |
| DATA-L0041 | The target measurement contract | D01, D04, D09, E07 | source target contract |   businessDate?: string;    // e.g. 2026-09-04, in timezone below | NOT_EXECUTED |
| DATA-L0042 | The target measurement contract | D01, D04, D09, E07 | source target contract |   timezone: string;         // IANA value, e.g. Asia/Kolkata | NOT_EXECUTED |
| DATA-L0043 | The target measurement contract | D01, D04, D09, E07 | source target contract |   quality: { | NOT_EXECUTED |
| DATA-L0044 | The target measurement contract | D01, D04, D09, E07 | source target contract |     state: 'good' \| 'stale' \| 'incomplete' \| 'unknown'; | NOT_EXECUTED |
| DATA-L0045 | The target measurement contract | D01, D04, D09, E07 | source target contract |     inputCoverage?: number; // 0–100, only when it can be measured | NOT_EXECUTED |
| DATA-L0046 | The target measurement contract | D01, D04, D09, E07 | source target contract |     reason?: string; | NOT_EXECUTED |
| DATA-L0047 | The target measurement contract | D01, D04, D09, E07 | source target contract |   }; | NOT_EXECUTED |
| DATA-L0048 | The target measurement contract | D01, D04, D09, E07 | source target contract |   source: { | NOT_EXECUTED |
| DATA-L0049 | The target measurement contract | D01, D04, D09, E07 | source target contract |     perimeterOrBoundaryIds: string[]; | NOT_EXECUTED |
| DATA-L0050 | The target measurement contract | D01, D04, D09, E07 | source target contract |     methodVersion: string; | NOT_EXECUTED |
| DATA-L0051 | The target measurement contract | D01, D04, D09, E07 | source target contract |   }; | NOT_EXECUTED |
| DATA-L0052 | The target measurement contract | D01, D04, D09, E07 | source target contract | }; | NOT_EXECUTED |
| DATA-L0053 | The target measurement contract | D01, D04, D09, E07 | source target contract | ``` | NOT_EXECUTED |
| DATA-L0055 | The target measurement contract | D01, D04, D09, E07 | source target contract | This is intentionally explicit. A field with `unit: 'seconds'` can never be mistaken for a percentage, and a direct reading of “Food Court” cannot be presented as a whole-mall count. | NOT_EXECUTED |
| DATA-L0057 | The target measurement contract | D01, D04, D09, E07 | source target contract | --- | NOT_EXECUTED |
| DATA-L0059 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ## P0-1 — one stored field has two incompatible meanings | NOT_EXECUTED |
| DATA-L0061 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0063 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | The application has one field called `latestCount`. For a directly measured area it means “people inside now.” For a crossing line, the model says it means “people entered minus people exited,” but the write code actually stores only the number of crossings in the latest update. The same stored field therefore changes meaning depending on where it came from. | NOT_EXECUTED |
| DATA-L0065 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0067 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | At the Main Door today: | NOT_EXECUTED |
| DATA-L0069 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - 1,245 people have entered; | NOT_EXECUTED |
| DATA-L0070 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - 1,015 people have exited; | NOT_EXECUTED |
| DATA-L0071 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - the mall occupancy estimate is `1,245 - 1,015 = 230` people; | NOT_EXECUTED |
| DATA-L0072 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - the most recent update contains 3 entries and 1 exit. | NOT_EXECUTED |
| DATA-L0074 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | The current writer stores `latestCount: 4`, not `230`, because it calculates `3 + 1`. A later reader that trusts the model comment and treats `latestCount` as the balance will show the wrong thing. | NOT_EXECUTED |
| DATA-L0076 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0078 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | A card or report can call `4` “occupancy,” even though it is only “four crossing events in the latest flush.” Conversely, the actual `230` balance is derived from two different fields. The user has no way to distinguish the two from the field name. | NOT_EXECUTED |
| DATA-L0080 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0082 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0083 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | { | NOT_EXECUTED |
| DATA-L0084 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "id": "cam-west-main-door", | NOT_EXECUTED |
| DATA-L0085 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "type": "footfall", | NOT_EXECUTED |
| DATA-L0086 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "latestCount": 4, | NOT_EXECUTED |
| DATA-L0087 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "latestIn": 3, | NOT_EXECUTED |
| DATA-L0088 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "latestOut": 1, | NOT_EXECUTED |
| DATA-L0089 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "totalIn": 1245, | NOT_EXECUTED |
| DATA-L0090 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "totalOut": 1015, | NOT_EXECUTED |
| DATA-L0091 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "is_mall_entry": true, | NOT_EXECUTED |
| DATA-L0092 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement |   "lastUpdated": 1788509100000 | NOT_EXECUTED |
| DATA-L0093 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | } | NOT_EXECUTED |
| DATA-L0094 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0096 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - `latestCount` is currently latest **activity** for a footfall line: `latestIn + latestOut`. | NOT_EXECUTED |
| DATA-L0097 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - `latestIn` and `latestOut` are the last incoming deltas. | NOT_EXECUTED |
| DATA-L0098 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - `totalIn` and `totalOut` are running counters, but they are reset by the daily job described in P0-2. | NOT_EXECUTED |
| DATA-L0099 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - `is_mall_entry` marks a boundary intended to represent exterior mall entry. | NOT_EXECUTED |
| DATA-L0101 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0103 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - The model labels `latestCount` as a footfall tally (`totalIn - totalOut`) in [`services/analytics/src/models/perimeter.model.ts`](../../services/analytics/src/models/perimeter.model.ts). | NOT_EXECUTED |
| DATA-L0104 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - The write path sets `latestCount: u.deltaIn + u.deltaOut` and separately increments `totalIn` and `totalOut` in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L1913). | NOT_EXECUTED |
| DATA-L0105 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | - The global endpoint correctly derives its `trueOccupancy` from `totalIn - totalOut`, rather than using `latestCount`, in [`services/analytics/src/services/analytics-queries.service.ts`](../../services/analytics/src/services/analytics-queries.service.ts#L302). | NOT_EXECUTED |
| DATA-L0107 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0109 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | 1. Stop exposing `latestCount` as a generic cross-purpose field in new contracts. | NOT_EXECUTED |
| DATA-L0110 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | 2. Write `area_people_count` only for direct area readings. | NOT_EXECUTED |
| DATA-L0111 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | 3. Write `entry_crossings` and `exit_crossings` as separate immutable deltas for a crossing boundary. | NOT_EXECUTED |
| DATA-L0112 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | 4. Derive `mall_occupancy_estimate` only from configured, complete, non-overlapping exterior boundaries plus an explicit opening baseline. If coverage or baseline is unknown, return `quality.state: 'unknown'`, not zero. | NOT_EXECUTED |
| DATA-L0113 | P0-1 — one stored field has two incompatible meanings | D01 | primary requirement | 5. Keep old fields during the transition but mark them legacy and block new consumers from using them. | NOT_EXECUTED |
| DATA-L0115 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0117 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | - Feed `in=3`, `out=1` into a configured mall boundary with prior totals `1242/1014`. | NOT_EXECUTED |
| DATA-L0118 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | - The new response must contain `entry_crossings=3`, `exit_crossings=1`, and `mall_occupancy_estimate=230`; none of those values may appear under the same field. | NOT_EXECUTED |
| DATA-L0119 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | - A direct Food Court reading of `87` must return `area_people_count=87`, scope label `Food Court`, and calculation `direct_reading`. | NOT_EXECUTED |
| DATA-L0120 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | - Contract tests must reject a response without `metric`, `unit`, `calculation`, `scope`, and `observedAt`. | NOT_EXECUTED |
| DATA-L0122 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | **Owner:** Analytics service and API Gateway analytics route owners. **Dependencies:** topology configuration must declare which boundaries form a complete exterior set. | NOT_EXECUTED |
| DATA-L0124 | P0-1 — one stored field has two incompatible meanings | D01 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0126 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ## P0-2 — the daily counter job also erases live people counts | NOT_EXECUTED |
| DATA-L0128 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0130 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | At 07:00 on the server clock, one scheduled job sets every tenant’s running footfall totals **and** every directly measured area count to zero. This is not a cosmetic “new day” display reset. It changes the stored live state and immediately pushes zeroes to open dashboards. | NOT_EXECUTED |
| DATA-L0132 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0134 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | At 06:59, the Main Door balance is 230 people and Food Court’s direct camera reading is 87 people. At 07:00 the job stores both as zero. At 07:01, a door event of 3 in / 1 out makes the mall estimate look like 2, despite people still being inside. Food Court remains false zero until its next camera reading arrives. | NOT_EXECUTED |
| DATA-L0136 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0138 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | “People inside now” can fall from 230 to 0 at 07:00. A named direct area can also briefly show 0. A daily footfall chart can disagree with “peak flow,” because the peak query starts at midnight while the counters reset at 07:00. | NOT_EXECUTED |
| DATA-L0140 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0142 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0143 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | { | NOT_EXECUTED |
| DATA-L0144 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement |   "latestCount": 0, | NOT_EXECUTED |
| DATA-L0145 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement |   "latestIn": 0, | NOT_EXECUTED |
| DATA-L0146 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement |   "latestOut": 0, | NOT_EXECUTED |
| DATA-L0147 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement |   "totalIn": 0, | NOT_EXECUTED |
| DATA-L0148 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement |   "totalOut": 0, | NOT_EXECUTED |
| DATA-L0149 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement |   "lastUpdated": 1788514200000 | NOT_EXECUTED |
| DATA-L0150 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | } | NOT_EXECUTED |
| DATA-L0151 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0153 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | The reset applies this shape to all tenant-owned perimeter rows, without separating direct measurements from daily footfall counters. The schedule has no tenant timezone argument; its documented meaning is “07:00 server time.” | NOT_EXECUTED |
| DATA-L0155 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0157 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | - The all-tenant scheduled reset is `@Cron('0 7 * * *')` and writes zero to all five fields in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L2282). | NOT_EXECUTED |
| DATA-L0158 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | - It explicitly broadcasts the zero rows to dashboards in the same method. | NOT_EXECUTED |
| DATA-L0159 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | - `peakFlow` instead begins at server-local midnight in [`services/analytics/src/services/analytics-queries.service.ts`](../../services/analytics/src/services/analytics-queries.service.ts#L401). | NOT_EXECUTED |
| DATA-L0161 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0163 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | 1. Delete the scheduled reset of live direct counts. Direct measurements expire through freshness rules, never by a daily reset. | NOT_EXECUTED |
| DATA-L0164 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | 2. Do not reset the balance used for mall occupancy. Carry it through the business-day boundary, or represent the unavailable baseline honestly. | NOT_EXECUTED |
| DATA-L0165 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | 3. Create a separate `daily_flow_rollup` keyed by `{tenantId, boundaryId, businessDate}`. It stores daily entries/exits without changing live state. | NOT_EXECUTED |
| DATA-L0166 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | 4. Store an IANA tenant/site timezone and define business-day start per tenant. Every query and rollup must use that same value. | NOT_EXECUTED |
| DATA-L0167 | P0-2 — the daily counter job also erases live people counts | D02 | primary requirement | 5. Make reset-camera a carefully named operational recovery action. It must not silently erase a live count; it should set a quality state such as `unknown_pending_sensor` and create an audit record. | NOT_EXECUTED |
| DATA-L0169 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0171 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | - With a tenant timezone of `Asia/Kolkata`, a business-day rollover changes daily totals but leaves direct area count and mall balance unchanged. | NOT_EXECUTED |
| DATA-L0172 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | - The same test in a second timezone proves tenants do not reset together accidentally. | NOT_EXECUTED |
| DATA-L0173 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | - The UI displays `Updated` and an `unknown/stale` state rather than zero when a direct camera has not sent a reading. | NOT_EXECUTED |
| DATA-L0174 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | - The total, peak, trend, and report for one business date use the identical start/end range. | NOT_EXECUTED |
| DATA-L0176 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | **Owner:** Analytics. **Dependencies:** tenancy/topology must supply an authoritative timezone; reporting must consume the same business-date definition. | NOT_EXECUTED |
| DATA-L0178 | P0-2 — the daily counter job also erases live people counts | D02 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0180 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ## P0-3 — durable footfall history silently drops crossing deltas | NOT_EXECUTED |
| DATA-L0182 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0184 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | The live counter receives every crossing delta, but the retained event history writes at most one row per line every five seconds. Deltas that arrive during the skipped interval are not accumulated into the next historical row. Therefore a report that sums historical `countIn` and `countOut` can undercount real footfall. | NOT_EXECUTED |
| DATA-L0186 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0188 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | Between 10:00:00 and 10:00:05, a door receives five updates: `1 in`, `1 in`, `1 out`, `2 in`, `1 in`. The true result is 5 entries and 1 exit. If only the first update is selected by the five-second sampler, history records 1 entry and misses the rest, while the live running total may still be 5/1. | NOT_EXECUTED |
| DATA-L0190 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0192 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | The immediate dashboard can look plausible, while a trend, hourly chart, report, or exported historical total is lower than the actual door traffic. The mismatch gets worse as event rate rises. | NOT_EXECUTED |
| DATA-L0194 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0196 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0197 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | { | NOT_EXECUTED |
| DATA-L0198 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "perimeterId": "cam-west-main-door", | NOT_EXECUTED |
| DATA-L0199 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "type": "footfall", | NOT_EXECUTED |
| DATA-L0200 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "count": 1, | NOT_EXECUTED |
| DATA-L0201 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "countIn": 1, | NOT_EXECUTED |
| DATA-L0202 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "countOut": 0, | NOT_EXECUTED |
| DATA-L0203 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "totalIn": 1245, | NOT_EXECUTED |
| DATA-L0204 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "totalOut": 1015, | NOT_EXECUTED |
| DATA-L0205 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement |   "ts": 1788506400000 | NOT_EXECUTED |
| DATA-L0206 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | } | NOT_EXECUTED |
| DATA-L0207 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0209 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | `countIn` and `countOut` look like a ledger, but this row is only a selected sample. The collection expires after 30 days. | NOT_EXECUTED |
| DATA-L0211 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0213 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | - History writes only when `now - lastWrite >= HISTORY_SAMPLE_INTERVAL_MS` in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L1975). | NOT_EXECUTED |
| DATA-L0214 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | - The footfall row stores only that flush’s `latestIn` and `latestOut`, rather than accumulated skipped deltas, in the same method. | NOT_EXECUTED |
| DATA-L0215 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | - The event schema describes `countIn`/`countOut` as a particular update and applies a 30-day TTL in [`services/analytics/src/models/perimeter-event.model.ts`](../../services/analytics/src/models/perimeter-event.model.ts). | NOT_EXECUTED |
| DATA-L0217 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0219 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | 1. Write an immutable, idempotent crossing event for every accepted device delta, using a source event identifier and a unique index such as `{tenantId, boundaryId, sourceEventId}`. | NOT_EXECUTED |
| DATA-L0220 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | 2. Keep sampled area readings as samples, but never use them as the exact crossing ledger. | NOT_EXECUTED |
| DATA-L0221 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | 3. Build hourly/daily rollups from the immutable crossing event stream. Retain raw events according to the product retention policy and use a separate, documented retention policy for aggregates. | NOT_EXECUTED |
| DATA-L0222 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | 4. The write path must batch efficiently, but preserve every delta and deduplicate retried inputs. | NOT_EXECUTED |
| DATA-L0223 | P0-3 — durable footfall history silently drops crossing deltas | D03 | primary requirement | 5. Mark all pre-cutover historical crossing reports as `sampled` / non-auditable. Do not claim an exact backfill where the missed deltas no longer exist. | NOT_EXECUTED |
| DATA-L0225 | P0-3 — durable footfall history silently drops crossing deltas | D03 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0227 | P0-3 — durable footfall history silently drops crossing deltas | D03 | source acceptance | - Send 1,000 deltas inside a five-second window, including duplicate delivery of 50 source event IDs. The durable ledger must contain 950 accepted unique events and the hourly rollup must equal their exact sums. | NOT_EXECUTED |
| DATA-L0228 | P0-3 — durable footfall history silently drops crossing deltas | D03 | source acceptance | - Retry the entire batch; totals must not change. | NOT_EXECUTED |
| DATA-L0229 | P0-3 — durable footfall history silently drops crossing deltas | D03 | source acceptance | - Compare real-time totals, hourly rollup, report totals, and export totals: all must agree for the cutover period. | NOT_EXECUTED |
| DATA-L0231 | P0-3 — durable footfall history silently drops crossing deltas | D03 | source acceptance | **Owner:** Analytics. **Dependencies:** device/ingest contract must always provide a stable source event ID or an explicitly documented idempotency key. | NOT_EXECUTED |
| DATA-L0233 | P0-3 — durable footfall history silently drops crossing deltas | D03 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0235 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ## P0-4 — similar analytics endpoints answer different questions under similar names | NOT_EXECUTED |
| DATA-L0237 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0239 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | There are two summary endpoints. One calls current occupancy the sum of direct readings from every perimeter. The other calls `trueOccupancy` the entry-minus-exit balance from configured mall entrances. They are both reasonable metrics in different contexts, but they are not interchangeable. One endpoint also falls back to summing every footfall line when no mall entrance is configured, which can count the same visitor multiple times. | NOT_EXECUTED |
| DATA-L0241 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0243 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | A shopper crosses a mall door, a corridor line, and a store door. If the mall-entry flag is missing, the fallback can treat the same one person as three visitors. Separately, direct cameras for an atrium and an overlapping corridor can each see 20 people; summing them as a mall count says 40 even when the same people are in both areas. | NOT_EXECUTED |
| DATA-L0245 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0247 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | Different screens, widgets, reports, or API clients can show different “occupancy” and “visitors” numbers for the same moment. The current Analytics page’s main card is already a mall balance, while its trend averages direct area readings. The UI labels need to state this instead of making the values appear to be one series. | NOT_EXECUTED |
| DATA-L0249 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0251 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0252 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | { | NOT_EXECUTED |
| DATA-L0253 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "type": "footfall", | NOT_EXECUTED |
| DATA-L0254 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "is_mall_entry": true, | NOT_EXECUTED |
| DATA-L0255 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "totalIn": 1245, | NOT_EXECUTED |
| DATA-L0256 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "totalOut": 1015 | NOT_EXECUTED |
| DATA-L0257 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | } | NOT_EXECUTED |
| DATA-L0258 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0260 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | and, separately: | NOT_EXECUTED |
| DATA-L0262 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0263 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | { | NOT_EXECUTED |
| DATA-L0264 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "type": "perimeter", | NOT_EXECUTED |
| DATA-L0265 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "label": "Food Court", | NOT_EXECUTED |
| DATA-L0266 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "latestCount": 87, | NOT_EXECUTED |
| DATA-L0267 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |   "lastUpdated": 1788509100000 | NOT_EXECUTED |
| DATA-L0268 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | } | NOT_EXECUTED |
| DATA-L0269 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0271 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | The first record supports a **mall occupancy estimate** only when the exterior boundary set is complete. The second supports **people inside Food Court now**. Neither record proves a sum of arbitrary zones equals whole-mall occupancy. | NOT_EXECUTED |
| DATA-L0273 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0275 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | - `/api/analytics/kpis` falls back from configured mall boundaries to all footfall lines and sums direct perimeters as `currentOccupancy` in [`services/analytics/src/services/analytics-queries.service.ts`](../../services/analytics/src/services/analytics-queries.service.ts#L204). | NOT_EXECUTED |
| DATA-L0276 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | - `/api/analytics/global-kpis` derives `trueOccupancy` only from `is_mall_entry` footfall records in the same file at [`#L297`](../../services/analytics/src/services/analytics-queries.service.ts#L297). | NOT_EXECUTED |
| DATA-L0277 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | - Trend aggregation averages direct perimeter `count` rows only, not entry-minus-exit balances, at [`#L532`](../../services/analytics/src/services/analytics-queries.service.ts#L532). | NOT_EXECUTED |
| DATA-L0278 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | - Both public routes exist under `/api/analytics` in [`services/api-gateway/src/api/analytics/analytics.controller.ts`](../../services/api-gateway/src/api/analytics/analytics.controller.ts). | NOT_EXECUTED |
| DATA-L0280 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0282 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | 1. Publish metric-specific endpoints or a typed response envelope. Do not return a bare `occupancy` field. | NOT_EXECUTED |
| DATA-L0283 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | 2. Remove the “all footfall” fallback. Missing boundary configuration must return `unknown` with a setup action, not an inflated count. | NOT_EXECUTED |
| DATA-L0284 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | 3. Restrict any sum of direct areas to an explicitly configured non-overlapping coverage set. Otherwise present named areas separately. | NOT_EXECUTED |
| DATA-L0285 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | 4. Update the UI copy: | NOT_EXECUTED |
| DATA-L0286 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |    - `Mall occupancy (estimate)` — “main-door entries minus exits”; show coverage and last update. | NOT_EXECUTED |
| DATA-L0287 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |    - `People inside now` — include the actual named area or perimeter. | NOT_EXECUTED |
| DATA-L0288 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement |    - `Footfall` — show crossings, never call it occupancy. | NOT_EXECUTED |
| DATA-L0289 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | primary requirement | 5. Version the response additively; migrate web, mobile, reporting, and external clients before removing legacy properties. | NOT_EXECUTED |
| DATA-L0291 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0293 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | - An unconfigured mall has `mall_occupancy_estimate: unknown`, not a sum of corridor/store crossings. | NOT_EXECUTED |
| DATA-L0294 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | - A configured complete mall boundary gives balance 230 for totals 1,245/1,015. | NOT_EXECUTED |
| DATA-L0295 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | - Two overlapping direct area cameras may appear as two named values but must not appear in a whole-mall total without an explicit coverage configuration. | NOT_EXECUTED |
| DATA-L0296 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | - Every screen and report can show the metric name, method, scope, unit, quality state, and update time. | NOT_EXECUTED |
| DATA-L0298 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | **Owner:** Analytics contract owner, API Gateway, web/mobile analytics consumers, Reports. | NOT_EXECUTED |
| DATA-L0300 | P0-4 — similar analytics endpoints answer different questions under similar names | D04 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0302 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ## P0-5 — Reports can calculate from its own empty copies instead of owner data | NOT_EXECUTED |
| DATA-L0304 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0306 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | The Reports service registers its own copies of camera, alert, perimeter, footfall, recording, live-state, and occupancy collections in the Reports database. The current task record states that these copies are not populated. One specific collection, `occupancy_events`, has no writer anywhere in the current repository. Reports therefore can generate a formally valid document containing false zeroes. It can also return 100% uptime when there are no camera-status rows at all. | NOT_EXECUTED |
| DATA-L0308 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0310 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | If a report window has no report-local camera status rows, the current code uses 100 as `systemUptimePct`. That does not mean every camera was healthy; it means no rows were available to measure. If `occupancy_events` is empty, occupancy charts have no factual source. | NOT_EXECUTED |
| DATA-L0312 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0314 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | An enterprise report can say “0 entries, 0 alerts, 100% uptime,” which looks like a clean operating day rather than “data unavailable.” This is particularly dangerous because reports are retained, exported, and used for business decisions. | NOT_EXECUTED |
| DATA-L0316 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0318 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0319 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | { | NOT_EXECUTED |
| DATA-L0320 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement |   "tenantId": "tenant-a", | NOT_EXECUTED |
| DATA-L0321 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement |   "cameraId": "cam-foodcourt-1", | NOT_EXECUTED |
| DATA-L0322 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement |   "floorId": "floor-1", | NOT_EXECUTED |
| DATA-L0323 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement |   "peopleCount": 87, | NOT_EXECUTED |
| DATA-L0324 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement |   "ts": 1788509100000 | NOT_EXECUTED |
| DATA-L0325 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | } | NOT_EXECUTED |
| DATA-L0326 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0328 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | This is the report-local `occupancy_events` shape. It is a direct people-count sample, not a footfall record. The repository-wide source review recorded no current writer for it. Its 30-day TTL also makes it unsuitable as a long-term report authority. | NOT_EXECUTED |
| DATA-L0330 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0332 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | - Reports registers `OccupancyEventEntity` and other copied domain models in [`services/reports/src/modules/shared-domain-imports.ts`](../../services/reports/src/modules/shared-domain-imports.ts#L7). | NOT_EXECUTED |
| DATA-L0333 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | - Reports reads the local occupancy model in [`services/reports/src/services/reports.service.ts`](../../services/reports/src/services/reports.service.ts#L1152). | NOT_EXECUTED |
| DATA-L0334 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | - The empty-row branch returns `systemUptimePct: 100` in [`services/reports/src/services/reports.service.ts`](../../services/reports/src/services/reports.service.ts#L679) and again in the analytics summary path at [`#L1842`](../../services/reports/src/services/reports.service.ts#L1842). | NOT_EXECUTED |
| DATA-L0335 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | - The current project task evidence documents the missing producers and empty report-local data at [`context/CURRENT_TASK.md`](../../context/CURRENT_TASK.md#L87). The `occupancy_events` schema itself is in [`services/reports/src/models/occupancy-event.model.ts`](../../services/reports/src/models/occupancy-event.model.ts). | NOT_EXECUTED |
| DATA-L0337 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0339 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | 1. Make Reports own only report definitions, run records, rendered output, delivery state, and report audit data. | NOT_EXECUTED |
| DATA-L0340 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | 2. Make Reports request a versioned, tenant-authorized report snapshot from the service that owns each metric. It must not read copied collections as another service’s database mirror. | NOT_EXECUTED |
| DATA-L0341 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | 3. If an owner cannot provide a metric with an acceptable quality state, render `Not available — reason`, not zero or 100%. | NOT_EXECUTED |
| DATA-L0342 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | 4. Remove or quarantine the orphan `occupancy_events` model after the owner-read contract is working. Do not add another writer merely to keep an incorrect duplicated authority alive. | NOT_EXECUTED |
| DATA-L0343 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | primary requirement | 5. Add a report `dataQuality` section listing source, coverage, freshness, missing metrics, and contract version. | NOT_EXECUTED |
| DATA-L0345 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0347 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | - A report for a tenant with no eligible data reads `Not available`, never `0` and never `100%`. | NOT_EXECUTED |
| DATA-L0348 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | - A report with Analytics-provided area count 87 and exact crossings 1,245/1,015 displays their distinct metric labels and methods. | NOT_EXECUTED |
| DATA-L0349 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | - A tenant-negative test proves Reports cannot obtain another tenant’s snapshot. | NOT_EXECUTED |
| DATA-L0350 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | - A report run records source contract versions and timestamps so a later audit can reproduce its inputs. | NOT_EXECUTED |
| DATA-L0352 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | **Owner:** Reports service owner, with Analytics, Alerts, Recordings, and Topology owners supplying read contracts. | NOT_EXECUTED |
| DATA-L0354 | P0-5 — Reports can calculate from its own empty copies instead of owner data | D05 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0356 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ## P1-6 — the declared database ownership map disagrees with active service configuration | NOT_EXECUTED |
| DATA-L0358 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0360 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | The repository has a central list meant to say which service owns which permanent database and collections. Several active services contradict it: IAM and Integration Hub have active Mongo databases that are absent from the list, while Legal is listed as PostgreSQL but its service configuration defaults to Mongo. This prevents a reliable answer to “who owns this data?” | NOT_EXECUTED |
| DATA-L0362 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0364 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | An operator prepares a backup, tenant deletion, access policy, or migration from the ownership catalogue. The catalogue tells them Legal is in PostgreSQL, while the service starts with a Mongo default. The operator can back up, encrypt, delete, or grant access to the wrong place. | NOT_EXECUTED |
| DATA-L0366 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0368 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | Usually nothing immediately. The failure appears later as missing data after a recovery, data surviving a deletion request, an outage during migration, or an audit that cannot prove where customer data lives. | NOT_EXECUTED |
| DATA-L0370 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0372 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | The relevant information is control data, not a customer event. It should be one canonical registry row per service, for example: | NOT_EXECUTED |
| DATA-L0374 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0375 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | { | NOT_EXECUTED |
| DATA-L0376 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement |   "service": "legal", | NOT_EXECUTED |
| DATA-L0377 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement |   "provider": "postgresql", | NOT_EXECUTED |
| DATA-L0378 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement |   "logicalDatabase": "veyviz_legal", | NOT_EXECUTED |
| DATA-L0379 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement |   "ownedCollectionsOrTables": ["legalDocuments", "legalAcceptances"], | NOT_EXECUTED |
| DATA-L0380 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement |   "runtimeConfigContract": "LEGAL_DB_URL_FILE", | NOT_EXECUTED |
| DATA-L0381 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement |   "owner": "Legal" | NOT_EXECUTED |
| DATA-L0382 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | } | NOT_EXECUTED |
| DATA-L0383 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0385 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | At present the central map and the active configuration do not agree on this row. | NOT_EXECUTED |
| DATA-L0387 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0389 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | - The ownership registry assigns Legal to PostgreSQL in [`libs/data-authority/src/database-authority.ts`](../../libs/data-authority/src/database-authority.ts#L312). | NOT_EXECUTED |
| DATA-L0390 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | - Legal’s runtime Mongo module defaults to `veyviz_legal` in [`services/legal/src/config/mongo.module.ts`](../../services/legal/src/config/mongo.module.ts#L43). | NOT_EXECUTED |
| DATA-L0391 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | - IAM defaults to `veyviz_iam` in [`services/iam/src/config/mongo.module.ts`](../../services/iam/src/config/mongo.module.ts#L45), but is absent from the registry. | NOT_EXECUTED |
| DATA-L0392 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | - Integration Hub enforces `veyviz_integration_hub` as its authority in [`services/integration-hub/src/config/mongo.module.ts`](../../services/integration-hub/src/config/mongo.module.ts#L42), but is absent from the registry. | NOT_EXECUTED |
| DATA-L0394 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0396 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | 1. Choose one canonical registry and generate service startup configuration and runbook inventory from it; do not maintain parallel hand-written truths. | NOT_EXECUTED |
| DATA-L0397 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | 2. Add every active persistent service, including IAM and Integration Hub. | NOT_EXECUTED |
| DATA-L0398 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | 3. Resolve Legal’s provider decision before any further migration work. A service must not have PostgreSQL in the authority registry and Mongo as its default runtime data store. | NOT_EXECUTED |
| DATA-L0399 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | 4. Enforce build-time and startup checks: a service must refuse to start if its configured provider/database does not match its registry entry. | NOT_EXECUTED |
| DATA-L0400 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | primary requirement | 5. Add owner, data classification, retention, backup/restore procedure, deletion participant, and permitted reader contracts for every data store. | NOT_EXECUTED |
| DATA-L0402 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0404 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | source acceptance | - CI compares all service database modules to the canonical registry and fails on additions, omissions, provider mismatch, or database-name mismatch. | NOT_EXECUTED |
| DATA-L0405 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | source acceptance | - A deployment manifest test proves each service receives only its own credential reference. | NOT_EXECUTED |
| DATA-L0406 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | source acceptance | - A tenant purge dry-run produces one complete participant list from the same registry and records an outcome per participant. | NOT_EXECUTED |
| DATA-L0408 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | source acceptance | **Owner:** Platform architecture / data governance, with every persistent-service owner accountable for their row. | NOT_EXECUTED |
| DATA-L0410 | P1-6 — the declared database ownership map disagrees with active service configuration | D06 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0412 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ## P1-7 — alert thresholds do not carry a unit and can be invalid in storage | NOT_EXECUTED |
| DATA-L0414 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0416 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | One shared threshold shape is used for people counts, queue lengths, dwell time in seconds, and percentages. The normal API validation caps every threshold at 100, but the stored database field is an untyped object and seed/direct writes can bypass that validation. The default dwell profile already needs 300 seconds, which proves 0–100 is not a universal rule. | NOT_EXECUTED |
| DATA-L0418 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0420 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | For dwell time, `high: 300` means “five minutes.” For camera availability, `high: 75` means “75 percent.” For queue length, `high: 25` means “25 people.” A generic UI slider cannot know which unit it is editing. A normal API write of 300 can be rejected by the shared 0–100 rule; a direct seed can still store it. | NOT_EXECUTED |
| DATA-L0422 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0424 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | Settings can describe a five-minute dwell rule as if it were a percentage, reject a valid dwell value, or show the wrong units. Alert severity can be inconsistent after seeded/configured data bypasses gateway validation. | NOT_EXECUTED |
| DATA-L0426 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0428 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0429 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | { | NOT_EXECUTED |
| DATA-L0430 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "key": "ai_rule_dwell_threshold", | NOT_EXECUTED |
| DATA-L0431 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "thresholds": { "low": 0, "medium": 60, "high": 300 } | NOT_EXECUTED |
| DATA-L0432 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | } | NOT_EXECUTED |
| DATA-L0433 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0435 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | The three numbers have no stored `metric`, `unit`, comparison rule, or version. `thresholds` is persisted as a generic Object rather than a nested numeric schema. | NOT_EXECUTED |
| DATA-L0437 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0439 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | - The stored alert type declares `thresholds` as `@Prop({ type: Object })` in [`services/alerts/src/models/alert-type.model.ts`](../../services/alerts/src/models/alert-type.model.ts#L43). | NOT_EXECUTED |
| DATA-L0440 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | - Gateway/shared validation limits `low`, `medium`, and `high` to 0–100 in [`libs/shared/src/domain/enums.ts`](../../libs/shared/src/domain/enums.ts#L14). | NOT_EXECUTED |
| DATA-L0441 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | - Default alert types use the same three properties for crowd count, queue count, dwell seconds (`high: 300`), and availability percentage in [`libs/shared/src/domain/alert-type.ts`](../../libs/shared/src/domain/alert-type.ts#L115). | NOT_EXECUTED |
| DATA-L0443 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0445 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | 1. Replace the generic shape in new data with a unit-tagged severity profile: | NOT_EXECUTED |
| DATA-L0447 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0448 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | { | NOT_EXECUTED |
| DATA-L0449 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "metric": "dwell_duration", | NOT_EXECUTED |
| DATA-L0450 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "unit": "seconds", | NOT_EXECUTED |
| DATA-L0451 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "comparison": "greater_than_or_equal", | NOT_EXECUTED |
| DATA-L0452 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "bands": [ | NOT_EXECUTED |
| DATA-L0453 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |     { "severity": "medium", "value": 60 }, | NOT_EXECUTED |
| DATA-L0454 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |     { "severity": "high", "value": 300 } | NOT_EXECUTED |
| DATA-L0455 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   ], | NOT_EXECUTED |
| DATA-L0456 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement |   "contractVersion": 2 | NOT_EXECUTED |
| DATA-L0457 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | } | NOT_EXECUTED |
| DATA-L0458 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0460 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | 2. Validate the profile in the service domain as well as the gateway. Seeder, migration, internal RPC, and direct writes must use the same validator. | NOT_EXECUTED |
| DATA-L0461 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | 3. Use per-metric bounds: percent 0–100; counts non-negative integers; duration non-negative seconds; no cross-metric shared cap. | NOT_EXECUTED |
| DATA-L0462 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | primary requirement | 4. Migrate existing rows with explicit known units and quarantine unknown custom rows for operator review. | NOT_EXECUTED |
| DATA-L0464 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0466 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | - A dwell rule accepts 300 seconds and displays `5 minutes`. | NOT_EXECUTED |
| DATA-L0467 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | - A camera availability rule accepts only 0–100 percent. | NOT_EXECUTED |
| DATA-L0468 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | - A direct/seed write with a string, inverted bands, unknown unit, or invalid value is rejected by the domain service. | NOT_EXECUTED |
| DATA-L0469 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | - The alert evaluator, settings UI, API, seed jobs, and audit payload all use the same contract version. | NOT_EXECUTED |
| DATA-L0471 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | **Owner:** Alerts and topology/rule configuration owners. **Dependencies:** all seed and internal-write code paths must be enumerated before cutover. | NOT_EXECUTED |
| DATA-L0473 | P1-7 — alert thresholds do not carry a unit and can be invalid in storage | D07 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0475 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ## P1-8 — the current state path is sized for a small estate and will not scale safely | NOT_EXECUTED |
| DATA-L0477 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0479 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | The analytics service keeps live state and sampling timestamps in in-process maps. It updates crossing rows one at a time, and the daily job reads and broadcasts every tenant’s rows in one pass. The code itself says that is safe only for “a handful of tenants, hundreds of rows each.” It is not an enterprise-scale design. | NOT_EXECUTED |
| DATA-L0481 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0483 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | If 2,000 cameras report at once, a 500 ms flush can execute a sequential database update for each crossing row. At the same time, a process restart loses its in-memory sampling map, changing which historical points are emitted. If multiple service replicas process the same inputs, each has a different map unless work is partitioned. | NOT_EXECUTED |
| DATA-L0485 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0487 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | At scale: delayed counts, gaps or spikes in history, uneven freshness between tenants, and a large all-tenant update/broadcast burst. In the worst case, dashboards may disagree briefly after a restart or traffic surge. | NOT_EXECUTED |
| DATA-L0489 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ### Data currently stored | NOT_EXECUTED |
| DATA-L0491 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | The persistent rows are normal counter/readings, but correctness also depends on volatile process-local structures: | NOT_EXECUTED |
| DATA-L0493 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ```ts | NOT_EXECUTED |
| DATA-L0494 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | lastKnownCounts: Map<string, number> | NOT_EXECUTED |
| DATA-L0495 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | footfallDeltaAccum: Map<string, { deltaIn: number; deltaOut: number }> | NOT_EXECUTED |
| DATA-L0496 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | pendingUpdates: Map<string, ...> | NOT_EXECUTED |
| DATA-L0497 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | lastHistoryTs: Map<string, number> | NOT_EXECUTED |
| DATA-L0498 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0500 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | Those values disappear on process restart and are not shared across replicas. | NOT_EXECUTED |
| DATA-L0502 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ### Source proof | NOT_EXECUTED |
| DATA-L0504 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | - The process-local maps are declared in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L330). | NOT_EXECUTED |
| DATA-L0505 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | - Footfall updates are issued inside a `for` loop using awaited `findOneAndUpdate` calls in the same service at [`#L1908`](../../services/analytics/src/services/analytics.service.ts#L1908). | NOT_EXECUTED |
| DATA-L0506 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | - The daily reset loads all tenant rows and its comment says the one-pass approach is safe for only a handful of tenants/hundreds of rows at [`#L2307`](../../services/analytics/src/services/analytics.service.ts#L2307). | NOT_EXECUTED |
| DATA-L0508 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0510 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | 1. Remove the all-tenant daily reset path as part of P0-2. | NOT_EXECUTED |
| DATA-L0511 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | 2. Partition ingest by a stable key such as `{tenantId, boundaryId}` so one logical input stream has one active consumer at a time. | NOT_EXECUTED |
| DATA-L0512 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | 3. Make idempotency and accepted-event state durable; no business correctness may depend on a process-local map surviving restart. | NOT_EXECUTED |
| DATA-L0513 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | 4. Batch writes with bounded bulk operations and back-pressure. Measure queue age, input lag, accepted/deduplicated/rejected counts, and per-tenant delay. | NOT_EXECUTED |
| DATA-L0514 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | primary requirement | 5. Retain only performance caches in memory. Rebuilding a cache must not change a historical total. | NOT_EXECUTED |
| DATA-L0516 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | ### Acceptance checks | NOT_EXECUTED |
| DATA-L0518 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | - Restart the analytics service mid-burst. Exact accepted crossing totals before/after restart remain equal to the source-event ledger. | NOT_EXECUTED |
| DATA-L0519 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | - Run two consumer replicas in a controlled partitioning test; each source event is accepted exactly once. | NOT_EXECUTED |
| DATA-L0520 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | - Load test the agreed enterprise camera/event profile and publish p95 ingest delay, database write time, tenant fairness, and dashboard freshness. | NOT_EXECUTED |
| DATA-L0521 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | - A single tenant surge must not delay another tenant’s measurement updates beyond the agreed SLO. | NOT_EXECUTED |
| DATA-L0523 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | **Owner:** Analytics platform. **Dependencies:** capacity targets must be agreed before implementation; no hard-coded “small estate” assumptions remain in the critical path. | NOT_EXECUTED |
| DATA-L0525 | P1-8 — the current state path is sized for a small estate and will not scale safely | D08 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0527 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ## P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | NOT_EXECUTED |
| DATA-L0529 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ### Plain statement | NOT_EXECUTED |
| DATA-L0531 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | A small/cheap LLM is useful for turning a business question into a short explanation. It is not reliable enough to infer whether `300` means seconds, whether `latestCount` means a balance or recent activity, whether two areas overlap, or whether data is stale. The current ambiguous fields force the model to guess exactly the facts it must not guess. | NOT_EXECUTED |
| DATA-L0533 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ### Concrete example | NOT_EXECUTED |
| DATA-L0535 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | Question: “How many people are in the mall and why did it change?” | NOT_EXECUTED |
| DATA-L0537 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | Unsafe retrieval gives a lightweight model raw documents containing `latestCount: 4`, `totalIn: 1245`, a Food Court `latestCount: 87`, and threshold `high: 300`. It may answer “4 people” or call 300 a percentage. | NOT_EXECUTED |
| DATA-L0539 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | Safe retrieval gives it this verified fact bundle: | NOT_EXECUTED |
| DATA-L0541 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ```json | NOT_EXECUTED |
| DATA-L0542 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | { | NOT_EXECUTED |
| DATA-L0543 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "metric": "mall_occupancy_estimate", | NOT_EXECUTED |
| DATA-L0544 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "value": 230, | NOT_EXECUTED |
| DATA-L0545 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "unit": "people", | NOT_EXECUTED |
| DATA-L0546 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "calculation": "entry_exit_balance", | NOT_EXECUTED |
| DATA-L0547 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "scope": { "kind": "mall", "label": "City Centre Mall" }, | NOT_EXECUTED |
| DATA-L0548 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "quality": { "state": "good", "inputCoverage": 100 }, | NOT_EXECUTED |
| DATA-L0549 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "explanationFacts": { "entries": 1245, "exits": 1015 }, | NOT_EXECUTED |
| DATA-L0550 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   "observedAt": "2026-09-04T10:05:00+05:30" | NOT_EXECUTED |
| DATA-L0551 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | } | NOT_EXECUTED |
| DATA-L0552 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0554 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | The model can safely say: “Estimated mall occupancy is 230 people, based on 1,245 entries minus 1,015 exits. Updated at 10:05.” | NOT_EXECUTED |
| DATA-L0556 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ### What a user could see | NOT_EXECUTED |
| DATA-L0558 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | Answers become explainable and consistent with the screen: the model names the scope, method, quality, and time. When data is incomplete it says so instead of inventing a number. | NOT_EXECUTED |
| DATA-L0560 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ### Data required for retrieval | NOT_EXECUTED |
| DATA-L0562 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | Create a tenant-scoped, access-controlled **fact view**, not a copy of raw operational documents. Each row/document must contain the `MeasurementV2` fields plus an immutable source reference and an authorization scope. Retrieve by deterministic filters first: | NOT_EXECUTED |
| DATA-L0564 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ```ts | NOT_EXECUTED |
| DATA-L0565 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | { | NOT_EXECUTED |
| DATA-L0566 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   tenantId, | NOT_EXECUTED |
| DATA-L0567 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   allowedSiteIds, | NOT_EXECUTED |
| DATA-L0568 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   allowedCameraIds, | NOT_EXECUTED |
| DATA-L0569 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   metric, | NOT_EXECUTED |
| DATA-L0570 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   scopeId, | NOT_EXECUTED |
| DATA-L0571 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   observedAtRange, | NOT_EXECUTED |
| DATA-L0572 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement |   qualityState | NOT_EXECUTED |
| DATA-L0573 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | } | NOT_EXECUTED |
| DATA-L0574 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ``` | NOT_EXECUTED |
| DATA-L0576 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | Use semantic/vector search only to find narrative documents, labels, runbooks, and previously approved explanations. Do not use it to choose numerical values, cross tenant boundaries, or calculate totals. | NOT_EXECUTED |
| DATA-L0578 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | ### Required correction | NOT_EXECUTED |
| DATA-L0580 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | 1. Build a deterministic retrieval tool that accepts only allow-listed metrics, scopes, ranges, and aggregation types, then returns typed facts from owner APIs/materialized read models. | NOT_EXECUTED |
| DATA-L0581 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | 2. Give the LLM a constrained answer schema requiring `metric`, `value`, `unit`, `scope`, `method`, `observedAt`, `quality`, and source references. | NOT_EXECUTED |
| DATA-L0582 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | 3. The application, not the LLM, performs arithmetic, timezone conversion, access control, and freshness/coverage decisions. | NOT_EXECUTED |
| DATA-L0583 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | 4. Require the LLM to answer “not available” when quality is `unknown`, `stale`, or `incomplete` for the requested use case. | NOT_EXECUTED |
| DATA-L0584 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | primary requirement | 5. Log question intent, retrieved fact IDs, contract version, answer, and model version without storing unnecessary personal/biometric content. | NOT_EXECUTED |
| DATA-L0586 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | ### Trade-off and acceptance checks | NOT_EXECUTED |
| DATA-L0588 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | \| Choice \| Benefit \| Cost / guardrail \| | NOT_EXECUTED |
| DATA-L0589 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | \| --- \| --- \| --- \| | NOT_EXECUTED |
| DATA-L0590 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | \| Lightweight LLM + typed fact tool \| Low latency/cost; consistent summaries \| Cannot perform unconstrained database reasoning; deterministic code owns calculations \| | NOT_EXECUTED |
| DATA-L0591 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | \| Larger model over raw data \| More flexible wording \| Still cannot repair ambiguous data; higher cost and higher hallucination/privacy risk \| | NOT_EXECUTED |
| DATA-L0592 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | \| No LLM for numeric answers \| Maximum correctness \| Less conversational; use templates for common questions \| | NOT_EXECUTED |
| DATA-L0594 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | - A test suite asks 100 variants of “people in mall,” “Food Court count,” “today’s entries,” and “dwell threshold.” Every numeric answer matches the typed fact view exactly. | NOT_EXECUTED |
| DATA-L0595 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | - Cross-tenant and unauthorized-scope prompts return no facts. | NOT_EXECUTED |
| DATA-L0596 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | - A stale direct reading yields “not available/freshness issue,” never a confident count. | NOT_EXECUTED |
| DATA-L0597 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | - Evaluation tracks factual accuracy, unsupported-number rate, p95 answer latency, cost per answer, and abstention correctness—not only answer fluency. | NOT_EXECUTED |
| DATA-L0599 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | **Owner:** AI/retrieval platform, consuming owner-approved Analytics/Alerts/Reports fact contracts. **Non-negotiable:** an LLM is never the source of truth for a metric. | NOT_EXECUTED |
| DATA-L0601 | P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records | D09 | source acceptance | --- | NOT_EXECUTED |
| DATA-L0603 | Delivery sequence | E12 | source migration phase | ## Delivery sequence | NOT_EXECUTED |
| DATA-L0605 | Delivery sequence | E12 | source migration phase | ### Phase 0 — freeze meaning before changing data | NOT_EXECUTED |
| DATA-L0607 | Delivery sequence | E12, D01, D05 | source migration phase | 1. Publish a metric dictionary signed off by Product, Analytics, Reports, and UI owners. | NOT_EXECUTED |
| DATA-L0608 | Delivery sequence | E12, D01 | source migration phase | 2. Decide the complete exterior boundary configuration and opening-baseline policy for every mall/site that wants a mall estimate. | NOT_EXECUTED |
| DATA-L0609 | Delivery sequence | E12, D02 | source migration phase | 3. Declare the tenant/site timezone and business-day start authority. | NOT_EXECUTED |
| DATA-L0610 | Delivery sequence | E12, D05 | source migration phase | 4. Disable or label any UI/report number whose scope/method cannot be stated truthfully. | NOT_EXECUTED |
| DATA-L0612 | Delivery sequence | E12 | source migration phase | ### Phase 1 — add exact data without breaking existing screens | NOT_EXECUTED |
| DATA-L0614 | Delivery sequence | E12, D01, D03 | source migration phase | 1. Add `MeasurementV2`, immutable crossing events, direct-reading freshness, and daily rollup schemas. | NOT_EXECUTED |
| DATA-L0615 | Delivery sequence | E12, D03 | source migration phase | 2. Add idempotency constraints and indexes before enabling writes. | NOT_EXECUTED |
| DATA-L0616 | Delivery sequence | E12 | source migration phase | 3. Dual-write old fields and new facts; do not read the new facts in customer-facing screens yet. | NOT_EXECUTED |
| DATA-L0617 | Delivery sequence | E12, D03 | source migration phase | 4. Emit reconciliation telemetry comparing old live totals, new ledger totals, and input event counts. | NOT_EXECUTED |
| DATA-L0619 | Delivery sequence | E12 | source migration phase | ### Phase 2 — validate and switch reads | NOT_EXECUTED |
| DATA-L0621 | Delivery sequence | E12 | source migration phase | 1. Run controlled tenant canaries with an agreed door/camera test script. | NOT_EXECUTED |
| DATA-L0622 | Delivery sequence | E12 | source migration phase | 2. Fix any mismatch; do not average or silently smooth it away. | NOT_EXECUTED |
| DATA-L0623 | Delivery sequence | E12, D05, D04 | source migration phase | 3. Switch web, mobile, reporting, and exports to the versioned typed contract. | NOT_EXECUTED |
| DATA-L0624 | Delivery sequence | E12, D05 | source migration phase | 4. Make Reports use owner-provided snapshots and render unavailable data honestly. | NOT_EXECUTED |
| DATA-L0626 | Delivery sequence | E12 | source migration phase | ### Phase 3 — retire unsafe paths | NOT_EXECUTED |
| DATA-L0628 | Delivery sequence | E12, D02 | source migration phase | 1. Stop daily reset of live state. | NOT_EXECUTED |
| DATA-L0629 | Delivery sequence | E12, D04 | source migration phase | 2. Remove the all-footfall fallback and legacy generic occupancy fields from new clients. | NOT_EXECUTED |
| DATA-L0630 | Delivery sequence | E12, D05 | source migration phase | 3. Remove/quarantine report-local foreign models, including the orphan occupancy model, after an auditable retention decision. | NOT_EXECUTED |
| DATA-L0631 | Delivery sequence | E12, D07 | source migration phase | 4. Migrate unitless threshold data; reject legacy direct writes once every known path uses the domain validator. | NOT_EXECUTED |
| DATA-L0632 | Delivery sequence | E12, D04 | source migration phase | 5. Delete legacy readers only after a retention period, reconciliation sign-off, and rollback window. | NOT_EXECUTED |
| DATA-L0634 | Release gates | E12 | source release gate | ## Release gates | NOT_EXECUTED |
| DATA-L0636 | Release gates | E12 | source release gate | A change must not be considered ready until all of these are true: | NOT_EXECUTED |
| DATA-L0638 | Release gates | E12, D01 | source release gate | - Metric contract tests prove unit, scope, calculation method, timezone, and quality state for every returned measurement. | NOT_EXECUTED |
| DATA-L0639 | Release gates | E12, D03, D08 | source release gate | - Event idempotency and restart tests prove exact crossing totals survive retry, restart, and replica failover. | NOT_EXECUTED |
| DATA-L0640 | Release gates | E12, D02, D05 | source release gate | - Day-boundary tests prove live counts do not become zero merely because the reporting day changes. | NOT_EXECUTED |
| DATA-L0641 | Release gates | E12, D05 | source release gate | - Report test proves missing inputs render unavailable, never false zero/100%. | NOT_EXECUTED |
| DATA-L0642 | Release gates | E12, D06 | source release gate | - Database registry CI proves every persistent service has one declared authority that matches runtime configuration. | NOT_EXECUTED |
| DATA-L0643 | Release gates | E12, D05, E11 | source release gate | - Tenant-negative tests prove no fact, report snapshot, or retrieval answer crosses authorization boundaries. | NOT_EXECUTED |
| DATA-L0644 | Release gates | E12, E11, D08 | source release gate | - Load tests meet the agreed tenant-fairness and freshness SLOs at the intended camera/event volume. | NOT_EXECUTED |
| DATA-L0645 | Release gates | E12, D09 | source release gate | - Lightweight-LLM evaluation proves every number comes from a cited typed fact, or the answer abstains. | NOT_EXECUTED |
| DATA-L0647 | Decisions required from engineering leadership | E12 | source owner decision | ## Decisions required from engineering leadership | NOT_EXECUTED |
| DATA-L0649 | Decisions required from engineering leadership | E12, D01, D04 | source owner decision | 1. Approve the canonical meaning of **mall occupancy estimate**: exterior entry/exit balance plus opening-baseline policy, with no misleading fallback. | NOT_EXECUTED |
| DATA-L0650 | Decisions required from engineering leadership | E12, D06, D01, D03, D05 | source owner decision | 2. Name the authoritative provider for direct area count, exact crossing ledger, rollups, report snapshots, and database ownership registry. | NOT_EXECUTED |
| DATA-L0651 | Decisions required from engineering leadership | E12, E11, D03, D05 | source owner decision | 3. Choose retention periods for raw crossing events, direct reading samples, daily rollups, report input snapshots, and evidence/audit records. | NOT_EXECUTED |
| DATA-L0652 | Decisions required from engineering leadership | E12, D08 | source owner decision | 4. Set capacity targets: cameras, maximum crossing events/second, tenants, p95 freshness, and report window size. | NOT_EXECUTED |
| DATA-L0653 | Decisions required from engineering leadership | E12, D04 | source owner decision | 5. Approve the API-versioning window and the legacy-field removal date. | NOT_EXECUTED |
