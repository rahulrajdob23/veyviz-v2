// apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isolateData } from '../../i18n/translate';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { useModalAnimationType } from '../../state/ReduceMotionContext';
import { ALL_SITES, scopeLabel, useScope, type Scope } from '../../state/ScopeContext';
import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';
import { useScreenInsets } from '../safeArea';
import { Icon } from './Icon';

// The design draws this sheet's drag handle 40 wide and 4 tall - prototype line
// 551, inside the "Switch site" sheet that is this control's own design. That is
// the authority for the shape; WorkspaceSwitcherSheet happens to draw the same
// geometry because it is copying the same design, not because it is the source.
//
// Not yet true of every sheet: the account sheet the owner meets right beside
// this one in the top bar (AccountSheet in RedesignV2App.tsx) has no handle at
// all, so open one then the other and only one looks dismissible. Fixing that
// means editing a file this component does not own.
const HANDLE_WIDTH = 40;
const HANDLE_HEIGHT = 4;

export function ScopeSelector() {
  const theme = useTheme();
  const { t } = useTranslation();
  // Sites come from the services seam, so every screen scopes correctly without
  // threading a prop - and no screen can quietly pass an empty list.
  const { sites, checkingForegroundAccess } = useServices();
  const { scope, setScope, scopeNotice } = useScope();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (checkingForegroundAccess) setOpen(false);
  }, [checkingForegroundAccess]);
  const label = scope.kind === 'all-sites' ? t('allSites') : scopeLabel(scope);
  // An owner who has asked their phone to reduce motion gets no slide.
  const animationType = useModalAnimationType();

  // A Modal is its own native window, so the SafeAreaView the whole app sits in
  // does not inset it; useScreenInsets explains the rest.
  const bottomInset = useScreenInsets().bottom;

  // The scope the app is holding when the site list cannot account for it.
  const kept =
    scope.kind === 'site' && !sites.some((site) => site.id === scope.siteId) ? scope : null;

  function choose(next: Scope) {
    setScope(next);
    setOpen(false);
  }

  // One row shape for "All sites" and for every named site, so the one already
  // in force is marked the same way whichever it is. Before this the sheet was
  // an undifferentiated list of names: the owner opened it to check what they
  // were looking at, could not tell, and had to close it and read the header.
  // The mark is carried three ways - fill, outline and tick - so it does not
  // depend on telling two blues apart.
  function scopeRow(key: string, name: string, selected: boolean, onPress: () => void) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityState={{ selected }}
        key={key}
        onPress={onPress}
        style={{
          alignItems: 'center',
          backgroundColor: selected ? theme.color.primarySoft : theme.color.surface,
          borderColor: selected ? theme.color.primary : theme.color.border,
          borderRadius: theme.radius.md,
          borderWidth: 1.5,
          flexDirection: 'row',
          gap: theme.spacing.sm,
          minHeight: theme.touch.minimum,
          paddingHorizontal: theme.spacing.sm,
          paddingVertical: theme.spacing.xs,
        }}
      >
        <Text
          style={{
            color: theme.color.text,
            flex: 1,
            fontFamily: theme.fontFamily.semibold,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {name}
        </Text>
        {selected ? (
          <Icon color={theme.color.primary} name="check" size={20} testID="scope-current-check" />
        ) : null}
      </Pressable>
    );
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        // When the app picked this scope rather than the owner, "Currently
        // All sites" reads as a choice they made. The reason is said here as
        // well as in the sheet, because a screen reader never sees the mark.
        accessibilityLabel={
          scopeNotice
            ? t('changeScopeNotice', { label: isolateData(label), notice: scopeNotice })
            : t('changeScope', { label: isolateData(label) })
        }
        disabled={checkingForegroundAccess}
        onPress={() => setOpen(true)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          // A real site name ("Gate Entrance", "Central Distribution") used to
          // widen this button until the account button was pushed off the right
          // edge of the phone. Shrinking here, and truncating below, keeps the
          // controls beside it reachable.
          flexShrink: 1,
          gap: 4,
          minHeight: theme.touch.minimum,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text,
            flexShrink: 1,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          {label}
        </Text>
        {/* A mark on the button itself, so the owner can see at a glance that
            this is not what they chose without having to open the sheet. */}
        {scopeNotice ? (
          <Icon color={theme.color.text2} name="attention" size={16} testID="scope-notice-mark" />
        ) : null}
        <Icon color={theme.color.text2} name="expand" size={20} />
      </Pressable>

      {/* Selection lives in a bottom sheet, in the thumb zone rather than a top-right menu. */}
      {!checkingForegroundAccess && <Modal
        animationType={animationType}
        transparent
        visible={open}
        onRequestClose={() => setOpen(false)}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          {/* The dimmed area is a sibling of the sheet, not its parent. As a parent
              it was a labelled Pressable, and a labelled Pressable groups everything
              inside it into a single element - so a screen-reader owner heard this
              whole sheet announced as one button called "Close scope selection" and
              could not reach a single site, let alone choose one. The one control
              that decides what every other tab is showing was unusable to them.
              Same fix, same reason, as the account switcher sheet. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('closeScope')}
            onPress={() => setOpen(false)}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: theme.color.scrim,
            }}
          />
          {/* Drawn over the scrim, so a tap that misses a row stops here instead of
              falling through and shutting the sheet - the owner used to have to open
              it and aim again. A plain View does that without grouping its children
              away from a screen reader.
              It is also where the height cap lives: '80%' can only resolve
              against a parent with a real height, which is the flex:1 container
              above. That cap is what gives the list below a viewport to
              scroll inside; without it the sheet simply grew past the top of
              the phone, taking "Show" with it, and dragging did nothing. */}
          {/* No accessibilityViewIsModal here: on iOS it hides everything outside
              this panel from VoiceOver, and the one thing outside it is the only
              way to close the sheet. The Modal already keeps the rest of the app
              out of reach. */}
          <View
            testID="scope-sheet"
            style={{
              backgroundColor: theme.color.surface,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
              gap: theme.spacing.xs,
              maxHeight: '80%',
              paddingBottom: theme.spacing.md + bottomInset,
              paddingHorizontal: theme.spacing.md,
              paddingTop: theme.spacing.md,
            }}
          >
            {/* The only visible sign this panel can be dismissed, since the way
                out is a tap on the dimmed area behind it. */}
            <View
              accessible={false}
              testID="scope-sheet-handle"
              style={{
                alignSelf: 'center',
                backgroundColor: theme.color.border,
                borderRadius: theme.radius.pill,
                height: HANDLE_HEIGHT,
                width: HANDLE_WIDTH,
              }}
            />
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.section,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              {t('show')}
            </Text>
            {/* The owner opens this sheet to check what they are looking at, so
                it is where the app owes them an explanation when the scope on
                screen is not the one they last chose. */}
            {scopeNotice ? (
              <Text
                testID="scope-notice"
                style={{
                  color: theme.color.text2,
                  fontFamily: theme.fontFamily.regular,
                  fontSize: theme.fontSize.label,
                }}
              >
                {scopeNotice}
              </Text>
            ) : null}
            {/* flexShrink lets the list give way to the heading when the sheet
                is at its cap, so the heading stays put and the rows scroll. */}
            <ScrollView contentContainerStyle={{ gap: theme.spacing.xs }} style={{ flexShrink: 1 }}>
              {scopeRow('all-sites', t('allSites'), scope.kind === 'all-sites', () =>
                choose(ALL_SITES),
              )}
              {/* The site in force is not always on this list. When the list
                  could not be checked in full, the app holds the owner's saved
                  site rather than widening every screen to the whole business -
                  and then the sheet they opened to confirm what they are looking
                  at had nothing marked anywhere, neither a site nor "All sites".
                  It gets its own row, already selected, so the answer is there.
                  Tapping it changes nothing, so it only closes the sheet. */}
              {kept ? scopeRow(kept.siteId, kept.siteName, true, () => setOpen(false)) : null}
              {sites.map((site) =>
                scopeRow(
                  site.id,
                  site.name,
                  scope.kind === 'site' && scope.siteId === site.id,
                  () => choose({ kind: 'site', siteId: site.id, siteName: site.name }),
                ),
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>}
    </>
  );
}
