// apps/mobile/src/redesign-v2/home/components/HomeHeader.tsx
//
// Home's own header (prototype lines 211-221). It is not the shared TopBar: the design
// gives Home no screen title - the greeting below is the title - and puts three things
// up here instead. Left, whose cameras these are: an initials badge, the business name,
// and a chevron. Reading a clean Home for the wrong company is the worst failure this
// screen can produce, so the answer is the first thing on it. Right, two doors that must
// stay reachable from anywhere: Insights, and notifications with a presence-only dot.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { IconButton, initialsFromName } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { InsightsButton } from '../../insights/InsightsOverlay';
import { useServices } from '../../state/ServicesContext';

const BADGE = 34;

// The design draws these as 42x42 bordered tiles. 44 is the platform's minimum touch
// target and the design system's `touch.minimum`, so the tile is the larger of the two.
function ChromeButton({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View
      style={{
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        overflow: 'hidden',
      }}
    >
      {children}
    </View>
  );
}

export function HomeHeader({
  hasUnreadNotifications,
  onOpenBusiness,
  onOpenNotifications,
}: {
  // Presence, deliberately not a number: a busy night must not read as a crisis.
  hasUnreadNotifications: boolean;
  onOpenBusiness: () => void;
  onOpenNotifications: () => void;
}) {
  const theme = useTheme();
  const { workspaces, activeWorkspaceId, onOpenAccount } = useServices();
  const businessName =
    workspaces.find((workspace) => workspace.tenantId === activeWorkspaceId)?.displayLabel ?? null;

  // One control, and the chevron leads wherever there is actually somewhere to go. An
  // owner with a second business needs to switch to it; an owner with one needs to see
  // the one they have, and a switcher that can only pick what is already picked is a
  // dead end. The sub-line always says which of the two this is.
  const canSwitch = workspaces.length > 1;
  const action = canSwitch ? 'Business · switch' : 'View business';

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: theme.spacing.md,
        paddingTop: theme.spacing.xs,
        paddingBottom: theme.spacing.xxs,
        backgroundColor: theme.color.bg,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={businessName ? `${businessName}. ${action}` : action}
        onPress={canSwitch ? onOpenAccount : onOpenBusiness}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.xs,
          minHeight: theme.touch.minimum,
          flexShrink: 1,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        {businessName ? (
          <View
            style={{
              width: BADGE,
              height: BADGE,
              borderRadius: theme.radius.sm,
              backgroundColor: theme.color.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* The design writes this letterform in white. `bg` rather than a literal
                #fff, because in the dark theme `primary` is the lighter of the pair and
                white on it fails the contrast floor. */}
            <Text
              style={{
                color: theme.color.bg,
                fontSize: theme.fontSize.label,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              {initialsFromName(businessName)}
            </Text>
          </View>
        ) : (
          <View
            style={{
              width: BADGE,
              height: BADGE,
              borderRadius: theme.radius.sm,
              backgroundColor: theme.color.primarySoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <MaterialIcons name={'business' as never} size={20} color={theme.color.primary} />
          </View>
        )}

        <View style={{ flexShrink: 1 }}>
          {/* No business name reached the app, so the control names its action instead.
              An invented or slug-shaped name here would poison the whole screen. */}
          {businessName ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.body,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              {businessName}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Text
              style={{
                color: businessName ? theme.color.text2 : theme.color.text,
                fontSize: businessName ? theme.fontSize.caption : theme.fontSize.body,
                fontWeight: theme.fontWeight.medium,
                fontFamily: theme.fontFamily.medium,
              }}
            >
              {action}
            </Text>
            <MaterialIcons name={'expand-more' as never} size={14} color={theme.color.text2} />
          </View>
        </View>
      </Pressable>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
        <ChromeButton>
          <InsightsButton />
        </ChromeButton>
        <ChromeButton>
          <View>
            <IconButton
              accessibilityLabel={
                hasUnreadNotifications ? 'Notifications, new items' : 'Notifications'
              }
              icon="notifications-none"
              onPress={onOpenNotifications}
            />
            {hasUnreadNotifications ? (
              <View
                accessible={false}
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 9,
                  width: 8,
                  height: 8,
                  borderRadius: theme.radius.pill,
                  backgroundColor: theme.color.danger,
                  borderWidth: 2,
                  borderColor: theme.color.surface,
                }}
              />
            ) : null}
          </View>
        </ChromeButton>
      </View>
    </View>
  );
}
