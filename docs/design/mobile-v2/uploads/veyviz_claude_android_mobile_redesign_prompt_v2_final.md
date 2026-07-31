# CLAUDE MOBILE DESIGN PROMPT — VEYVIZ ANDROID REDESIGN V1

## Role

Act as a principal mobile product designer and senior React Native/Expo engineer with deep experience designing trustworthy surveillance, property-management, business-operations, fintech-style executive dashboards, and consumer mobile applications.

You are responsible for creating a completely new Android-first Veyviz mobile experience from first principles.

Do not copy, reskin, refactor, or visually imitate the current Veyviz mobile screens. Treat all current screen layouts, component arrangements, navigation structures, colors, cards, typography, and visual hierarchy as rejected design references.

You may reuse existing domain concepts, existing typed API contracts, and existing secure runtime services. You must not reuse the current screen design.

---

# 1. Product context

## 1.1 What Veyviz is

Veyviz is a multi-tenant video intelligence and remote operational visibility platform.

It connects to CCTV cameras, NVRs, video streams, alerting systems, recordings, license-plate recognition, Watchlists, operational analytics, notifications, and reports.

Veyviz is not only a CCTV viewer. Its purpose is to help a person understand what is happening across places they own, invest in, operate, or are responsible for—without being physically present.

The product may serve:

- a homeowner with multiple residences or rental properties;
- a family monitoring a home, elderly parents, children, staff, entrances, and vehicles;
- a businessman owning several shops, warehouses, restaurants, construction sites, offices, farms, or factories;
- an investor with little day-to-day visibility into multiple companies;
- an owner managing businesses across different industries, cities, states, or countries;
- a regional manager responsible for several sites;
- an operator or security manager who needs more detail than the owner.

The product must support both simple home accounts and complex multi-business portfolios without creating two different applications.

## 1.2 Core user problem

The primary user has invested money in businesses, properties, warehouses, shops, offices, or other sites but cannot physically observe all of them.

The application must quickly answer:

1. Is everything safe and operating normally?
2. What needs my attention now?
3. What changed since I last checked?
4. Which business, property, region, or site has unusual activity?
5. Can I verify the situation immediately using Live video, evidence, or recordings?
6. Can I contact the responsible team or review the incident without technical knowledge?
7. Are important people, vehicles, deliveries, entrances, and operational areas being monitored?

The user is not a CCTV engineer. The application must communicate in normal owner/operator language.

## 1.3 Product capabilities

Design the mobile experience around these capabilities:

- secure account access;
- username/email and password login;
- optional fingerprint-based unlock after the first successful login;
- multiple accounts or business workspaces;
- multiple businesses;
- multiple business verticals;
- multiple regions;
- multiple sites or properties;
- multiple floors, zones, agents, and cameras;
- portfolio-level overview;
- business-level overview;
- site-level overview;
- Live camera previews;
- fullscreen Live video;
- camera details and status;
- Alerts and incidents;
- Alert thumbnails;
- Alert still evidence;
- Alert video evidence when available;
- related recordings;
- recordings list and playback;
- operational analytics;
- camera availability analytics;
- alert analytics;
- occupancy analytics where supported;
- license-plate and vehicle activity;
- Watchlist people and recent matches where authorized;
- notifications;
- reports;
- settings;
- support information.

Capabilities are site- and role-dependent. Unsupported features must be hidden rather than displayed as dead or permanently disabled controls.

## 1.4 Existing technology context

The candidate application is Android-first and built with:

- React Native;
- Expo;
- TypeScript;
- Expo Router;
- reusable services from `@veyviz/mobile-runtime`;
- typed Mobile API contracts;
- protected media routes;
- secure local storage;
- WebRTC/WHEP Live video.

Target implementation area:

```text
apps/mobile-next
```

Reusable non-UI runtime:

```text
libs/mobile-runtime
```

Legacy reference application:

```text
apps/mobile
```

Do not modify or delete the legacy application during this design task.

## 1.5 Current candidate package safety

Keep the redesign on the preview package during design and review:

```text
ai.veyviz.mobile.next.preview
```

Do not change it to the customer package ID.

---

# 2. Design objective

Create a calm, premium, highly visual mobile command center that makes a non-technical owner feel:

- informed;
- in control;
- reassured;
- able to act quickly;
- confident that the information is truthful.

The application must not look like:

- a developer dashboard;
- a server-monitoring console;
- a compressed desktop Web application;
- a generic AI-generated admin template;
- a CCTV installer tool;
- a collection of unrelated cards;
- a screen full of IDs, technical states, and diagnostics.

The experience must feel closer to a premium banking, travel, smart-home, and executive-operations application.

---

# 3. Design principles

Apply these rules consistently.

## 3.1 Goal-first hierarchy

Every screen must have:

- one primary user goal;
- one visually dominant action or information group;
- progressive disclosure for secondary information;
- no duplicated actions.

## 3.2 Thumb-zone behavior

Place frequent actions in the lower two-thirds of the screen.

Use bottom sheets for filters, actions, and selection.

Avoid placing essential actions only in the top-right corner.

## 3.3 8-point spacing system

Use only:

```text
4, 8, 12, 16, 24, 32, 48, 64
```

as standard spacing values.

Use 16px as the most common screen gutter.

Use 16–24px card padding.

## 3.4 Typography

Use one font family.

Preferred:

```text
Inter
```

or the native system font when implementation simplicity is more important.

Use no more than:

- four font sizes per screen;
- two primary font weights;
- one monospace/number treatment for important metrics.

Values must be more prominent than their labels.

## 3.5 Color system

Create a tokenized light and dark theme.

Primary design direction:

- calm neutral base;
- deep graphite or warm white surfaces;
- cobalt/royal blue as the primary action color;
- teal or green for healthy/current;
- amber for attention;
- red only for urgent or dangerous states;
- purple only for Watchlist/AI intelligence where needed.

Follow a 60/30/10 distribution:

- 60% neutral base;
- 30% surfaces/text;
- 10% accent/status.

Do not use strong gradients everywhere.

Do not rely on color alone to communicate state.

## 3.6 Media treatment

Live video and evidence are primary content, not decorative thumbnails.

Use:

- large readable previews;
- truthful loading/paused/unavailable states;
- camera name and human location;
- subtle overlays that do not cover critical video areas.

## 3.7 Human language

Use:

```text
Needs attention
Camera unavailable
Live view paused
Evidence is being prepared
No recent incidents
Last seen 4 minutes ago
Submitted to messaging service
```

Do not use ordinary customer-facing terms such as:

```text
authoritative owner
bounded result
contract unavailable
upstream service
WHEP
SDP
ICE
retry_dead
SMTP
AiSensy
raw exception
camera resource ID
agent ID
```

Technical information may exist only in an optional Support Details view for authorized users.

## 3.8 Accessibility

- minimum 44×44pt tap targets;
- accessible labels for all icons;
- status communicated with icon, text, and color;
- support Android font scaling;
- support screen reader order;
- support reduced motion;
- sufficient contrast;
- do not place text over busy video without a contrast surface.

## 3.9 Responsive design

Design and test for:

```text
360×800  — Samsung Galaxy F22 class
375×812  — compact phone
393×873  — modern Android phone
800×1280 — tablet
```

Test font scale:

```text
1.0
1.3
1.5
2.0
```

Do not allow text overlap or clipped actions.

---

# 4. User modes

Do not build separate applications. Use progressive complexity.

## 4.1 Home user

The app should emphasize:

- property safety;
- family or staff activity;
- entrances;
- vehicles;
- urgent Alerts;
- simple Live access;
- recent events.

Avoid enterprise terminology.

## 4.2 Business owner

The app should emphasize:

- portfolio overview;
- businesses and regions;
- sites requiring attention;
- operational incidents;
- unusual activity;
- camera availability;
- vehicle activity;
- evidence and reports.

## 4.3 Operator or security manager

The app may expose:

- denser Alert lists;
- acknowledgement;
- exact camera filters;
- Watchlist details;
- recordings;
- more detailed status.

Use role-aware density and actions, not separate visual products.

---

# 5. New information architecture

Use a maximum of five primary bottom tabs.

## 5.1 Bottom navigation

Design:

```text
Home
Live
Alerts
Insights
More
```

### Home

Portfolio and current-attention overview.

### Live

Camera previews and fullscreen Live.

### Alerts

All active incidents and Alert evidence.

### Insights

Analytics, vehicle activity, Watchlist activity, and trends.

### More

Recordings, Reports, Notifications, Settings, Help, and account switching.

Do not put every feature in the bottom bar.

## 5.2 Hierarchy

```text
Account
  └── Portfolio
        ├── Business / Property
        │     └── Region
        │           └── Site
        │                 ├── Floor
        │                 ├── Zone
        │                 └── Camera
        └── Cross-portfolio Alerts and Insights
```

The user must always understand the current scope.

Use a scope selector that can show:

```text
All businesses
Business
Region
Site
```

Never display internal IDs as scope labels.

---

# 6. Authentication and fingerprint requirements

## 6.1 Username/password login

Design a clean, trustworthy login screen containing:

- Veyviz brand;
- username/email field;
- password field;
- show/hide password;
- Sign In primary action;
- Forgot Password;
- Switch Account when applicable;
- clear offline/error states;
- privacy and security reassurance.

Do not crowd the login screen with product metrics or promotional banners.

## 6.2 Fingerprint enablement

Fingerprint is an optional local secure unlock, not a replacement for initial server authentication.

Flow:

1. User signs in successfully with username/email and password.
2. App shows a calm prompt:

   ```text
   Use fingerprint next time?
   Unlock Veyviz faster on this device.
   Your password is not stored.
   ```

3. Actions:

   ```text
   Enable fingerprint
   Not now
   ```

4. Store only the protected session authority needed for later unlock.
5. Never store the password.
6. Never send fingerprint data to the Veyviz server.

## 6.3 Returning biometric unlock

Design a separate lock screen:

- account name;
- selected business/property;
- fingerprint icon;
- `Unlock Veyviz`;
- `Use password instead`;
- `Switch account`;
- subtle security explanation.

On app launch:

- automatically show the system biometric prompt when enabled;
- allow manual retry;
- show password fallback after cancellation, lockout, missing enrollment, or failure.

## 6.4 Biometric settings

Settings must include:

```text
Fingerprint unlock        On / Off
Require unlock after      Immediately / 1 min / 5 min / 15 min
```

Disabling fingerprint must require biometric confirmation or password reauthentication.

## 6.5 Security behavior

Use:

```text
expo-local-authentication
expo-secure-store
```

Design and implement for Android strong biometric authentication where available.

Handle:

- no biometric hardware;
- fingerprint not enrolled;
- biometric lockout;
- user cancellation;
- enrollment changed;
- device passcode fallback;
- session expired;
- logout;
- account switch.

When biometric enrollment changes and the protected key becomes unreadable, require username/password login again.

Test fingerprint in a development or release build, not as a purely visual mock.

---

# 7. Required screen set

Design every screen from zero.

## Group A — Access and onboarding

### A1. Splash / secure bootstrap

Purpose:

- restore session;
- validate local secure state;
- avoid flashing the login screen unnecessarily.

States:

- loading;
- offline;
- expired;
- signed out;
- authenticated.

### A2. Account discovery

Input:

- username/email.

Outcome:

- discover available business workspaces;
- continue to password.

### A3. Password login

Follow Section 6.1.

### A4. Fingerprint enrollment prompt

Follow Section 6.2.

### A5. Fingerprint unlock

Follow Section 6.3.

### A6. Account/workspace switcher

Show:

- account identity;
- businesses/properties;
- last-used scope;
- add/switch account;
- sign out.

### A7. Site/scope setup

For first use, help the user choose:

- portfolio;
- business/property;
- region;
- site.

Do not force the user through long forms.

---

## Group B — Home and portfolio

### B1. Portfolio Home

This is the most important screen.

It must answer:

```text
What needs my attention?
What is happening now?
Are my locations online?
What changed recently?
```

Required sections:

1. Scope header.
2. Greeting and current summary.
3. `Needs your attention` priority section.
4. Portfolio status summary.
5. Live preview or favorite cameras.
6. Recent incidents.
7. Business/property cards.
8. Quick access to Insights and Reports.

Do not begin with a grid of equal-weight statistics.

### B2. Business/property overview

Show:

- business/property name;
- region/site count;
- open incidents;
- Live availability;
- recent activity;
- operational insights;
- responsible contact where configured.

### B3. Site overview

Show:

- site image or Live preview;
- current state;
- open incidents;
- online cameras;
- recent events;
- quick Live access;
- recordings;
- Insights.

### B4. Attention center

A unified list of:

- urgent Alerts;
- offline cameras;
- unusual vehicle activity;
- Watchlist matches;
- operational anomalies.

Allow filtering by business, region, site, urgency, and event type.

---

## Group C — Live

### C1. Live grid

Requirements:

- human scope title;
- search;
- favorite cameras;
- grouping by site/floor/zone;
- 1-column or 2-column adaptive grid;
- real Live preview;
- status and last frame;
- camera name;
- location;
- clear paused/unavailable states;
- refresh.

Do not show blank black cards.

### C2. Fullscreen Live

Requirements:

- real fullscreen video;
- Back;
- camera name;
- floor/zone;
- Live/paused/recovering state;
- Recordings action if supported;
- Alerts for this camera if supported;
- Camera Details;
- orientation support;
- retry.

Hide:

- audio if unavailable;
- snapshot if unavailable;
- HD if unsupported;
- Diagnostics;
- dead More menu.

### C3. Camera detail

Requirements:

- camera name;
- business/property;
- site;
- floor;
- zone;
- current Live state;
- compact health;
- recent Alerts;
- exact-camera Recordings;
- Open Live.

Do not show raw identifiers or technical specifications to normal users.

---

## Group D — Alerts and evidence

### D1. Alerts list

Requirements:

- severity summary;
- search;
- Filter button;
- Alert cards with evidence thumbnail;
- Alert title;
- camera name;
- location;
- time;
- severity;
- status;
- pull-to-refresh;
- truthful empty/loading/error states.

Filters belong in a bottom sheet:

- status;
- severity;
- event type;
- business/site;
- floor;
- zone;
- camera;
- time;
- sort.

### D2. Alert detail

Requirements:

- large still evidence automatically visible;
- title;
- severity;
- status;
- date/time;
- camera and location;
- human description;
- Open Live;
- View Video when clip exists;
- Open Related Recording when exact relationship exists;
- Acknowledge for authorized roles;
- delivery status when relevant;
- Event Timeline only when real timeline data exists.

Do not force the user to press `Review Evidence` merely to see the main image.

### D3. Evidence viewer

Requirements:

- full still;
- protected video playback when available;
- swipe/zoom for image;
- buffering/retry;
- missing/processing/expired/denied states;
- close/back.

Do not show fake Capture Sequence entries.

### D4. Alert action sheet

For authorized users:

- acknowledge;
- add note;
- assign/escalate when supported;
- open Live;
- open Recording;
- contact site.

---

## Group E — Recordings

### E1. Recordings list

Requirements:

- search;
- camera/site/time filters in bottom sheet;
- time-window shortcuts;
- thumbnail;
- camera name;
- date/time;
- duration;
- availability;
- pagination.

### E2. Recording player

Requirements:

- video player;
- camera/location;
- start/end;
- Alert relationship;
- previous/next where appropriate;
- buffering;
- retry;
- expired/partial/unavailable states.

Hide export until the complete secure export flow exists.

---

## Group F — Insights

### F1. Insights Home

Required sections:

- current overview;
- Alerts trend;
- camera availability;
- occupancy where supported;
- vehicle activity;
- Watchlist activity where authorized;
- business/site comparison;
- time selector.

Use visual summaries, not dense tables.

### F2. Alert Insights

Show:

- trend;
- severity;
- category;
- time;
- location;
- top sites requiring attention.

### F3. Camera Insights

Show:

- online/offline/unknown;
- reliability trend;
- sites requiring attention;
- no false degraded state.

### F4. Occupancy Insights

Only show when supported.

### F5. Vehicle/LNPR activity

Primary mobile screen:

- Search;
- Filter;
- Sort;
- visit cards;
- no permanent Visits/Analytics split.

Filter sheet:

- disposition;
- business/site;
- floor;
- zone;
- camera;
- time;
- direction/status;
- Clear;
- Apply.

### F6. Vehicle visit detail

Show:

- plate;
- vehicle image/evidence when available;
- camera/location;
- detected time;
- direction;
- status;
- visit history;
- related Alert/Recording;
- triage actions where authorized.

### F7. Watchlist activity

Show:

- profiles;
- recent matches;
- selected profile activity;
- match score;
- event-time threshold;
- camera/location;
- evidence.

Do not mix all matches when a profile is selected.

---

## Group G — More, reports and settings

### G1. More hub

Entries:

- Recordings;
- Reports;
- Notifications;
- Watchlist where authorized;
- Account/workspace;
- Settings;
- Help.

### G2. Notifications

Requirements:

- unread/read;
- human summary;
- business/site;
- time;
- deep-link destination;
- read-all;
- expired target;
- retry.

### G3. Reports

Requirements:

- recent reports;
- report type;
- scope;
- generation status;
- delivery status;
- Send Report;
- visible feedback:

  ```text
  Report queued
  Generating
  Submitted
  Delivered
  Could not be sent
  ```

### G4. Settings

Include only working settings:

- account;
- workspace;
- selected site;
- appearance;
- fingerprint unlock;
- notification preferences when supported;
- clear private cache;
- privacy;
- support;
- app version/build;
- sign out.

### G5. Help and support

Use plain language.

Allow copying a support reference without exposing secrets.

---

# 8. Component system

Create reusable components, not one-off screens.

Required component families:

```text
AppShell
TopBar
ScopeSelector
BottomNavigation
PrimaryButton
SecondaryButton
IconButton
StatusPill
MetricCard
AttentionCard
BusinessCard
SiteCard
CameraPreviewCard
AlertCard
RecordingCard
VehicleVisitCard
EvidenceViewer
EmptyState
ErrorState
LoadingSkeleton
FilterSheet
ActionSheet
SectionHeader
HumanLocationLabel
FreshnessLabel
BiometricPromptCard
```

All components must be token-driven.

---

# 9. Interaction and motion

Use subtle motion only.

Required motion examples:

- card press feedback;
- filter-sheet transition;
- skeleton-to-content transition;
- Live connection state transition;
- biometric success check;
- acknowledgement success;
- portfolio scope transition.

Do not use celebratory confetti for critical security events.

Use motion as a trust signal, not decoration.

---

# 10. Data and state requirements

Every screen must implement:

```text
loading
empty
ready
partial
stale
offline
denied
unavailable
error
```

where applicable.

Rules:

- unknown is not zero;
- missing diagnostics is not degraded;
- service failure is not `No data`;
- a truncated list is not the total;
- offscreen Live preview is paused, not offline;
- provider submission is not delivery;
- raw ID is not a name.

Create realistic typed design fixtures for:

1. Home user with two properties.
2. Business owner with:
   - retail shops;
   - warehouse;
   - restaurant;
   - construction site;
   - multiple regions.
3. Operator with dense Alert activity.
4. Sites with different capabilities.
5. Offline/partial/error states.

Never use fake values in production runtime. Design fixtures must be clearly isolated from runtime data.

---

# 11. Implementation boundaries

This is a frontend design and screen implementation task.

Do not modify:

- product backend business logic;
- production infrastructure;
- Helm;
- Terraform;
- MediaMTX;
- signaling;
- transcoder;
- Web application;
- production configuration.

Use existing typed API/runtime interfaces.

When an API is missing data required by the design:

1. document the missing contract;
2. use an isolated design fixture;
3. do not invent production behavior;
4. do not modify the backend in this task.

---

# 12. Safe implementation structure

Do not overwrite the current candidate screens immediately.

Create the new design under:

```text
apps/mobile-next/src/redesign-v2/
```

Recommended structure:

```text
apps/mobile-next/src/redesign-v2/
  design-system/
    tokens.ts
    theme.ts
    typography.ts
    motion.ts
    components/
  navigation/
  auth/
  home/
  live/
  alerts/
  recordings/
  insights/
  more/
  fixtures/
  accessibility/
```

Add a compile-time preview switch:

```text
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2
```

Allow internal reviewers to switch between current candidate and redesign.

Do not expose two customer designs in the final release.

---

# 13. Required deliverables

Create:

```text
docs/mobile-design-v2/PRODUCT_CONTEXT.md
docs/mobile-design-v2/INFORMATION_ARCHITECTURE.md
docs/mobile-design-v2/DESIGN_SYSTEM.md
docs/mobile-design-v2/SCREEN_INVENTORY.md
docs/mobile-design-v2/BIOMETRIC_FLOW.md
docs/mobile-design-v2/ACCESSIBILITY_CHECKLIST.md
docs/mobile-design-v2/DESIGN_REVIEW.md
```

Implement:

- complete design tokens;
- reusable component library;
- all screens in Section 7;
- connected prototype navigation;
- realistic design fixtures;
- light and dark theme;
- responsive phone/tablet layouts;
- loading/empty/error states;
- biometric flows.

Provide screenshots for:

```text
360×800
393×873
800×1280
```

for all primary screens.

---

# 14. Required work sequence

## Phase 1 — Context and architecture

1. Read this prompt.
2. Inspect only existing domain contracts and runtime interfaces.
3. Do not study existing screen styling for inspiration.
4. Create Product Context.
5. Create Information Architecture.
6. Create Screen Inventory.
7. Create the biometric flow.

## Phase 2 — Design system

1. Create tokens.
2. Create light/dark themes.
3. Create typography.
4. Create spacing/radius/elevation/motion.
5. Build reusable primitives.

## Phase 3 — Authentication

Build:

- discovery;
- password login;
- fingerprint enrollment;
- fingerprint unlock;
- account switch;
- site selection.

## Phase 4 — Primary owner journey

Build:

- Portfolio Home;
- Attention Center;
- Business overview;
- Site overview;
- Live grid;
- fullscreen Live;
- Camera Detail.

## Phase 5 — Incidents and evidence

Build:

- Alerts;
- Alert Detail;
- Evidence Viewer;
- Recordings;
- Recording Player.

## Phase 6 — Insights and More

Build:

- Insights;
- LNPR;
- Watchlist;
- Notifications;
- Reports;
- Settings.

## Phase 7 — Responsive and accessibility

Test:

- phone;
- tablet;
- font scaling;
- hardware Back;
- TalkBack labels;
- loading/error/empty states.

---

# 15. Quality gates

Do not call the design complete until:

- no current design was copied;
- all screens use the new design system;
- all five bottom tabs work;
- Home explains portfolio status within five seconds;
- primary actions are reachable one-handed;
- no important content is hidden behind unnecessary taps;
- no technical identifiers appear as normal labels;
- fingerprint flow has password fallback;
- password is never stored;
- all media states are truthful;
- all unsupported capabilities are hidden;
- all primary screens work at 360px width;
- font scale 2.0 does not overlap;
- every icon has an accessible name;
- Android hardware Back works;
- light and dark themes pass contrast checks;
- screenshots and design-review documentation are complete.

---

# 16. First response required from Claude

Do not return a generic design essay.

Begin with:

1. A concise understanding of Veyviz in no more than 15 lines.
2. The proposed five-tab information architecture.
3. The complete screen inventory.
4. The design-system token proposal.
5. The fingerprint login/unlock flow.
6. The exact files you will create.
7. The first implementation batch:
   - design tokens;
   - app shell;
   - login;
   - fingerprint setup;
   - fingerprint unlock;
   - Portfolio Home.

Then begin implementation.

Do not ask for more design references unless a required brand asset is missing.

Use the current Veyviz logo if available, but do not copy the current app styling.

# 17. Feature and screen definition contract

Before designing or implementing any screen, create a concise design contract for every feature and major component.

This is a screen-design contract, not a backend API specification.

For every feature, document:

## 17.1 Feature purpose

Describe:

- what the feature lets the user understand or accomplish;
- why it exists;
- the primary user action;
- the information the user should notice first.

## 17.2 Application placement

Specify:

- primary bottom tab;
- screen name;
- section within the screen;
- component name;
- screen that opens before it;
- destination screen or result after interaction.

Example:

```text
Feature: Recent critical incidents
Primary tab: Home
Screen: Portfolio Home
Section: Needs your attention
Component: AttentionIncidentCard
Opened from: Application Home
Opens: Alert Detail
```

## 17.3 Expected UX input

Define the design inputs, such as:

- user tap or text;
- selected account;
- selected business;
- selected region;
- selected site;
- selected camera;
- selected time range;
- user role;
- feature capability;
- biometric availability;
- network availability;
- loading, empty, partial, denied, stale or unavailable data.

Do not invent backend fields.

Use domain-level design inputs only.

## 17.4 Expected UX output

Define exactly what the user receives:

- visible information;
- selected state;
- confirmation;
- validation message;
- loading indicator;
- navigation destination;
- bottom sheet;
- system biometric prompt;
- empty-state guidance;
- retry action;
- success feedback.

## 17.5 Constraints

List applicable constraints:

- Android-first;
- minimum 44×44pt tap targets;
- thumb-zone placement;
- 8-point spacing grid;
- font scale up to 2.0;
- one-handed operation;
- role-based actions;
- capability-based visibility;
- no raw IDs;
- no technical terminology;
- no fake operational values;
- no unsupported controls;
- no password storage;
- no biometric data sent to Veyviz;
- no media shown without authorization;
- no important action hidden behind unnecessary taps.

## 17.6 Edge cases and states

Every feature must explicitly design the applicable states:

```text
loading
ready
empty
partial
stale
offline
denied
unavailable
error
success
```

Also document feature-specific edge cases.

### Fingerprint unlock

- no biometric hardware;
- no enrolled fingerprint;
- user cancels;
- biometric lockout;
- fingerprint enrollment changed;
- session expired;
- device offline;
- password fallback selected;
- multiple accounts exist.

### Live camera preview

- camera available;
- connecting;
- first frame delayed;
- preview paused because it is offscreen;
- app backgrounded;
- network disconnected;
- camera source unavailable;
- permission denied;
- retry in progress;
- unsupported stream capability.

### Alert evidence

- still only;
- video only;
- still and video;
- evidence processing;
- evidence missing;
- evidence expired;
- permission denied;
- offline;
- related recording unavailable.

## 17.7 Visibility rule

For every action or component, define one of:

```text
Always visible
Visible when capability exists
Visible when permission exists
Hidden when unsupported
Hidden when irrelevant
```

Do not design permanently disabled placeholders for future functionality.

## 17.8 Success criterion

State how the design will be judged from the user’s perspective.

Example:

```text
The user can identify the affected business, site, camera,
incident severity and available evidence within five seconds,
and can open the evidence with one tap.
```

## 17.9 Required design-contract table

Before implementing each screen group, provide:

| Feature | Purpose | Screen/component | UX inputs | UX outputs | Constraints | Edge cases | Visibility |
| ------- | ------- | ---------------- | --------- | ---------- | ----------- | ---------- | ---------- |

After presenting the table, implement the screens and components.

Do not stop after producing the table.

---

# 18. Final execution instruction

This task is currently limited to:

- product UX definition;
- information architecture;
- screen design;
- reusable mobile component design;
- responsive React Native screen implementation;
- prototype navigation;
- fingerprint-login and unlock screen design.

Do not modify:

- backend services;
- database schemas;
- production API contracts;
- Web application;
- Helm;
- Terraform;
- MediaMTX;
- signaling;
- transcoding;
- production deployment.

When design needs data that the current contracts do not provide:

1. document the missing design input;
2. create a clearly isolated design fixture;
3. do not invent production behavior;
4. do not change the backend in this task.

The first working batch must include:

1. design tokens;
2. app shell;
3. bottom navigation;
4. account discovery;
5. username/password login;
6. fingerprint enrollment prompt;
7. fingerprint unlock;
8. password fallback;
9. account/workspace switcher;
10. Portfolio Home;
11. feature-definition tables for these screens;
12. phone and tablet screenshots for the first batch.
