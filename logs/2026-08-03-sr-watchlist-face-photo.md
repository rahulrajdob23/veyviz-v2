# Watchlist face photo — "no photo" vs "photo could not be loaded"

Branch `codex/product-readiness-integration`. No deploy. Target env is `veyviz-staging`;
nothing environment-specific was touched, no hostname written anywhere.

## The defect, in product terms

When an operator opens Watchlist (or the Forensics person picker), every person shows a
face photo. If the photo could not be produced, the screen drew a grey square with the
person's initials — which is the *exact* same square it draws for a person nobody ever
uploaded a photo for. So a photo store that was switched off or failing to sign URLs read
as "these people have no photos", silently, for every person at once. The operator's whole
job on that screen is comparing a face; an initials square tells them there is nothing to
compare, so they move on.

## What I changed (4 files edited, 3 added)

### (a) The field now exists on the contract — `libs/shared/src/types.ts`

`WatchlistAttachment` gained `availability?: 'unavailable'`, optional so the change is
additive for every service that projects this type. Without it the marker the watchlist
service already emitted was an undeclared field that any typed projection could drop.

### (c) The path that had no marker at all — `services/watchlist/src/services/watchlist.service.ts`

`withSignedAttachments` began with `if (!bucket || !this.storage.isEnabled()) return people;`
— people were returned untouched, still carrying the raw unsigned bucket URL
(`https://storage.googleapis.com/<bucket>/...`). That URL 403s in the browser, renders as a
broken image, and on the avatar screens falls straight through to initials.

That early return is gone. The "cannot sign" case is now answered exactly like a failed
signature: url blanked, `availability: 'unavailable'` set.

The half that had to be preserved: when object storage is off, uploads keep the inline
`data:` image the client sent (`uploadFaces` returns the face untouched, and the store
writes `url: face.dataUrl`). Those render on their own. Blanking them would have erased
every photo from the screen on a storage-off deployment — a worse regression than the bug.
So the new rule is *does this attachment live in the object store*, not *is storage on*:

- has an object key, or a `https://storage.googleapis.com/` url → must be signed; if it
  cannot be, it is marked unavailable.
- anything else (inline `data:` image, externally hosted photo) → returned untouched,
  nothing to sign.

Same edit deleted the two local `PublicWatchlistAttachment` / `PublicWatchlistPerson`
types, now redundant since the field is on the shared type.

### (b) The screens — `apps/web/components/watchlist/person-face-photo.tsx` (new)

`PersonAvatar` (watchlist) and `PersonFace` (forensics) were two copies of the same
component that had already drifted (div vs span, text-sm vs text-xs, one hardcoded size).
Both now render one `PersonFacePhoto`. Three visibly distinct states:

- photo → the image
- unavailable → a destructive-tinted box with an `ImageOff` icon, `title` + `aria-label`
  "Face photo could not be loaded"
- no photo on file → the initials square, unchanged, now with an accessible label

It also catches the case the server cannot see: `onError` on the `<img>` flips to the
unavailable state, so an expired signed URL no longer degrades into initials either.

`getInitials` was duplicated in forensics-workspace too; that copy is deleted, both use the
one in `watchlist-utils.ts`.

### The decision rule is testable — `apps/web/components/watchlist/face-photo-state.ts` (new)

`resolveFacePhotoState(attachment, loadFailed)` returns `'photo' | 'unavailable' | 'none'`.
It lives in its own module and imports no `.tsx`, because this app's jest transform leaves
JSX unparsed — anything reaching a `.tsx` cannot be tested here at all. (First attempt put
it in `watchlist-utils.ts`, which transitively imports `weekday-selector.tsx`; the suite
failed to run.)

### Copy — `apps/web/i18n/messages/{en,ar}.json`

Three keys under `watchlist.workspace.people`: `photoUnavailable`, `photoAlt`,
`photoMissing`. English and Arabic both written (the Arabic siblings in that subtree are
untranslated English; these are real Arabic). **This is outside the stated lease** — the
lease covered components but not `apps/web/i18n/**`. Done as two surgical `Edit` inserts at
one key path each, because the feature cannot ship a user-visible state with no copy. If
another agent owns those files, the two hunks are three lines each and trivially re-appliable.

## Mutation proof

**Server.** Re-inserted the old early return (`if (!canSign) { return people; }`):

```
Test Suites: 1 failed, 7 passed, 8 total
Tests:       1 failed, 69 passed, 70 total
  ● WatchlistService › marks stored photos unavailable when object storage cannot sign them
```

Exactly the new test, and only it. The sibling test proving inline `data:` photos survive
storage-off still passed, so the mutation is caught by the right assertion. Restored, 70/70.

**Web.** Reverted `resolveFacePhotoState` to the old rule (blank url → `'none'`, ignore the
marker):

```
Tests: 3 failed, 2 passed, 5 total
```

The three failures are the three cases that encode the distinction; the two that pass are
"no attachment → none" and "signed url → photo", which the old rule also got right.
Restored, 5/5.

## Verbatim check output

```
$ npx pnpm@9.12.3 --filter @veyviz/shared build
> tsc -p tsconfig.build.json          (exit 0)

$ npx pnpm@9.12.3 --filter @veyviz/watchlist build
> nest build                          (exit 0)

$ npx pnpm@9.12.3 --filter @veyviz/watchlist test
Test Suites: 8 passed, 8 total
Tests:       70 passed, 70 total      (baseline 8 / 68, +2 new)

$ cd apps/web && npx jest
Test Suites: 79 passed, 79 total
Tests:       420 passed, 420 total    (baseline 78 / 415, +1 suite / +5 new)

$ node tools/i18n/check-arabic-locales.mjs         → exit 0
$ node tools/i18n/check-hardcoded-ui-strings.mjs   → exit 0

$ npx eslint --max-warnings=0 <all 7 changed/added source files>
ESLint: No issues found                (exit 0)

$ npx prettier --write <all changed files>
Prettier: All files formatted correctly
```

`apps/web` `tsc --noEmit` cannot run in this checkout (no `next`, no `next-intl`
installed). Filtered to my files it reports only `TS2307 Cannot find module 'next-intl'`
— the same pre-existing missing-module class as `watchlist-workspace.tsx` and
`forensics-workspace.tsx` at HEAD. No type error from the new logic.

## Traced, unchanged, no work needed

- **api-gateway** (`src/api/watchlist/watchlist.service.ts` + `.controller.ts`): pure
  pass-through. `sendWatchlist` returns the RPC payload as-is; no response DTO, no
  serializer, no Zod on the way out. `availability` survives to the browser. **No edit
  needed there** (and it is another agent's lease).
- **apps/web hook** `useWatchlist` (`hooks/use-mock-data.ts:947`) does
  `normalizeArray<WatchlistPerson>(payload.data)` — no reshaping, field survives.
- **Editor sheet** (`watchlist-person-editor-sheet.tsx:162`) copies `attachment.url` into
  its face drafts, but submits only `removedFaceIds`, never urls. **No data-loss path** —
  an unavailable photo cannot be written back as a blank photo.

## Still needs doing, outside my paths

1. **`services/forensics/src/domains/forensics/forensics-request.facade.ts:168`** —
   `buildFaceReferences` drops any attachment whose url is falsy. With the marker now
   correctly blanking unavailable photos, a forensics search over a person whose photos
   cannot be signed will start with **zero face references** and no explanation. Same
   defect class as the one just fixed, one layer down: it should refuse or report, not
   silently search with no faces.
2. **Editor sheet face thumbnails** — the "existing faces" list in the person editor still
   renders `attachment.url` directly, so an unavailable photo shows as a broken thumbnail
   with a working remove checkbox next to it. In my lease but deliberately left: it is a
   different surface with a different fix (mark the row, and probably block removing a
   photo you cannot see). Small, worth a follow-up.
3. **Nothing on mobile renders watchlist attachments** — grep over `apps/mobile/src` for
   `attachments` returns nothing, so there is no phone-side equivalent to fix.
4. **The marker is untested end to end.** It is proven at the service boundary and at the
   web decision rule; nobody has watched a real browser draw the unavailable box, because
   `apps/web` has no renderable test environment here (jest is `testEnvironment: node` and
   the transform leaves JSX unparsed — there is not a single `.spec.tsx` in the app).
