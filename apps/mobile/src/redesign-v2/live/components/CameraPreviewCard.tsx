import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { previewStatusLabel, type PreviewDecision, type PreviewFeedStatus } from '../previewPolicy';

const LABEL_OVERRIDE: Record<string, string> = { Reconnecting: 'Recovering' };
// Keep captions readable at large text sizes; the spoken label keeps the full name.
const TILE_MAX_FONT_SCALE = 1.5;

export interface CameraPreviewCardProps {
  /** The camera's own name, never a resource or agent id. */
  name: string;
  healthLabel?: string;
  startupSlow?: boolean;
  /** Joined human site/floor/area names; omit unresolved names rather than showing ids. */
  location: string;
  decision: PreviewDecision;
  feedStatus: PreviewFeedStatus;
  /** Only an outage reported by the camera, never a failure of this phone's connection. */
  cameraKnownOffline?: boolean;
  imageUri?: string | null;
  children?: React.ReactNode;
  favourite?: React.ReactNode;
  onPress?: () => void;
}

export function CameraPreviewCard({
  name,
  healthLabel,
  startupSlow = false,
  location,
  decision,
  feedStatus,
  cameraKnownOffline = false,
  imageUri,
  children,
  favourite,
  onPress,
}: CameraPreviewCardProps) {
  const theme = useTheme();
  const status = previewStatusLabel(decision, feedStatus, cameraKnownOffline);
  const label =
    startupSlow && status.label === 'Connecting'
      ? 'Connecting · taking longer than expected'
      : (LABEL_OVERRIDE[status.label] ?? status.label);
  // An inactive preview must never show a frozen frame as though it were still watching.
  const showsMedia = decision.active && Boolean(children || imageUri);

  return (
    <View style={[styles.card, { borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surface2 }]}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${location ? location + '. ' : ''}${label}.${healthLabel ? ' ' + healthLabel + '.' : ''}`}
      onPress={onPress}
      style={({ pressed }) => [
        {
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
      ]}
    >
      <View testID="camera-preview-media-frame" style={styles.mediaFrame}>
        {showsMedia ? (
          <View style={styles.media}>
            {children ?? (
              <Image
                accessibilityIgnoresInvertColors
                resizeMode="contain"
                source={{ uri: imageUri as string }}
                style={styles.media}
              />
            )}
          </View>
        ) : (
          <View style={styles.placeholder}>
            <Icon name={status.icon} size={32} color={theme.color.text2} />
            <Text
              maxFontSizeMultiplier={TILE_MAX_FONT_SCALE}
              numberOfLines={3}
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
      </View>
      <View testID="camera-preview-footer" style={styles.caption}>
        <TileCaption name={name} location={location} />
        {showsMedia && status.tone !== 'healthy' ? (
          <Text
            accessibilityLiveRegion="polite"
            maxFontSizeMultiplier={TILE_MAX_FONT_SCALE}
            numberOfLines={2}
            style={{
              color: status.tone === 'warning' ? theme.color.warning : theme.color.text2,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.medium,
            }}
          >
            {label}
          </Text>
        ) : null}
      </View>
    </Pressable>
    {favourite ? <View testID="camera-favourite-footer" style={{ paddingHorizontal: 2 }}>{favourite}</View> : null}
    </View>
  );
}

function TileCaption({ name, location }: { name: string; location: string }) {
  const theme = useTheme();
  return (
    <>
      <Text
        adjustsFontSizeToFit
        maxFontSizeMultiplier={TILE_MAX_FONT_SCALE}
        minimumFontScale={0.85}
        numberOfLines={2}
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.label,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {name}
      </Text>
      {location ? (
        <Text
          maxFontSizeMultiplier={TILE_MAX_FONT_SCALE}
          numberOfLines={2}
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {location}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  mediaFrame: { aspectRatio: 16 / 9, overflow: 'hidden', width: '100%' },
  media: { flex: 1, height: '100%', width: '100%' },
  placeholder: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 8,
  },
  caption: { gap: 2, paddingHorizontal: 10, paddingVertical: 8 },
});
