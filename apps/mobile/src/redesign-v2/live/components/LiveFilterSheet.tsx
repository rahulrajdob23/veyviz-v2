// apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx
//
// Design screen D4, the sheet behind the Live tab's Filter control ('Veyviz Mobile
// v2.dc.html' lines 514-544): a bottom sheet of Site / Floor / Zone chips over
// "Narrow the view to a site, floor, or zone", with Clear and Apply filters. The
// control was drawn and wired to nothing until this file existed.
//
// Every chip is a place name that came off the cameras already loaded - nothing is
// invented, and a level whose names cannot be resolved contributes no group at all
// rather than a group of identifiers. Floor is that case on every tenant today
// (records.ts: there is no floors endpoint to resolve a floorId against), so the
// Floor group simply does not appear until the row carries a real floor label.
import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useScreenInsets } from '../../design-system/safeArea';

import { useTheme } from '../../design-system/theme';
import { useModalAnimationType } from '../../state/ReduceMotionContext';
import type { LiveCamera } from '../liveProjection';

export type LiveFilter = { site: string | null; floor: string | null; zone: string | null };

export const NO_LIVE_FILTER: LiveFilter = { site: null, floor: null, zone: null };

export function isLiveFilterActive(filter: LiveFilter): boolean {
  return filter.site !== null || filter.floor !== null || filter.zone !== null;
}

// A camera matches when it matches every group the owner narrowed to. Unset groups
// do not narrow anything, which is what makes "All sites" the absence of a choice
// rather than a value of its own.
export function matchesLiveFilter(camera: LiveCamera, filter: LiveFilter): boolean {
  if (filter.site !== null && camera.site !== filter.site) return false;
  if (filter.floor !== null && camera.floor !== filter.floor) return false;
  if (filter.zone !== null && camera.zone !== filter.zone) return false;
  return true;
}

function distinct(values: ReadonlyArray<string | null>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value)))).sort(
    (left, right) => left.localeCompare(right),
  );
}

export function LiveFilterSheet({
  cameras,
  filter,
  onChange,
  onClose,
  visible,
}: {
  cameras: readonly LiveCamera[];
  filter: LiveFilter;
  onChange: (next: LiveFilter) => void;
  onClose: () => void;
  visible: boolean;
}) {
  const theme = useTheme();
  // A Modal is its own native window, so the SafeAreaView the whole app sits in
  // does not inset it. Without this the "Apply filters" button - a 48px target -
  // lands under the phone's gesture bar, where a press either misses or triggers
  // a system swipe-away instead of applying the filter. Read the inset through
  const bottomInset = useScreenInsets().bottom;
  const groups = useMemo(
    () =>
      [
        { key: 'site' as const, title: 'Site', values: distinct(cameras.map((c) => c.site)) },
        { key: 'floor' as const, title: 'Floor', values: distinct(cameras.map((c) => c.floor)) },
        { key: 'zone' as const, title: 'Zone', values: distinct(cameras.map((c) => c.zone)) },
      ].filter((group) => group.values.length > 0),
    [cameras],
  );

  // An owner who turned on "remove animations" in Android accessibility settings
  // gets the sheet without the slide.
  const animationType = useModalAnimationType();

  return (
    <Modal animationType={animationType} onRequestClose={onClose} transparent visible={visible}>
      <Pressable
        accessibilityLabel="Close filter"
        accessibilityRole="button"
        onPress={onClose}
        style={{ backgroundColor: theme.color.scrim, flex: 1 }}
      />
      <View
        style={{
          backgroundColor: theme.color.surface,
          borderTopLeftRadius: theme.radius.xl,
          borderTopRightRadius: theme.radius.xl,
          gap: theme.spacing.md,
          maxHeight: '80%',
          padding: theme.spacing.md,
          paddingBottom: theme.spacing.md + bottomInset,
        }}
        testID="live-filter-sheet"
      >
        <View
          style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}
        >
          <Text
            style={{
              color: theme.color.text,
              fontFamily: theme.fontFamily.bold,
              fontSize: theme.fontSize.section,
              fontWeight: theme.fontWeight.bold,
            }}
          >
            Filter
          </Text>
          <Pressable
            accessibilityLabel="Clear all filters"
            accessibilityRole="button"
            onPress={() => onChange(NO_LIVE_FILTER)}
            style={{ justifyContent: 'center', minHeight: theme.touch.minimum }}
          >
            <Text
              style={{
                color: theme.color.primary,
                fontFamily: theme.fontFamily.semibold,
                fontSize: theme.fontSize.label,
              }}
            >
              Clear all
            </Text>
          </Pressable>
        </View>
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.label,
          }}
        >
          Narrow the view to a site, floor, or zone.
        </Text>

        <ScrollView contentContainerStyle={{ gap: theme.spacing.md }}>
          {groups.map((group) => (
            <View key={group.key} style={{ gap: theme.spacing.xs }}>
              <Text
                style={{
                  color: theme.color.text3,
                  fontFamily: theme.fontFamily.semibold,
                  fontSize: theme.fontSize.caption,
                  letterSpacing: 0.4,
                  textTransform: 'uppercase',
                }}
              >
                {group.title}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
                {group.values.map((value) => {
                  const chosen = filter[group.key] === value;
                  return (
                    <Pressable
                      accessibilityLabel={value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: chosen }}
                      key={value}
                      // A second tap on the chosen chip clears the group. That is
                      // what stands in for the design's "All sites" chip without
                      // needing a value that means "no value".
                      onPress={() => onChange({ ...filter, [group.key]: chosen ? null : value })}
                      style={{
                        backgroundColor: chosen ? theme.color.primary : theme.color.surface,
                        borderColor: chosen ? theme.color.primary : theme.color.border,
                        borderRadius: theme.radius.pill,
                        borderWidth: 1,
                        justifyContent: 'center',
                        minHeight: 40,
                        paddingHorizontal: theme.spacing.md,
                      }}
                    >
                      <Text
                        style={{
                          color: chosen ? theme.color.surface : theme.color.text,
                          fontFamily: theme.fontFamily.semibold,
                          fontSize: theme.fontSize.label,
                        }}
                      >
                        {value}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
          <Pressable
            accessibilityLabel="Clear"
            accessibilityRole="button"
            onPress={() => onChange(NO_LIVE_FILTER)}
            style={{
              alignItems: 'center',
              borderColor: theme.color.border,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              flex: 1,
              justifyContent: 'center',
              minHeight: theme.touch.minimum + 4,
            }}
          >
            <Text
              style={{
                color: theme.color.text,
                fontFamily: theme.fontFamily.semibold,
                fontSize: theme.fontSize.body,
              }}
            >
              Clear
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Apply filters"
            accessibilityRole="button"
            onPress={onClose}
            style={{
              alignItems: 'center',
              backgroundColor: theme.color.primary,
              borderRadius: theme.radius.md,
              flex: 2,
              justifyContent: 'center',
              minHeight: theme.touch.minimum + 4,
            }}
          >
            <Text
              style={{
                color: theme.color.surface,
                fontFamily: theme.fontFamily.semibold,
                fontSize: theme.fontSize.body,
              }}
            >
              Apply filters
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
