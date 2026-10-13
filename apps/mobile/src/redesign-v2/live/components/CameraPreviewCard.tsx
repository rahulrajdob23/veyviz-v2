// apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, StatusPill } from '../../design-system/components';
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

// The phone's text-size setting still enlarges everything inside a tile, but only
// this far. A tile is a square half a phone wide; at the largest system setting an
// uncapped caption grows until the tile is caption and no picture at all. The card
// used to answer that by deleting the place line outright above a threshold, which
// meant most owners never saw which site or zone a camera was in. Capping the growth
// keeps both lines on every tile, and the full untruncated caption is always in the
// tile's spoken label, so a screen-reader owner loses nothing to the cap.
const TILE_MAX_FONT_SCALE = 1.5;

export interface CameraPreviewCardProps {
  /** The camera's own name. Never a resource id or agent id - see house rules. */
  name: string;
  healthLabel?: string;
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
  healthLabel,
  location,
  decision,
  feedStatus,
  cameraKnownOffline = false,
  imageUri,
  children,
  onPress,
}: CameraPreviewCardProps) {
  const theme = useTheme();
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
      accessibilityLabel={`${name}. ${location ? location + '. ' : ''}${label}.${healthLabel ? ' ' + healthLabel + '.' : ''}`}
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
      {healthLabel ? (
        <Text
          style={{
            color: theme.color.text,
            paddingHorizontal: 8,
            paddingVertical: 4,
            fontSize: 11,
          }}
        >
          {healthLabel}
        </Text>
      ) : null}
      <View style={[styles.mediaFrame, { borderRadius: theme.radius.lg }]}>
        {showsMedia ? (
          <>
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

            <View style={styles.statusRow}>
              <StatusPill tone={status.tone} icon={status.icon} label={label} />
            </View>

            {/* Over live video the caption has no known backdrop. A camera pointed at
                a white wall renders one pass of the scrim token to mid-grey, where the
                place line measured 2.1:1 and the name 4.2:1 - both under AA, and the
                exact reason an owner in a pale corridor could not tell two tiles apart.
                Two passes of the same token take that worst case to 5.3:1 for the place
                line and 10:1 for the name, in both app themes.
                ponytail: two stacked views instead of the prototype's own top-to-bottom
                fade (design markup line 358), because expo-linear-gradient is not a
                dependency of this app. Upgrade path: one gradient view, at the design's
                own fade, once that package lands.
                Forcing the dark scheme inside is what makes the text reliably light in
                both app themes without inventing a colour outside the token set. */}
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
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFillObject, { backgroundColor: theme.color.scrim }]}
              />
              <View style={styles.scrimContent}>
                <ThemeProvider scheme="dark">
                  <TileCaption name={name} location={location} />
                </ThemeProvider>
              </View>
            </View>
          </>
        ) : (
          <>
            {/* Never a blank black card: a surface fill plus an icon and its own word,
                never colour alone, fills the frame whenever there is no live frame to show. */}
            <View style={styles.placeholder}>
              <Icon name={status.icon} size={32} color={theme.color.text2} />
              <Text
                maxFontSizeMultiplier={TILE_MAX_FONT_SCALE}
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

            {/* No video means no dark backdrop to write on. The scrim exists for video;
                over the card's own pale surface it turned the place line to 2.4:1 in the
                light theme, which is the theme the app starts in. With nothing to darken,
                the caption sits below the placeholder in the ambient theme's own text
                colours - the pair the token contract already proves at AA - instead of
                floating over it in dark-on-light. */}
            <View style={styles.caption}>
              <TileCaption name={name} location={location} />
            </View>
          </>
        )}
      </View>
    </Pressable>
  );
}

// Name and place, drawn the same way whether they sit over video or under a
// placeholder.
//
// One line each. The tile is half a phone wide, so the name is set at the design's
// own tile size (nearest token to its 12px) and shrinks rather than losing its tail,
// because "Gate Entrance North" and "Gate Entrance South" are told apart by exactly
// the word a truncation would eat. The place line is a size smaller so the two never
// read as one run-on line, and its tail is the safest thing on the tile to clip: the
// zone is already the heading this tile sits under in the Live tree.
//
// Not HumanLocationLabel: `location` arrives here already joined into one human
// string, so none of that component's site/floor/zone joining applies, and a tile
// needs the line count and the scale cap that a full-width label does not.
function TileCaption({ name, location }: { name: string; location: string }) {
  const theme = useTheme();
  return (
    <>
      <Text
        adjustsFontSizeToFit
        maxFontSizeMultiplier={TILE_MAX_FONT_SCALE}
        minimumFontScale={0.85}
        numberOfLines={1}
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
          numberOfLines={1}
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
  // Square, as the design draws it (markup line 353, `aspect-ratio:1/1`). Two square
  // tiles per phone row is what lets the Live tree show a zone's cameras without the
  // row pushing the next heading off screen.
  mediaFrame: { aspectRatio: 1, overflow: 'hidden', width: '100%' },
  media: { flex: 1, height: '100%', width: '100%' },
  recoveringMedia: { opacity: 0.7 },
  placeholder: {
    alignItems: 'center',
    // Takes whatever the caption below it does not, so the icon and its word centre
    // in the space that is actually left instead of being pushed off the tile.
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 8,
  },
  statusRow: { position: 'absolute', right: 8, top: 60 },
  caption: { gap: 2, paddingBottom: 8, paddingHorizontal: 12, paddingTop: 4 },
  // Carries no padding of its own, so the second tint pass above can cover the whole
  // strip edge to edge. The padding lives on scrimContent instead.
  scrim: {
    bottom: 0,
    left: 0,
    // A hard ceiling, not a hope: even at the largest text this phone offers, half
    // the tile stays picture. Both lines fit inside it at every scale the cap above
    // allows, so this clips nothing - it is the backstop, not the mechanism.
    maxHeight: '48%',
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
  },
  scrimContent: { gap: 2, paddingHorizontal: 12, paddingVertical: 8 },
});
