# User Guide: Live, Watchlist, and Forensics

Last updated: April 11, 2026

Use this guide if you are a normal product user, security operator, or investigator using the Veyviz web application.

This guide is intentionally non-technical.

## 1) What the main features do

### Live

Use Live to:

- open cameras
- view SD immediately
- switch to HD when needed
- use PTZ where permitted

### Watchlist

Use Watchlist to:

- view known people of interest for your tenant
- review their face images and recent matches
- manage entries if your role allows it

Important:

- watchlist is shared within your tenant
- it is not private to the person who uploaded the entry
- if your role allows watchlist read access, you can see the shared watchlist entries for your tenant

### Forensics

Use Forensics to:

- search a recording or approved evidence URL
- search for one or more people already present in the watchlist
- review returned matches, frames, and snippets

## 2) Live usage

1. Open the Live page.
2. Pick a camera.
3. SD should start first.
4. Click `HD` if you need higher quality.

What to expect:

- SD should appear quickly
- HD may take a few seconds
- if playback is delayed, the player should show a human-readable message

## 3) Watchlist usage

What a viewer can normally do:

- browse people entries
- see risk level
- see face images
- review recent matches

What an admin can usually do:

- add a new person
- upload face images
- edit metadata such as notes, risk, threshold, enabled state
- remove people entries

## 4) Forensics usage

1. Open the Forensics page.
2. Select one or more watchlist people.
3. Choose the source:
   - recording ID
   - approved HTTPS URL
4. Click `Run search`.
5. Wait for results to update on the page.

What to expect:

- the search starts and shows status like queued, running, done, or error
- results appear on the same page
- the page now receives live status updates over the product websocket channel
- results may include:
  - frame image
  - snippet link
  - confidence
  - camera/site/zone context

Important:

- forensics now uses websocket push for live status updates
- if the websocket is temporarily unavailable, the page falls back to slower automatic refresh
- an "approved HTTPS URL" means a source URL from a host that Operations has allowlisted for forensics input

Result visibility:

- you can always see the searches you started
- some camera-based searches may also be visible to other authorized users who already have access to that camera
- searches that use an approved URL instead of a camera recording are treated more tightly and are effectively visible only to the person who started them

## 5) Permissions

Different users may see different behavior.

Examples:

- some users can only view watchlist entries
- some users can manage watchlist entries
- some users can run forensics searches
- some users may not see watchlist or forensics at all if the tenant config disables those features

Human version:

- watchlist is a shared tenant tool
- forensics is permission-controlled and not every search result is visible to every tenant user

## 6) If something does not work

### If Live HD does not start

- wait a few seconds
- try SD first, then HD again
- if it still fails, report the camera name and time of failure to Operations

### If Watchlist does not show entries

- your role may not have access
- the tenant may have the feature disabled
- Operations can confirm whether the watchlist service is healthy

### If Forensics does not return results

- the selected source may not be allowed
- the selected watchlist people may not have usable face images
- the search processor may be unavailable
- report the search id and approximate time to Operations

## 7) What users do not need to care about

Users do not need to manage:

- connector installation
- Redis
- GCS
- MediaMTX
- Keycloak admin host
- Loki or Promtail

Those are Operations concerns.
