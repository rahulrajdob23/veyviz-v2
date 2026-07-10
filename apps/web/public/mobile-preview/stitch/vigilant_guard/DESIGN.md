---
name: Vigilant Guard
colors:
  surface: '#111417'
  surface-dim: '#111417'
  surface-bright: '#37393d'
  surface-container-lowest: '#0b0e11'
  surface-container-low: '#191c1f'
  surface-container: '#1d2023'
  surface-container-high: '#272a2e'
  surface-container-highest: '#323538'
  on-surface: '#e1e2e7'
  on-surface-variant: '#c0c7d4'
  inverse-surface: '#e1e2e7'
  inverse-on-surface: '#2e3134'
  outline: '#8b919d'
  outline-variant: '#414752'
  surface-tint: '#a2c9ff'
  primary: '#a2c9ff'
  on-primary: '#00315c'
  primary-container: '#58a6ff'
  on-primary-container: '#003a6b'
  inverse-primary: '#0060aa'
  secondary: '#c2c7d0'
  on-secondary: '#2c3138'
  secondary-container: '#42474f'
  on-secondary-container: '#b1b5bf'
  tertiary: '#ffba42'
  on-tertiary: '#432c00'
  tertiary-container: '#da9600'
  on-tertiary-container: '#4f3400'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#d3e4ff'
  primary-fixed-dim: '#a2c9ff'
  on-primary-fixed: '#001c38'
  on-primary-fixed-variant: '#004882'
  secondary-fixed: '#dee2ec'
  secondary-fixed-dim: '#c2c7d0'
  on-secondary-fixed: '#171c23'
  on-secondary-fixed-variant: '#42474f'
  tertiary-fixed: '#ffddaf'
  tertiary-fixed-dim: '#ffba42'
  on-tertiary-fixed: '#281800'
  on-tertiary-fixed-variant: '#614000'
  background: '#111417'
  on-background: '#e1e2e7'
  surface-variant: '#323538'
  critical: '#F85149'
  warning: '#E3B341'
  success: '#3FB950'
  border-muted: '#30363D'
  text-primary: '#F0F6FC'
  text-secondary: '#8B949E'
typography:
  headline-lg:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
  headline-md:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  mono-label-lg:
    fontFamily: JetBrains Mono
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 20px
    letterSpacing: -0.02em
  mono-label-sm:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '700'
    lineHeight: 28px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  unit: 4px
  gutter-mobile: 16px
  gutter-tablet: 24px
  margin-screen: 16px
  stack-sm: 8px
  stack-md: 16px
  stack-lg: 24px
---

## Brand & Style

This design system is engineered for high-stakes Security Operations Centers (SOC) where speed, legibility, and accountability are paramount. The brand personality is "The Disciplined Sentinel"—it is calm under pressure, authoritative, and strictly functional. The UI avoids decorative elements to ensure that critical operational data remains the focal point.

The visual style is **Corporate / Modern** with a lean toward **High-Contrast Dark Mode**. It utilizes a deep, monochromatic foundation to reduce eye strain during long shifts while employing surgical applications of color to signal system status. The aesthetic is "Operator-First," prioritizing information density and rapid triage over lifestyle-oriented "poster" layouts.

- **Objective:** Facilitate rapid identification of threats and system health.
- **Tone:** Professional, clinical, and transparent about system capabilities.
- **Visual Strategy:** Utilize absolute dark backgrounds to make colored alerts and camera feeds pop with maximum contrast.

## Colors

The palette is strictly utility-driven, utilizing color as a communication tool rather than a stylistic choice. 

- **Backgrounds:** The primary surface is `#0B0E11`. Cards and containers use `#161B22` to create subtle depth without relying on heavy shadows.
- **Semantic Logic:**
    - **Blue (Primary):** Used for navigation, active states, information discovery, and verified standard data (e.g., standard LNPR visits).
    - **Red (Critical):** Reserved exclusively for active threats, high-severity alerts, or restricted watchlist hits.
    - **Amber (Warning):** Indicates degraded system health, motion detection alerts, or pending states.
    - **Green (Success):** Confirms healthy system status or successfully completed export jobs.
- **Contrast:** High-contrast borders (`#30363D`) and text colors ensure legibility in various lighting conditions.

## Typography

The typography system follows a dual-font strategy to separate UI narrative from raw technical data.

- **Inter:** Used for all interface elements, headings, and descriptions. It provides a contemporary, neutral tone that is highly legible at small scales.
- **JetBrains Mono:** Strictly reserved for operational metadata. This includes timestamps, IP addresses, Camera IDs, license plate numbers, and job IDs. The monospaced nature ensures that alphanumeric strings align vertically for easier scanning during forensics.

**Accessibility Note:** Maintain a minimum font size of 12px for technical data and 14px for primary body text. High-weight (600+) should be used for status indicators to ensure they are readable even when blurred or viewed at a distance.

## Layout & Spacing

This design system uses a **Fluid Grid** model with a hard 4px baseline rhythm. 

- **Mobile (Baseline 390px):** Single column for feed lists, 2-column grids for small utility cards (e.g., dashboard stats).
- **Tablet Landscape:** Transitions to a master-detail view with a fixed 72px left-hand navigation rail. Content areas utilize a 12-column grid to accommodate multi-camera views (up to 4x4).
- **Density:** High-density layouts are preferred. Padding inside cards is kept at a strict 12px or 16px to maximize content area.
- **Touch Targets:** All interactive elements (tabs, buttons, filter chips) must adhere to a minimum 44x44px hit area, regardless of their visual size.

## Elevation & Depth

Depth is established through **Tonal Layers** and **Low-Contrast Outlines** rather than traditional drop shadows.

- **Level 0 (Base):** `#0B0E11` – Global background.
- **Level 1 (Surface):** `#161B22` – Cards, navigation bars, and inputs.
- **Level 2 (Overlay):** `#1C2128` – Modal sheets and pop-overs.
- **Borders:** Every card and interactive container must have a 1px border (`#30363D`). This provides a structural skeleton that remains visible even if the display brightness is lowered.
- **Status Glow:** In rare critical scenarios, a subtle red or amber outer glow (5px blur, 10% opacity) can be used on a card to indicate an active, unacknowledged threat.

## Shapes

The shape language is "Soft-Mechanical." 

- **Cards/Containers:** Use a consistent 4px to 8px radius. This provides a professional, modern feel without the "playful" connotations of high-radius or pill-shaped designs. 
- **Media Feeds:** CCTV thumbnails should maintain a sharp 4px radius to maximize the viewable area of the frame.
- **Buttons:** 4px radius for standard actions; never pill-shaped.
- **Inputs:** 4px radius for text fields to maintain a structured, grid-aligned look.

## Components

### Buttons
- **Primary:** Solid `#58A6FF` with `#0D1117` text. Used for "Review" or "Enter Dashboard."
- **Critical Action:** Solid `#F85149` (e.g., "Review Footage" on a breach).
- **Secondary/Ghost:** Bordered `#30363D` with primary text. 
- **Disabled:** 30% opacity with no interaction. Must be used for Phase 2/3 features (Acknowledge, Assign, etc.).

### Cards
- **Alert Card:** Features a semantic color-coded left border (4px width). Includes a square media thumbnail on the left, metadata in the center, and primary action at the bottom.
- **Status Card:** High-contrast large-format numbers for system health (e.g., "124 ONLINE").

### Inputs
- **Text Fields:** Background `#0B0E11`, border `#30363D`. Focus state uses a 1px `#58A6FF` border.
- **Selection/Site Picker:** Searchable list rows with a blue checkmark for the active selection.

### Feedback & Indicators
- **Live Tag:** A small badge with a `#3FB950` dot and JetBrains Mono text.
- **Motion Tag:** A small badge with a `#E3B341` dot.
- **Status Strip:** A 2px horizontal line at the top of the screen (e.g., System Health) providing an ambient status indicator.

### Navigation
- **Bottom Tabs:** Active state uses the primary blue for both icon and label. Inactive states use `#8B949E`.
- **Top Scope Bar:** Fixed position, shows breadcrumb-style location (e.g., `HQ > Sector A`).