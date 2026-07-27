# Veyviz Mobile v2 — Design System

Token-driven, Android-first, one font family. All components consume tokens; no raw hex in screens.

## Type — Inter (one family) + tabular numerals

| Role            | Size / Line | Weight               |
| --------------- | ----------- | -------------------- |
| Display (value) | 34 / 40     | 800                  |
| Title           | 22 / 28     | 700                  |
| Section         | 17 / 24     | 700                  |
| Body            | 15 / 22     | 400–500              |
| Label / meta    | 13 / 18     | 500                  |
| Caption         | 11 / 16     | 600 (uppercase tags) |

Rules: ≤4 sizes per screen, 2 primary weights, values always larger/heavier than their labels.
Metrics use `font-variant-numeric: tabular-nums`; plate numbers use a monospace treatment.

## Spacing — 8-point

`4 · 8 · 12 · 16 · 24 · 32 · 48 · 64`. Screen gutter 16. Card padding 16–24. Min tap target 44×44.

## Radius / Elevation

Radius `8 · 12 · 16 · 20 · pill`. Cards 16–20. Elevation is a soft two-layer shadow token
(`--shadow`) tuned per theme, plus a 1px border — never heavy drop shadows.

## Color — 60 / 30 / 10, light + dark

60% neutral base, 30% surfaces/text, 10% accent/status. Color never carries state alone — every
status also has an icon + text.

### Light

| Token                        | Value                       | Use                |
| ---------------------------- | --------------------------- | ------------------ |
| `--bg`                       | #F3F5F9                     | app base           |
| `--surface`                  | #FFFFFF                     | cards              |
| `--surface2`                 | #EDF1F7                     | wells / chips      |
| `--border`                   | #E4E8F0                     | hairlines          |
| `--text / --text2 / --text3` | #151A23 / #5A6472 / #8B94A3 | ink ramp           |
| `--primary / --primarySoft`  | #2E5BFF / #E9EEFF           | action (cobalt)    |
| `--healthy / soft`           | #0FA968 / #E2F6ED           | online / all-clear |
| `--warning / soft`           | #E39A0B / #FCF1DA           | attention          |
| `--danger / soft`            | #E23D42 / #FCE7E7           | urgent only        |
| `--intel / soft`             | #7A5AF8 / #EFEAFE           | watchlist / AI     |

### Dark (deep graphite)

`--bg` #0E1218 · `--surface` #161B23 · `--surface2` #1E242E · `--border` #28303B ·
text #EEF2F8 / #A4AEBE / #6C7688 · `--primary` #5B82FF / soft #182347 ·
healthy #2BC47E · warning #F0B23C · danger #FF5A61 · intel #9E86FF.

Contrast: body text meets AA on its surface in both themes; accent-on-surface reserved for
chips, icons, large text. Never place text over live video without a contrast scrim.

## Media treatment

Live/evidence are primary content, not thumbnails: large readable previews, a contrast scrim for
overlaid labels, camera name + human location always present, and truthful states —
`Live · Connecting · Live view paused · Recovering · Camera unavailable · Evidence is being prepared`.
No blank black cards.

## Motion (trust, not decoration)

Card press (scale 0.98) · sheet slide-up · skeleton→content fade · live-state cross-fade ·
biometric success check (pop) · acknowledge success. Respects reduced-motion. No confetti on
security events.

## Component families (all token-driven)

`AppShell · TopBar · ScopeSelector · BottomNavigation · Primary/Secondary/IconButton ·
StatusPill · MetricCard · AttentionCard · BusinessCard · SiteCard · CameraPreviewCard ·
AlertCard · RecordingCard · VehicleVisitCard · EvidenceViewer · EmptyState · ErrorState ·
LoadingSkeleton · FilterSheet · ActionSheet · SectionHeader · HumanLocationLabel ·
FreshnessLabel · BiometricPromptCard`.

## Language

Human, owner-first: "Needs attention", "Camera unavailable", "Live view paused",
"Evidence is being prepared", "Last seen 4 minutes ago", "Submitted to messaging service".
Never: WHEP/SDP/ICE/SMTP, upstream service, camera resource ID, agent ID, raw exceptions.
Technical detail lives only in an optional Support Details view for authorized users.
