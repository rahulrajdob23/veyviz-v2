// The design draws its own icons. It does not use an icon font.
//
// `Veyviz Mobile v2.dc.html` defines every glyph as SVG geometry on a 24x24
// viewBox, stroked in `currentColor` so the theme - not the icon - decides the
// colour. The five bottom-nav shapes are declared at line 1315 and the top-bar
// shapes inline in each tab's header. Everything below is copied from there
// verbatim; nothing here was drawn by hand.
//
// Names describe what the icon means to an owner, not what it looks like, so a
// screen asks for `attention` rather than `triangle`. The bell is `alerts` and
// the top bar's notification button reuses it - the design uses one bell for
// both, deliberately.

export const iconMarkup = {
  // --- The five bottom-nav tabs (prototype line 1316-1320) ---
  home:
    '<path d="M4 11 12 4l8 7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M6 10v10h12V10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  live:
    '<rect x="3" y="6" width="14" height="12" rx="2.5" stroke="currentColor" stroke-width="1.7"/>' +
    '<path d="m17 10 4-2.5v9L17 14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  alerts:
    '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10 20a2 2 0 0 0 4 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  // A number plate: the plate outline with three character strokes inside it.
  plates:
    '<rect x="3" y="6" width="18" height="12" rx="2.5" stroke="currentColor" stroke-width="1.7"/>' +
    '<path d="M7 10v4M11 10v4M15 10v4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  more:
    '<circle cx="5" cy="12" r="1.6" fill="currentColor"/>' +
    '<circle cx="12" cy="12" r="1.6" fill="currentColor"/>' +
    '<circle cx="19" cy="12" r="1.6" fill="currentColor"/>',

  // --- Top bar (Home line 217-219, and the same row on Live, Alerts, Plates) ---
  insights:
    '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  filter:
    '<path d="M3 5h18M6 12h12M10 19h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  search:
    '<circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  // Where a site is, on the site card and in a location chain.
  site:
    '<path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z" stroke="currentColor" stroke-width="1.7"/>' +
    '<circle cx="12" cy="10" r="2.4" stroke="currentColor" stroke-width="1.7"/>',

  // --- Moving between screens ---
  back: '<path d="m15 6-6 6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  forward:
    '<path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  expand: '<path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  close:
    '<path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

  // --- States the app has to tell the truth about ---
  // Something is wrong and the owner should look. Triangle, stroke, and dot.
  attention:
    '<path d="M12 3 2 20h20L12 3Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M12 10v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '<circle cx="12" cy="17" r="1" fill="currentColor"/>',
  // Nothing needs the owner - reassurance, not an absence.
  'all-clear':
    '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="m8.5 12 2.4 2.4 4.6-4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',

  // --- Sign-in (prototype 112-206) ---
  secure:
    '<rect x="4" y="10" width="16" height="11" rx="2.5" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.6"/>',
  fingerprint:
    '<path d="M12 4.5c-2.5 0-4.8 1.2-6.2 3.1M12 4.5c2.5 0 4.8 1.2 6.2 3.1M8.5 11a3.7 3.7 0 0 1 7 0v2.5M7 12v2.5c0 1.4.3 2.7.9 4M12 11v4a7 7 0 0 0 1.3 4.2M15.5 14c0 3 .6 4.6 1.6 6M4.8 16c.4 1.4 1 2.4 1.6 3.4M19.6 10.5c.3 1 .4 2 .4 3.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // The password field's reveal toggle (prototype line 1382). Two shapes, not
  // one rotated: an open eye offers to show the password, a struck-through eye
  // offers to hide it again.
  reveal:
    '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.6"/>',
  conceal:
    '<path d="M2 2l20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M6.7 6.8C4.3 8.2 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.8 0 3.4-.6 4.7-1.4M9.9 4.7A9.7 9.7 0 0 1 12 4.5c6 0 9.5 6.5 9.5 6.5s-.8 1.5-2.2 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',

  // --- What a live tile is doing (prototype 1129-1130) ---
  // Live view is paused and a tap resumes it.
  play: '<path d="M8 5v14l11-7L8 5Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // The camera itself is not reachable - the camera body, struck through.
  'camera-unavailable':
    '<path d="M2 2l20 20" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
    '<path d="M16.7 11.3 21 8.5v9l-2-1.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H14M17 6v2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',

  // --- What evidence an alert carries (prototype 1162-1164) ---
  // Video evidence reuses the Live camera shape - the design draws the same
  // geometry in both places, so there is one icon, not two that nearly match.
  // A still frame: a picture frame with a sun and a horizon.
  still:
    '<rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" stroke-width="1.6"/>' +
    '<circle cx="8.5" cy="9" r="1.8" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="m5 18 5-5 4 3 3-2 4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // Nothing was captured - say so rather than showing an empty frame.
  'no-evidence':
    '<path d="M2 2l20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H14" stroke="currentColor" stroke-width="1.6"/>',

  // --- What an alert is about (prototype 1166-1168) ---
  // A person was seen. Also the watchlist, which is a list of people.
  person:
    '<circle cx="12" cy="8" r="3.4" stroke="currentColor" stroke-width="1.7"/>' +
    '<path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  // The camera lost its network. Signal arcs, struck through.
  offline:
    '<path d="M2 2l20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M5 12.5A11 11 0 0 1 9 10M2 8.8a15 15 0 0 1 4-2.6M22 8.8a15 15 0 0 0-8-3.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M8.5 16a5 5 0 0 1 4.5-1.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<circle cx="12" cy="19" r="1.2" fill="currentColor"/>',
  // A vehicle was seen - the plate readings and vehicle visits.
  vehicle:
    '<path d="M5 16 6.5 10.5A2 2 0 0 1 8.4 9h7.2a2 2 0 0 1 1.9 1.5L19 16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<rect x="3" y="16" width="18" height="4" rx="1.5" stroke="currentColor" stroke-width="1.6"/>' +
    '<circle cx="7.5" cy="20" r="1.2" fill="currentColor"/>' +
    '<circle cx="16.5" cy="20" r="1.2" fill="currentColor"/>',
  // Cameras are reaching us - broadcast arcs over a point (prototype 1180).
  online:
    '<path d="M2 12a10 10 0 0 1 20 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M6 12a6 6 0 0 1 12 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<circle cx="12" cy="12" r="1.6" fill="currentColor"/>',

  // --- What kind of place a site is (prototype 1225-1229) ---
  // The design gives a site an icon for its trade, so an owner recognises it
  // before reading the name. A residential site reuses `home`.
  shop:
    '<path d="M4 9h16l-1-4H5L4 9Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M5 9v10h14V9" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M9 19v-5h6v5" stroke="currentColor" stroke-width="1.6"/>',
  warehouse:
    '<path d="M3 20V9l9-5 9 5v11" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<rect x="8" y="12" width="8" height="8" stroke="currentColor" stroke-width="1.6"/>',
  restaurant:
    '<path d="M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M17 3c-1.5 0-2.5 2-2.5 5s1 4 2.5 4M17 3v18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  building:
    '<path d="M3 21h18M6 21V8l6-4 6 4v13" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M10 21v-5h4v5" stroke="currentColor" stroke-width="1.6"/>',

  // --- Choosing (prototype 1239, 1303) ---
  // This is the one you are on: the site picker and the workspace switcher.
  check:
    '<path d="m5 12 4 4 10-10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',

  // --- The More hub rows (prototype 1287-1292) ---
  // Notifications reuses `alerts` - the design draws one bell for both.
  // Watchlist reuses `person`.
  recordings:
    '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/>' +
    '<circle cx="12" cy="12" r="3.2" fill="currentColor"/>',
  reports:
    '<path d="M6 3h9l3 3v15H6V3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M9 12h6M9 16h6M9 8h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  settings:
    '<circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M12 2v3M12 19v3M4.5 4.5l2 2M17.5 17.5l2 2M2 12h3M19 12h3M4.5 19.5l2-2M17.5 6.5l2-2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  help:
    '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1.4.8-1.4 1.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<circle cx="12" cy="17" r="1" fill="currentColor"/>',
} as const;

export type IconName = keyof typeof iconMarkup;

// The design's own wrapper (prototype line 1089): a 24x24 viewBox with no fill,
// so every shape shows only the stroke it declares. Built once at module load
// rather than per render - `SvgXml` memoises on the string identity, and a
// template rebuilt in render() would defeat that on every frame.
export const iconDocument: Record<IconName, string> = Object.fromEntries(
  Object.entries(iconMarkup).map(([name, markup]) => [
    name,
    `<svg viewBox="0 0 24 24" fill="none">${markup}</svg>`,
  ]),
) as Record<IconName, string>;
