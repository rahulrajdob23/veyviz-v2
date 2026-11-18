import { useTranslation } from 'react-i18next';
import { liveData } from '../copy';
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { previewStatusLabel, type PreviewDecision, type PreviewFeedStatus } from '../previewPolicy';

// Limit only placeholder status text; camera identity follows the selected text size.
const TILE_MAX_FONT_SCALE = 1.5;

export interface CameraPreviewCardProps {
  /** The camera's own name, never a resource or agent id. */
  name: string;
  healthLabel?: string;
  startupSlow?: boolean;
  /** Joined human site/floor/area names; omit unresolved names rather than showing ids. */
  location: string;
  captionLocation?: string;
  decision: PreviewDecision;
  feedStatus: PreviewFeedStatus;
  /** Only an outage reported by the camera, never a failure of this phone's connection. */
  cameraKnownOffline?: boolean;
  imageUri?: string | null;
  children?: React.ReactNode;
  favourite?: React.ReactNode;
  maxMediaHeight?: number;
  retainMedia?: boolean;
  onPress?: () => void;
}

export function CameraPreviewCard({
  name,
  healthLabel,
  startupSlow = false,
  location,
  captionLocation = location,
  decision,
  feedStatus,
  cameraKnownOffline = false,
  imageUri,
  children,
  favourite,
  maxMediaHeight,
  retainMedia = false,
  onPress,
}: CameraPreviewCardProps) {
  const theme = useTheme();
  const { t } = useTranslation('live');
  const status = previewStatusLabel(decision, feedStatus, cameraKnownOffline);
  const label = startupSlow && decision.active && (feedStatus === 'idle' || feedStatus === 'connecting')
    ? t('startupSlow') : decision.active && feedStatus === 'stale' ? t('recovering') : status.label;
  const showsMedia = Boolean(children || imageUri) && (decision.active || retainMedia);

  return (
    <View style={[styles.card, { borderRadius: theme.radius.lg, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surface2 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[liveData(name), location ? liveData(location) : '', label, healthLabel].filter(Boolean).join('. ') + '.'}
        accessibilityHint={decision.active && feedStatus === 'relay-time-up' ? t('watchAgain') : undefined}
        onPress={onPress}
        style={({ pressed }) => [
          {
            transform: [{ scale: pressed ? 0.98 : 1 }],
          },
        ]}
      >
        <View testID="camera-preview-media-frame" style={[styles.mediaFrame, maxMediaHeight === undefined ? undefined : { maxHeight: maxMediaHeight }]}>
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
          ) : label ? (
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
          ) : null}
        </View>
      </Pressable>
      <View testID="camera-preview-footer" style={styles.caption}>
        <Pressable accessible={false} onPress={onPress} style={styles.captionText}>
          <TileCaption name={name} location={captionLocation} />
          {showsMedia && label && status.tone !== 'healthy' ? (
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
        </Pressable>
        {favourite ? <View testID="camera-favourite-caption">{favourite}</View> : null}
      </View>
    </View>
  );
}

function TileCaption({ name, location }: { name: string; location: string }) {
  const theme = useTheme();
  return (
    <>
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.label,
          fontFamily: theme.fontFamily.bold,
          lineHeight: theme.lineHeight.label,
        }}
      >
        {liveData(name)}
      </Text>
      {location ? (
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
            lineHeight: theme.lineHeight.caption,
          }}
        >
          {liveData(location)}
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
  caption: { alignItems: 'flex-start', flexDirection: 'row', minHeight: 44 },
  captionText: { flex: 1, minHeight: 44, minWidth: 0, gap: 2, paddingStart: 8, paddingVertical: 4 },
});
