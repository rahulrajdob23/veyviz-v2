import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/alerts/components/AlertFilterSheet.tsx
//
// The Filter bottom sheet, from prototype markup 514-547: grab handle, "Filter"
// title with a "Clear all" text action, a one-line explanation of what it does,
// then chip groups, then a Clear / Apply filters footer split 1:2.
//
// The design's groups are SITE / FLOOR / ZONE. Only two of the three are drawn
// here: nothing in the mobile API enumerates floors (plan M4), and the design's
// own rule is that a level nobody can name is dropped, not filled with an
// identifier. The subtitle is narrowed to match, so the sheet never offers a cut
// it cannot make.
//
// The sheet edits a draft and commits on Apply. That is the design's own
// behaviour - it draws an Apply button, so a chip tap must not already have
// changed the list behind the scrim.
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { PrimaryButton, SecondaryButton } from '../../design-system/components';
import { useScreenInsets } from '../../design-system/safeArea';
import { useTheme } from '../../design-system/theme';
import { useModalAnimationType } from '../../state/ReduceMotionContext';
import type { AlertFilterState } from '../alertFilters';

export type AlertFilterFacet = { id: string; name: string };

function ChipGroup({
  title,
  allLabel,
  options,
  selected,
  onSelect,
}: {
  title: string;
  allLabel: string;
  options: readonly AlertFilterFacet[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const theme = useTheme();
  // A group with nothing to choose between is not a narrower view, it is a dead
  // control. It is left out rather than drawn holding one inert "All" chip.
  if (options.length === 0) return null;

  const chips: Array<{ id: string | null; label: string }> = [
    { id: null, label: allLabel },
    ...options.map((option) => ({ id: option.id, label: option.name })),
  ];

  return (
    <View style={{ gap: theme.spacing.xs }}>
      <Text
        accessibilityRole="header"
        style={{
          color: theme.color.text3,
          fontFamily: theme.fontFamily.semibold,
          fontSize: theme.fontSize.caption,
          fontWeight: theme.fontWeight.semibold,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
        }}
      >
        {title}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
        {chips.map((chip) => {
          const active = selected === chip.id;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              key={chip.id ?? 'all'}
              onPress={() => onSelect(chip.id)}
              style={({ pressed }) => ({
                alignItems: 'center',
                backgroundColor: active ? theme.color.primary : theme.color.surface,
                borderColor: active ? theme.color.primary : theme.color.border,
                borderRadius: theme.radius.pill,
                borderWidth: 1,
                justifyContent: 'center',
                minHeight: theme.touch.minimum,
                opacity: pressed ? 0.9 : 1,
                paddingHorizontal: theme.spacing.sm,
              })}
            >
              {/* The chip renders the human name and carries the id in `chip.id`.
                  Sending the label instead would pass the gateway's validation and
                  match nothing - and would put an identifier on screen if reversed. */}
              <Text
                style={{
                  color: active ? theme.color.surface : theme.color.text,
                  fontFamily: theme.fontFamily.semibold,
                  fontSize: theme.fontSize.label,
                  fontWeight: theme.fontWeight.semibold,
                }}
              >
                {chip.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function AlertFilterSheet({
  visible,
  filters,
  sites,
  zones,
  onApply,
  onApplyWithIntent,
  onClose,
}: {
  visible: boolean;
  filters: AlertFilterState;
  sites: readonly AlertFilterFacet[];
  zones: readonly AlertFilterFacet[];
  onApply: (next: Pick<AlertFilterState, 'siteId' | 'zoneId'>) => void;
  onApplyWithIntent?: (next: Pick<AlertFilterState, 'siteId' | 'zoneId'>, siteIntent: 'default' | 'explicit') => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('alerts');
  const theme = useTheme();
  // The sheet draws in a Modal, outside the app's SafeAreaView, so its own bottom
  // padding is all it gets - without this the Apply row lands under Android's
  // gesture bar and a tap can dismiss the app instead of applying the filter.
  const insetBottom = useScreenInsets().bottom;
  const [draft, setDraft] = useState({ siteId: filters.siteId, zoneId: filters.zoneId });
  const [siteIntent, setSiteIntent] = useState<'default' | 'explicit'>('explicit');

  // Reopening shows what is actually applied, not the draft abandoned last time.
  useEffect(() => {
    if (visible) { setDraft({ siteId: filters.siteId, zoneId: filters.zoneId }); setSiteIntent('explicit'); }
  }, [visible, filters.siteId, filters.zoneId]);

  const clear = () => { setDraft({ siteId: null, zoneId: null }); setSiteIntent('default'); };

  // An owner who turned on "remove animations" in Android accessibility settings
  // gets the sheet without the slide.
  const animationType = useModalAnimationType();

  return (
    <Modal animationType={animationType} onRequestClose={onClose} transparent visible={visible}>
      <Pressable
        accessibilityLabel={t('closeFilters')}
        accessibilityRole="button"
        onPress={onClose}
        style={{ backgroundColor: theme.color.scrim, flex: 1 }}
      />
      <View
        style={{
          backgroundColor: theme.color.surface,
          borderTopLeftRadius: theme.radius.lg,
          borderTopRightRadius: theme.radius.lg,
          maxHeight: '85%',
          paddingBottom: theme.spacing.lg + insetBottom,
          paddingTop: theme.spacing.sm,
        }}
        testID="alert-filter-sheet"
      >
        <View
          style={{
            alignSelf: 'center',
            backgroundColor: theme.color.border,
            borderRadius: theme.radius.pill,
            height: 4,
            marginBottom: theme.spacing.md,
            width: 40,
          }}
        />
        <View
          style={{
            alignItems: 'center',
            flexDirection: 'row',
            justifyContent: 'space-between',
            paddingHorizontal: theme.spacing.md,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              color: theme.color.text,
              fontFamily: theme.fontFamily.bold,
              fontSize: theme.fontSize.section,
              fontWeight: theme.fontWeight.bold,
            }}
          >{t('filter')}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={clear}
            style={{ justifyContent: 'center', minHeight: theme.touch.minimum }}
          >
            <Text
              style={{
                color: theme.color.primary,
                fontFamily: theme.fontFamily.semibold,
                fontSize: theme.fontSize.label,
                fontWeight: theme.fontWeight.semibold,
              }}
            >{t('clearAll')}</Text>
          </Pressable>
        </View>
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.medium,
            fontSize: theme.fontSize.label,
            paddingHorizontal: theme.spacing.md,
          }}
        >{t('narrowSiteZone')}</Text>

        <ScrollView
          contentContainerStyle={{
            gap: theme.spacing.lg,
            padding: theme.spacing.md,
          }}
        >
          <ChipGroup
            allLabel={t('allSites')}
            onSelect={(siteId) => { setDraft((current) => ({ ...current, siteId })); setSiteIntent('explicit'); }}
            options={sites}
            selected={draft.siteId}
            title={t('site')}
          />
          <ChipGroup
            allLabel={t('allZones')}
            onSelect={(zoneId) => setDraft((current) => ({ ...current, zoneId }))}
            options={zones}
            selected={draft.zoneId}
            title={t('zone')}
          />
        </ScrollView>

        <View
          style={{
            flexDirection: 'row',
            gap: theme.spacing.xs,
            paddingHorizontal: theme.spacing.md,
          }}
        >
          <View style={{ flex: 1 }}>
            <SecondaryButton label={t('clear')} onPress={clear} />
          </View>
          <View style={{ flex: 2 }}>
            <PrimaryButton label={t('applyFilters')} onPress={() => onApplyWithIntent ? onApplyWithIntent(draft, siteIntent) : onApply(draft)} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
