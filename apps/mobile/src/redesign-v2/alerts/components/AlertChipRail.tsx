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

export function AlertChipRail({
  // Announced to a screen reader, which cannot see that these chips belong
  // together or what they narrow. Never drawn - the design shows no rail label.
  accessibilityLabel,
  chips,
  onSelect,
  showCounts = false,
}: {
  accessibilityLabel: string;
  chips: readonly AlertChip[];
  onSelect: (key: string | null) => void;
  showCounts?: boolean;
}) {
  const theme = useTheme();
  if (chips.length === 0) return null;

  const accent: Record<ChipTone, string> = {
    neutral: theme.color.text2,
    danger: theme.color.danger,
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
        // Selected fills with the chip's own tone and inverts the text, exactly
        // as PrimaryButton does - `surface` is this design system's on-accent
        // colour, and there is no separate white token.
        const foreground = chip.selected ? theme.color.surface : tone;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: chip.selected }}
            key={chip.key ?? 'all'}
            onPress={() => onSelect(chip.key)}
            style={({ pressed }) => ({
              alignItems: 'center',
              backgroundColor: chip.selected ? tone : theme.color.surface,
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
  const theme = useTheme();
  return (
    <Pressable
      accessibilityLabel={active ? 'Filter · narrowed' : 'Filter'}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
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
      >
        Filter
      </Text>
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
