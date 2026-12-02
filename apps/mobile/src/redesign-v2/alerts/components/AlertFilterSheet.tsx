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
import { useOptionalServices } from '../../state/ServicesContext';
import { ALERT_RANGE_HOURS, NO_ALERT_FILTERS, type AlertChip, type AlertFilterState, type AlertSeverityFilterKey } from '../alertFilters';
import { AlertChipRail } from './AlertChipRail';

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
  categoryChips = [],
  severityChips = [],
  onApply,
  onApplyWithIntent,
  onClose,
}: {
  visible: boolean;
  filters: AlertFilterState;
  sites: readonly AlertFilterFacet[];
  zones: readonly AlertFilterFacet[];
  categoryChips?: readonly AlertChip[];
  severityChips?: readonly AlertChip<AlertSeverityFilterKey>[];
  onApply: (next: AlertFilterState) => void;
  onApplyWithIntent?: (next: AlertFilterState, siteIntent: 'default' | 'explicit') => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('alerts');
  const theme = useTheme();
  const checkingAccess = useOptionalServices()?.checkingForegroundAccess === true;
  // The sheet draws in a Modal, outside the app's SafeAreaView, so its own bottom
  // padding is all it gets - without this the Apply row lands under Android's
  // gesture bar and a tap can dismiss the app instead of applying the filter.
  const insetBottom = useScreenInsets().bottom;
  const [draft, setDraft] = useState(filters);
  const [siteIntent, setSiteIntent] = useState<'default' | 'explicit'>('explicit');
  const { category, severity, siteId, zoneId, timeRange } = filters;

  // Reopening shows what is actually applied, not the draft abandoned last time.
  useEffect(() => {
    if (visible) { setDraft({ category, severity, siteId, zoneId, timeRange }); setSiteIntent('explicit'); }
  }, [visible, category, severity, siteId, zoneId, timeRange]);
  useEffect(() => {
    if (visible && checkingAccess) onClose();
  }, [visible, checkingAccess, onClose]);

  const clear = () => { setDraft(NO_ALERT_FILTERS); setSiteIntent('default'); };
  const apply = () => {
    const next = { ...draft, timeRange: draft.timeRange && { ...draft.timeRange, appliedAt: Date.now() } };
    if (onApplyWithIntent) onApplyWithIntent(next, siteIntent);
    else onApply(next);
  };

  // An owner who turned on "remove animations" in Android accessibility settings
  // gets the sheet without the slide.
  const animationType = useModalAnimationType();
  if (checkingAccess) return null;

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
        <ScrollView
          contentContainerStyle={{
            gap: theme.spacing.lg,
            padding: theme.spacing.md,
          }}
        >
          <ChipGroup
            allLabel={t('anyTime')}
            options={ALERT_RANGE_HOURS.map((hours) => ({
              id: String(hours),
              name: hours === 1 ? t('lastHour') : hours < 24 ? t('lastHours', { hours }) :
                hours === 24 ? t('lastDay') : t('lastDays', { days: hours / 24 }),
            }))}
            selected={draft.timeRange ? String(draft.timeRange.hours) : null}
            onSelect={(id) => {
              const hours = ALERT_RANGE_HOURS.find((value) => String(value) === id);
              setDraft((current) => ({ ...current, timeRange: hours ? { hours, appliedAt: 0 } : undefined }));
            }}
            title={t('timeFilter')}
          />
          {categoryChips.length ? <View>
            <Text accessibilityRole="header" style={{ color: theme.color.text2 }}>{t('filterKind')}</Text>
            <AlertChipRail
              accessibilityLabel={t('filterKind')}
              chips={categoryChips.map((chip) => ({ ...chip, selected: chip.key === draft.category }))}
              onSelect={(category) => setDraft((current) => ({ ...current, category }))}
            />
          </View> : null}
          {severityChips.length ? <View>
            <Text accessibilityRole="header" style={{ color: theme.color.text2 }}>{t('filterUrgency')}</Text>
            <AlertChipRail
              accessibilityLabel={t('filterUrgency')}
              chips={severityChips.map((chip) => ({ ...chip, selected: (chip.key ?? 'all') === draft.severity }))}
              onSelect={(key) => setDraft((current) => ({ ...current, severity: key ?? 'all' }))}
              showCounts={severityChips.some((chip) => chip.count !== null)}
            />
          </View> : null}
          <ChipGroup
            allLabel={t('allSites')}
            onSelect={(siteId) => { setDraft((current) => ({ ...current, siteId, zoneId: siteId === current.siteId ? current.zoneId : null })); setSiteIntent('explicit'); }}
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
            <PrimaryButton label={t('applyFilters')} onPress={apply} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
