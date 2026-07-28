// apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx
import React from 'react';
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { HumanLocationLabel, StatusPill } from '../../design-system/components';
import { ThemeProvider, useTheme } from '../../design-system/theme';
import { previewStatusLabel, type PreviewDecision, type PreviewFeedStatus } from '../previewPolicy';

// previewPolicy.ts's own word for a feed rebuilding after a drop is 'Reconnecting'
// (previewPolicy.contract.test.mjs locks that exact string, so the policy file is
// never touched here). The design copy's canonical word for the same state is
// 'Recovering' (DESIGN_SYSTEM.md media treatment; also named in this component's own
// task brief). Same tone, same icon - only the on-screen word is renamed, at the
// presentation edge, so the prototype's exact copy shows up without editing the
// shared policy file two other screens already depend on.
const LABEL_OVERRIDE: Record<string, string> = { Reconnecting: 'Recovering' };

export interface CameraPreviewCardProps {
  /** The camera's own name. Never a resource id or agent id - see house rules. */
  name: string;
  /** Pre-joined human location, e.g. "Apex Warehouse · Loading bay" (live/records.ts:resolveLocation). Omitted, never replaced by an id, when nothing resolves. */
  location: string;
  decision: PreviewDecision;
  feedStatus: PreviewFeedStatus;
  /** True only when the camera itself reported offline, so a failure of this phone's own video connection is never announced as a broken camera. */
  cameraKnownOffline?: boolean;
  /** A still frame for the data-saver / thumbnail path. Ignored while the preview is not active. */
  imageUri?: string | null;
  /** An active media surface (e.g. a live video view) supplied by the screen that owns the transport. Takes priority over imageUri. */
  children?: React.ReactNode;
  onPress?: () => void;
}

// The card is presentation only: it takes a decision + feed status already computed
// by previewPolicy.ts and renders the one truthful state that follows from them. It
// never guesses at streamability itself, so a screen cannot make this card lie by
// skipping the policy call.
export function CameraPreviewCard({
  name,
  location,
  decision,
  feedStatus,
  cameraKnownOffline = false,
  imageUri,
  children,
  onPress,
}: CameraPreviewCardProps) {
  const theme = useTheme();
  // The caption is absolutely positioned inside a fixed square, so its height is
  // purely a function of the text's line height. At the phone's largest font
  // setting an uncapped caption grows until it covers the picture entirely - the
  // owner turns the text up and the video disappears. Above this scale the second
  // line is dropped, and the scrim can never take more than a third of the tile.
  const { fontScale } = useWindowDimensions();
  const crowded = fontScale >= 1.3;
  const status = previewStatusLabel(decision, feedStatus, cameraKnownOffline);
  const label = LABEL_OVERRIDE[status.label] ?? status.label;
  // A preview the app chose to stop, or one the policy marked inactive for any other
  // reason, never shows a frame - even if a screen passed one in anyway. Showing a
  // frozen frame during "Live view paused" would read as the camera still watching.
  const showsMedia = decision.active && Boolean(children || imageUri);
  const recovering = status.tone === 'warning';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${location ? location + '. ' : ''}${label}.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          borderRadius: theme.radius.lg,
          borderWidth: 1,
          borderColor: theme.color.border,
          backgroundColor: theme.color.surface2,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
      ]}
    >
      <View style={[styles.mediaFrame, { borderRadius: theme.radius.lg }]}>
        {showsMedia ? (
          <View style={[styles.media, recovering && styles.recoveringMedia]}>
            {children ?? (
              <Image
                accessibilityIgnoresInvertColors
                resizeMode="cover"
                source={{ uri: imageUri as string }}
                style={styles.media}
              />
            )}
          </View>
        ) : (
          // Never a blank black card: a surface fill plus an icon and its own word,
          // never colour alone, fills the frame whenever there is no live frame to show.
          <View style={styles.placeholder}>
            <MaterialIcons name={status.icon as never} size={32} color={theme.color.text2} />
            <Text
              numberOfLines={2}
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.label,
                fontFamily: theme.fontFamily.medium,
                textAlign: 'center',
              }}
            >
              {label}
            </Text>
          </View>
        )}

        {showsMedia ? (
          <View style={styles.statusRow}>
            <StatusPill tone={status.tone} icon={status.icon} label={label} />
          </View>
        ) : null}

        {/* The scrim always sits over the media, never over the app chrome, so it needs
            reliably light text in both app themes - forcing the dark scheme here reuses
            the existing shared text components instead of adding a new colour token. */}
        <View
          style={[
            styles.scrim,
            {
              backgroundColor: theme.color.scrim,
              borderBottomLeftRadius: theme.radius.lg,
              borderBottomRightRadius: theme.radius.lg,
            },
          ]}
        >
          <ThemeProvider scheme="dark">
            <ScrimLabel name={name} location={crowded ? '' : location} />
          </ThemeProvider>
        </View>
      </View>
    </Pressable>
  );
}

function ScrimLabel({ name, location }: { name: string; location: string }) {
  const theme = useTheme();
  return (
    <>
      <Text
        numberOfLines={1}
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {name}
      </Text>
      {location ? <HumanLocationLabel site={location} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  // Square, as the design draws it (markup line 353, `aspect-ratio:1/1`). Two square
  // tiles per phone row is what lets the Live tree show a zone's cameras without the
  // row pushing the next heading off screen.
  mediaFrame: { aspectRatio: 1, overflow: 'hidden', width: '100%' },
  media: { flex: 1, height: '100%', width: '100%' },
  recoveringMedia: { opacity: 0.7 },
  placeholder: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 16,
  },
  statusRow: { position: 'absolute', right: 8, top: 8 },
  scrim: {
    bottom: 0,
    gap: 2,
    left: 0,
    // A hard ceiling, not a hope: whatever the font scale, two thirds of the tile
    // stay picture. Without it the caption is free to grow over the whole square.
    maxHeight: '34%',
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'absolute',
    right: 0,
  },
});
