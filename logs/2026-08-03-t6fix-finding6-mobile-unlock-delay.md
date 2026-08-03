# Finding 6 (High) - fingerprint auto-lock timeout: silent read fallback + swallowed write

## Does it hold?

**Both halves hold. Verified by reading the code at HEAD c8796675 before changing anything.**

(a) failed READ silently becomes 'oneMinute' - HOLDS, in TWO places, not one:

- `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:97-102` - `.catch(() => undefined)` leaves
  `unlockDelay` at the `DEFAULT_UNLOCK_DELAY` initial state, so the chip paints "1 min" as if the
  owner had chosen it.
- `apps/mobile/src/redesign-v2/RedesignV2App.tsx:699-711` - the same swallow, and this is the one
  that actually matters: its return value is passed as `gracePeriodMs` to `useAuthController`
  (`:720`), i.e. it is the delay genuinely enforced. A phone whose owner chose "Immediately" gets
  60 seconds of open access after a read failure, silently.
- The track-6 pass rewrote the comment block at `SettingsScreen.tsx:91-96` (it corrected a false
  claim that the fallback was 'Immediately') and left both catches untouched. Codex's description
  of the commit is accurate.

(b) failed WRITE swallowed after the chip has already moved - HOLDS:

- `SettingsScreen.tsx:154-157`: `setUnlockDelay(option)` then a fire-and-forget
  `setItemAsync(...).catch(() => undefined)`. The chip stays on the new value, the store still
  holds the old one, and nothing tells the owner. Next launch silently reverts. This is the one
  that states a security fact that is not true.

## What changed

`apps/mobile/src/redesign-v2/more/settingsModel.ts` (the screen's existing pure-model/copy module):

- `DEFAULT_UNLOCK_DELAY` moved here from `SettingsScreen.tsx:31` - it was duplicated as a literal
  `'oneMinute'` in `RedesignV2App.tsx:711`, with comments in both files warning the two must not
  drift. Now one constant.
- `UNREADABLE_UNLOCK_DELAY = 'immediately'` - new. A rejected read is not the same as a choice
  never made: `getItemAsync` RESOLVES to null when nothing was stored (that keeps the 1-minute
  product default), and REJECTS when the store cannot answer. A rejection cannot prove the owner
  asked for a longer grace, so it fails closed to zero grace. Same rule `shouldRequireUnlock`
  (`auth/biometricState.ts:114-115`) already applies to an unknown background time.
- `readUnlockDelay(storage)` -> `{ option, unreadable }` and `writeUnlockDelay(storage, option)`
  -> `boolean`. Both screens now use these, so the value drawn and the value enforced cannot
  diverge, including in the failure case.
- Three copy constants: `UNLOCK_DELAY_UNREADABLE_NOTE`, `UNLOCK_DELAY_SAVE_FAILED_TITLE`,
  `UNLOCK_DELAY_SAVE_FAILED_BODY`.

`SettingsScreen.tsx`:

- read: `readUnlockDelay(flagStorage)` sets both the chip and a new `unlockDelayUnreadable` flag;
  when set, a `theme.color.warning` caption under the chips says the saved choice could not be
  read and that unlock is being required straight away. Without it the "Immediately" chip would be
  claiming to be the owner's answer.
- write: keeps the optimistic chip move (the tap must feel immediate), but on `writeUnlockDelay`
  returning false it puts the chip back to the previous value and raises
  `Alert.alert(UNLOCK_DELAY_SAVE_FAILED_TITLE, UNLOCK_DELAY_SAVE_FAILED_BODY)`. `Alert.alert` is
  already this file's failure pattern (the biometric-enable catch at `:136`). A successful write
  also clears `unlockDelayUnreadable`, since the store has now answered.

`RedesignV2App.tsx`: `useStoredUnlockDelay` uses `readUnlockDelay`, and its fallback while the
read is still pending is `DEFAULT_UNLOCK_DELAY` (the imported constant, not a second literal).

## Mutation proof

Each mutation applied alone, suite run, mutation reverted. Failures are exactly the new tests.

| Mutation | Result |
| --- | --- |
| `readUnlockDelay` catch returns `{ option: DEFAULT_UNLOCK_DELAY, unreadable: false }` (old behaviour) | FAIL 1/16: `a store that cannot be read fails closed to no grace at all, and says so` |
| `writeUnlockDelay` catch returns `true` (swallow) | FAIL 1/16: `a failed write of the unlock delay is reported, never swallowed` |
| `selectUnlockDelay` restored to `setUnlockDelay(option); void flagStorage.setItemAsync(...).catch(() => undefined)` | FAIL 1/16: `the Settings screen puts the chip back when the write did not land` |
| `useStoredUnlockDelay` restored to raw `getItemAsync(UNLOCK_DELAY_KEY)` + `?? 'oneMinute'` | FAIL 1/16: `the app applies the same unlock delay the Settings chip shows` |

All four restored; full suite green afterwards (590/590).

## Check output (verbatim)

```
$ cd apps/mobile && node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"
ℹ tests 590
ℹ suites 0
ℹ pass 590
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8044.9797

$ cd apps/mobile && node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
tokens+contrast exit 0

$ node tools/i18n/check-hardcoded-ui-strings.mjs
hardcoded-ui-strings exit=0
$ node tools/i18n/check-arabic-locales.mjs
arabic-locales exit=0

$ npx eslint --max-warnings=0 <the four changed files>
ESLint: No issues found
eslint exit=0
```

Baseline 583 -> 590 (7 new cases, no test deleted).

## Correction to the brief: the Arabic/copy-path instruction does not apply here

The brief said new wording "needs both English and Arabic and must go through the normal copy path
- a hardcoded string fails the committed gate". **That is a web fact, not a mobile one, and I did
not act on it.** Evidence:

- `tools/i18n/check-hardcoded-ui-strings.mjs:15-18` - `UI_ROOT_PATTERNS` is exactly
  `apps/web/app/` and `apps/web/components/`. Nothing under `apps/mobile` is ever scanned.
- `tools/i18n/check-arabic-locales.mjs:6-8` - it reads only `apps/web/i18n/messages/{en,ar}.json`
  and `lnpr.ts`.
- `apps/mobile/src/redesign-v2` has no i18n layer at all: every user-visible string in that tree is
  a hardcoded English literal ("Theme", "Security", "Fingerprint unlock", `NOTIFICATION_DELIVERY_NOTE`,
  ...). Adding a next-intl catalogue for three strings would be the only i18n in the app.

So the new copy follows the mobile app's actual copy path: named constants in `settingsModel.ts`
beside the existing ones, asserted by a contract test. **Open item for the owner, outside this
finding: the mobile app ships English only, so an Arabic-speaking owner reads an English security
warning.** Pre-existing and repo-wide for mobile, not introduced here.

## Not changed, deliberately

- `SettingsScreen.tsx:151` theme write - same swallowed-write shape, but the comment's reasoning
  holds: the chosen theme applies to this session regardless, and the cost of a lost write is that
  the app opens in the other colour next launch. Not a security setting. Codex did not flag it.
- The optimistic chip move was kept rather than made await-then-commit. Awaiting secure storage
  before painting makes every tap feel broken on a slow keystore; reverting on failure gives the
  same guarantee.

## Outside my paths - nothing needed

No change is required in `apps/web`, `services/**`, `deploy/**` or `tools/deploy/**` for this
finding. Nothing was written outside `apps/mobile/**`.

## Files touched

- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/apps/mobile/src/redesign-v2/more/settingsModel.ts`
- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx`
- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx`
- `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/apps/mobile/src/redesign-v2/more/settingsModel.contract.test.mjs`

`git diff --stat` for these four: 204 insertions, 32 deletions across 4 files (no line-ending inflation).
