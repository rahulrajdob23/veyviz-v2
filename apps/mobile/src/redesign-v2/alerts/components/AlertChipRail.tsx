import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/alerts/components/AlertChipRail.tsx
//
// One horizontally scrolling rail of filter chips (prototype markup 385-401).
// The rail is a control, not a readout: the counts the design puts inside the
// severity chips are there so the owner can see the shape of the night *and* tap
// straight into it. Read-only tiles carrying the same numbers were what this
// replaces, and they could not be tapped.
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { Icon } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { formatCountLabel } from '../../state/resourceState';
import type { AlertChip, ChipTone } from '../alertFilters';

// Critical is the one tone that gets marked: a triangle glyph and the soft fill,
// so the rarer, graver chip is the one that stands out and 77 High chips can never
// be mistaken for a Critical storm. Shape and fill - not hue - carry it, which
// survives colour blindness, greyscale and direct sunlight, and keeps the design
// system's own rule (StatusPill) that state is never stated by colour alone.
// Severity tones are exclusive to the severity rail - category chips are all
// `primary` - so `danger` identifies Critical, and alertFilters.contract.test.mjs
// pins that mapping.
const MARKED_TONE: ChipTone = 'danger';

// Generic in the chip key so the rail hands the caller back exactly the vocabulary it
// was given: the severity rail's handler receives an AlertSeverityFilterKey, not a bare
// string it has to assert its way out of.
export function AlertChipRail<Key extends string>({
  // Announced to a screen reader, which cannot see that these chips belong
  // together or what they narrow. Never drawn - the design shows no rail label.
  accessibilityLabel,
  chips,
  onSelect,
  showCounts = false,
}: {
  accessibilityLabel: string;
  chips: readonly AlertChip<Key>[];
  onSelect: (key: Key | null) => void;
  showCounts?: boolean;
}) {
  const theme = useTheme();
  if (chips.length === 0) return null;

  const accent: Record<ChipTone, string> = {
    neutral: theme.color.text2,
    danger: theme.color.danger,
    // High now has the prototype's own burnt orange (`Veyviz Mobile v2.dc.html`
    // line 1245, `sevMap.high`), darkened in tokens.ts by the smallest step that
    // clears the 4.5:1 floor. In the light theme that step lands it at almost
    // exactly `danger`'s darkness - a different colour, but not a reliably
    // different one to a colour-blind reader - so the mark below still does the
    // separating and the hue only reinforces it.
    dangerHigh: theme.color.dangerHigh,
    warning: theme.color.warning,
    primary: theme.color.primary,
  };

  return (
    <ScrollView
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      contentContainerStyle={{ gap: theme.spacing.xs, paddingHorizontal: theme.spacing.md }}
      horizontal
      showsHorizontalScrollIndicator={false}
    >
      {chips.map((chip) => {
        const tone = accent[chip.tone];
        // A Critical chip reading zero is not an emergency - only mark it when
        // the count is a real, known number above zero. `null` (unreadable) and
        // `0` (the server's own "none") must both look as calm as every other
        // chip that has nothing in it.
        const marked =
          chip.tone === MARKED_TONE && typeof chip.count === 'number' && chip.count > 0;
        // Selected fills with the chip's own tone and inverts the text, exactly
        // as PrimaryButton does - `surface` is this design system's on-accent
        // colour, and there is no separate white token. Unselected, only the
        // marked chip is tinted; `danger` on `dangerSoft` is an already-validated
        // pair, so the tint costs no new colour and no new contrast risk.
        const foreground = chip.selected ? theme.color.surface : tone;
        const backdrop = marked ? theme.color.dangerSoft : theme.color.surface;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: chip.selected }}
            key={chip.key ?? 'all'}
            onPress={() => onSelect(chip.key)}
            testID={`alert-chip-${chip.key ?? 'all'}`}
            style={({ pressed }) => ({
              alignItems: 'center',
              backgroundColor: chip.selected ? tone : backdrop,
              borderColor: chip.selected ? tone : theme.color.border,
              borderRadius: theme.radius.pill,
              borderWidth: 1,
              flexDirection: 'row',
              gap: theme.spacing.xxs,
              justifyContent: 'center',
              minHeight: theme.touch.minimum,
              opacity: pressed ? 0.9 : 1,
              paddingHorizontal: theme.spacing.sm,
            })}
          >
            {marked ? (
              <Icon
                color={foreground}
                name="attention"
                size={14}
                testID={`alert-chip-mark-${chip.key ?? 'all'}`}
              />
            ) : null}
            <Text
              style={{
                color: foreground,
                fontFamily: theme.fontFamily.semibold,
                fontSize: theme.fontSize.label,
                fontWeight: theme.fontWeight.semibold,
              }}
            >
              {chip.label}
            </Text>
            {/* A dash, never a zero, when the aggregate could not be read: the
                count is the reason to tap the chip, so guessing it is worse than
                admitting it is unknown. */}
            {showCounts ? (
              <Text
                style={{
                  color: foreground,
                  fontFamily: theme.fontFamily.bold,
                  fontSize: theme.fontSize.caption,
                  fontVariant: ['tabular-nums'],
                  fontWeight: theme.fontWeight.bold,
                }}
              >
                {formatCountLabel(chip.count)}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// The design's Filter entry point (markup 383): a compact pill in the header row
// beside Insights, not a full-width button in the body. The dot is the whole
// point of the control being here rather than inline - it is the only thing on
// screen that says a dismissed sheet is still hiding sites.
export function AlertFilterButton({ active, onPress }: { active: boolean; onPress: () => void }) {
  const { t } = useTranslation('alerts');
  const theme = useTheme();
  return (
    <Pressable
      accessibilityLabel={active ? t('filterNarrowed') : t('filter')}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        position: 'absolute',
        right: theme.spacing.md,
        bottom: theme.spacing.sm,
        elevation: 3,
        shadowColor: theme.color.text,
        shadowOpacity: 0.18,
        shadowRadius: 5,
        alignItems: 'center',
        backgroundColor: theme.color.surface,
        borderColor: theme.color.border,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        flexDirection: 'row',
        gap: theme.spacing.xxs,
        justifyContent: 'center',
        minHeight: theme.touch.minimum,
        opacity: pressed ? 0.8 : 1,
        paddingHorizontal: theme.spacing.sm,
      })}
    >
      <Icon color={theme.color.text} name="filter" size={16} />
      <Text
        style={{
          color: theme.color.text,
          fontFamily: theme.fontFamily.semibold,
          fontSize: theme.fontSize.label,
          fontWeight: theme.fontWeight.semibold,
        }}
      >{t('filter')}</Text>
      {active ? (
        <View
          style={{
            backgroundColor: theme.color.primary,
            borderRadius: theme.radius.pill,
            height: 7,
            width: 7,
          }}
        />
      ) : null}
    </Pressable>
  );
}
