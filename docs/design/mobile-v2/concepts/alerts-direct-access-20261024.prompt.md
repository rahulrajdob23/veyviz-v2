# Alerts direct-access UI concept — 24 October 2026

Generated with built-in image_gen (ui-mockup). Image: `alerts-direct-access-20261024.png`.

Concept only. No application implementation or runtime behavior changed. Data and counts are fictional. Security / Operations / Managers mappings are suggested persona defaults, not verified role contracts. Remembered time windows, saved views, floor facets, scope-wide type discovery and direct evidence entry require implementation/capability verification. The source supplied Operational and Suspicious categories, design tokens, and existing category/severity/location/time query context; no runtime acceptance is claimed.

Interaction intent: start with permitted alerts; keep recent/history and active scope explicit; default time is an illustrative remembered 2h; presets are rolling windows by occurrence time. Older unresolved critical alerts use a separately labeled notice outside current-window counts. History retains filters and uses absolute timestamps. Location search scales without mandatory hierarchical navigation. Severity sorting is explicit and uses most recent occurrence within each level. Empty results must retain filters and offer reset without widening authorization. No promise of history beyond retention or unsupported evidence availability. Returning from evidence should restore list and scroll position.

## Final generation prompt

Use case: ui-mockup
Asset type: High-fidelity Veyviz mobile Alerts tab design proposal. Generate one crisp landscape design board with THREE large, legible Android mobile screen mockups side-by-side on a restrained light neutral background. Flat front-on UI, no perspective, no hands, no device photography. Give each screen a modest caption above. This is a visual UX concept, not a screenshot of implemented software.
Primary request: Minimize taps for people with different roles to reach the alert they care about across many sites, dynamically many floors/zones/cameras, two existing alert categories (Operational and Suspicious), many alert types and severity levels. Recent means the user's chosen rolling 1h / 2h / 24h window, with remembered preference. History is occasional, deliberate date range access. Show alert feed first, optional facets, never mandatory site-to-floor-to-zone-to-camera drilling.
Style: Shippable, polished, Android-first surveillance mobile app. Inter typography, clean icons with text labels, white cards, background #F3F5F9, near-black #151A23 text, vivid royal blue #2856FF selection. Red #CD1F24 Critical, burnt orange #B54717 High, amber Medium. Severity uses explicit words and distinct alert icons as well as color. Minimum-looking 44dp touch targets, readable body text, 16px gutters, subtle borders, restrained 12px rounded corners. Mature, calm and information-rich, no gradients, no glassmorphism, no neon, no decorative charts. Three mobile screens tall 9:19 proportions with consistent scale; board wide enough to fit them with generous gutters. Very high resolution and crisp text.
Screen 1 caption: "01 / Relevant alerts, immediately"
Show a normal Alerts feed:
status bar 14:30; top title "Alerts", small profile avatar and filter sliders icon with small badge 2. Single scope line "All permitted sites" with chevron; helper "Your access only".
Segmented control "Recent" (selected blue) and "History".
Immediately under it, a compact time row containing "1h", "2h" (selected), "24h", and "Custom". Tiny date line "Today · 12:30–14:30 IST". Ensure date/time line remains readable.
One category rail with "All" selected, "Operational", "Suspicious".
One severity rail "All" selected, "Critical 3", "High 7", "More". Counts represent current filters and time window.
Single rounded search field "Search alert, type or location" with search icon.
Subtle slim amber notice "2 older critical alerts" and right-aligned "Review" arrow. This notice refers to unresolved critical alerts outside selected recent window; keep it visually separate from current results.
List heading "12 alerts" at left, "Critical first" with sort icon at right.
Show three clear alert cards, each directly tappable with small realistic CCTV still thumbnail, explicit severity and category badges, title, plain human place chain, camera label, status and occurrence time. No IDs:
card 1 red "Critical" and gray "Suspicious", title "Intrusion detected", location "North Tower · Floor 3 · East wing", camera "Corridor 03", footer "New · 14:28 · 2 min ago", clear small play-overlay on thumbnail and blue "View evidence" text button.
card 2 red "Critical" and gray "Operational", title "Emergency exit blocked", location "North Tower · Ground floor · Lobby", camera "Exit 02", footer "New · 14:21 · 9 min ago", thumbnail and same direct evidence action.
card 3 orange "High" and gray "Suspicious", title "Loitering detected", location "South Tower · Floor 1 · Loading bay", footer "Acknowledged · 14:12", compact thumbnail. It can continue below fold naturally.
Bottom navigation "Home", "Live", "Alerts" (blue selected), "More". No extra tabs.

Screen 2 caption: "02 / One place to narrow the feed"
Same app, Alerts dimmed behind a nearly full-height bottom sheet titled "Filter alerts", close icon, "Reset" text. No chained dropdowns that force navigation levels. All filter facets remain independent:
"Category" with All / Operational / Suspicious selectable chips.
"Alert type" with a compact search field "Find a type…" and visible multiselect chips "Intrusion", "Loitering", "Blocked exit", plus "More types".
"Location" with universal search field "Find site, floor, zone or camera". A selected removable token "Floor 3 · North Tower ×". Under it two useful contextual search results with hierarchy labels and checkboxes: "East wing" second line "North Tower · Floor 3 · Zone"; "Corridor 03" second line "North Tower · Floor 3 · East wing · Camera". This visually explains scalable search; don't draw dozens of floor or camera chips.
"Severity" with All / Critical / High / Medium / Low chips, Critical selected.
"Status" with New / Acknowledged / Resolved chips, New selected.
Near bottom understated "Save as view" bookmark link to reuse frequent filter combinations.
Sticky bottom blue CTA "Show 3 alerts".
Keep this screen uncluttered, well spaced; no invented capability warning or disabled actions.

Screen 3 caption: "03 / History without losing context"
Same Alerts interface, scope "North Tower" as authorized selected scope.
Segmented Recent / History with History selected.
Visible date range button with calendar icon "20–23 Oct 2026" and "Edit".
Category rail All / Operational / Suspicious; Operational selected.
Search bar contains "Blocked exit" with x to clear.
Visible removable active filters "Floor 3 ×", "All statuses ×". Modest "Clear filters" text. Any removed filter broadens only within authorized scope.
Summary "8 alerts · 20–23 Oct" and sort "Newest first". No word 'now' or rolling relative times in historical mode.
Show one expanded alert card with orange "High", gray "Operational", "Emergency exit blocked", place "North Tower · Floor 3 · East wing", camera "Corridor 03", absolute date "23 Oct 2026 · 16:42 IST", clearly labeled status "Resolved". Embedded wide realistic CCTV thumbnail with play affordance and timestamp overlay. Direct blue button "Play evidence". A subtle line "Opened from filtered results" communicates preserved context.
Second compact historical row visible below with same title, absolute time "22 Oct 2026 · 09:18 IST", status "Acknowledged".
Bottom navigation Home / Live / Alerts / More.

Below all three screens, one concise proposal note in smaller but readable text:
"Suggested defaults: Security → Suspicious • Operations → Operational • Managers → All"
Second small note:
"Defaults are editable. Access never changes. Time and filters stay visible."
These are proposed role defaults, not an in-app role switch or implemented role contract.
Constraints: Exactly TWO categories Operational and Suspicious plus All. Types and criticality are independent facets. Floors, zones, cameras are dynamic searchable entities. Role defaults must not imply permission widening. One tap from visible card to evidence; filters optional. Current-window counts must not include older critical notice. Time period clearly visible; History uses absolute dates. No unseen archive beyond retention promises. No admin/configure/assign/resolve controls, no fake role-switch UI, no decorative metrics. All data fictional examples. Render all supplied labels cleanly.

