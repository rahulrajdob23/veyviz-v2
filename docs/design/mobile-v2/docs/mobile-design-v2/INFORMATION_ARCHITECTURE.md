# Veyviz Mobile v2 — Information Architecture

## Five bottom tabs (max)

| Tab          | Purpose                                                                | First thing the user sees       |
| ------------ | ---------------------------------------------------------------------- | ------------------------------- |
| **Home**     | Portfolio + current-attention overview                                 | "What needs my attention"       |
| **Live**     | Camera previews + fullscreen live                                      | Favorite / grouped live cameras |
| **Alerts**   | Active incidents + evidence                                            | Severity summary, newest first  |
| **Insights** | Analytics, vehicle (LNPR), watchlist, trends                           | Current overview, not tables    |
| **More**     | Recordings, Reports, Notifications, Watchlist, Account, Settings, Help | Grouped hub                     |

Not everything lives in the bar. Recordings/Reports/Notifications/Settings live under More.

## Scope hierarchy

```
Account
 └ Portfolio
    ├ Business / Property
    │   └ Region
    │       └ Site
    │           ├ Floor
    │           ├ Zone
    │           └ Camera
    └ Cross-portfolio Alerts & Insights
```

A **ScopeSelector** in the top bar always shows current scope and can narrow to:
`All businesses · Business · Region · Site`. Scope labels are human names — never internal IDs.

## Navigation model

- Bottom tab bar (Home/Live/Alerts/Insights/More) is the spine.
- Drill-downs push: Home → Business → Site → Camera; Alerts → Alert Detail → Evidence.
- Filters, actions, and selection use **bottom sheets** (thumb zone), not top-right menus.
- Account/workspace switch is reachable from the top bar and from More.

## Progressive complexity

Same screens for all users; density and available actions scale with role and capability:
home users see fewer enterprise labels; operators get denser lists, acknowledge/assign, and
exact-camera filters. Unsupported capabilities are removed from the layout entirely.

## Batch-1 route map (implemented in the prototype)

```
Splash ─▶ Fingerprint Unlock ─▶ (success) ─▶ App
   │            │
   │            ├─ Use password instead ─▶ Password fallback ─▶ App
   │            └─ Switch account ─▶ Account switcher
   └─ (no session) ─▶ Account discovery ─▶ Password login ─▶ Fingerprint enrollment ─▶ App
App tabs: Home · Live · Alerts · Insights · More
Overlays: Account/Workspace switcher · Alert detail · Fullscreen live
```
