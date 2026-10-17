import { useAppLanguage } from '../../i18n';
import { localizedNumber } from '../../state/localizedFormatting';
import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/home/components/SiteCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { cameraOnlineMetric, type SiteSummary } from '../homeProjection';

const TONE_PRESENTATION: Record<
  SiteSummary['tone'],
  { tone: StatusTone; icon: string; label: string }
> = {
  healthy: { tone: 'healthy', icon: 'check-circle', label: 'allClear' },
  warning: { tone: 'warning', icon: 'warning', label: 'needsAttention' },
  danger: { tone: 'danger', icon: 'error', label: 'needsAttention' },
  unknown: { tone: 'neutral', icon: 'help-outline', label: 'statusUnknown' },
};

// The footer icon used to be a hard-coded green checkmark beside whatever the camera
// count actually said - a site with zero of four cameras online, or a count the app
// could not even establish, still showed the same reassuring green dot as a site with
// every camera up. "Healthy" is a claim that needs both numbers and needs them to
// agree; anything else is a fault or an open question, never green.
type CameraTone = 'healthy' | 'warning' | 'danger' | 'neutral';

function cameraTone(camerasOnline: number | null, camerasTotal: number | null): CameraTone {
  if (camerasOnline === null || camerasTotal === null || camerasTotal === 0) return 'neutral';
  if (camerasOnline <= 0) return 'danger';
  if (camerasOnline >= camerasTotal) return 'healthy';
  return 'warning';
}

const CAMERA_TONE_PRESENTATION: Record<
  CameraTone,
  { icon: string; colorKey: 'healthy' | 'warning' | 'danger' | 'text2' }
> = {
  healthy: { icon: 'online', colorKey: 'healthy' },
  warning: { icon: 'warning', colorKey: 'warning' },
  danger: { icon: 'error', colorKey: 'danger' },
  neutral: { icon: 'help-outline', colorKey: 'text2' },
};

// 40x40, prototype line 301 - a tile this size beside the pill is what turns a
// list of names into a list a person can scan by colour alone.
const TILE = 40;

export function SiteCard({
  site,
  onPress,
}: {
  site: SiteSummary;
  onPress: (site: SiteSummary) => void;
}) {
  const { t } = useTranslation('home');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const presentation = TONE_PRESENTATION[site.tone];
  // Same accent/soft pairing StatusPill computes for itself, so the icon tile
  // and the pill beside it always agree on colour instead of picking two.
  const accent = {
    healthy: theme.color.healthy,
    warning: theme.color.warning,
    danger: theme.color.danger,
    dangerHigh: theme.color.dangerHigh,
    intel: theme.color.intel,
    neutral: theme.color.text2,
  }[presentation.tone];
  const soft = {
    healthy: theme.color.healthySoft,
    warning: theme.color.warningSoft,
    danger: theme.color.dangerSoft,
    dangerHigh: theme.color.dangerHighSoft,
    intel: theme.color.intelSoft,
    neutral: theme.color.surface2,
  }[presentation.tone];
  // An unknown count renders as a dash, so "we do not know" never reads as "none".
  const cameraMetric = cameraOnlineMetric(site, t, locale);
  const cameras = site.camerasOnline !== null || site.camerasKnownOnline == null || site.camerasStatusNotReported == null
    ? t('cameraOnlineSentence', { online: localizedNumber(site.camerasOnline, locale), total: localizedNumber(site.camerasTotal, locale) })
    : `${localizedNumber(cameraMetric.value, locale)} ${cameraMetric.label.toLowerCase()} · ${cameraMetric.caption}`;
  const camPresentation =
    CAMERA_TONE_PRESENTATION[cameraTone(site.camerasOnline, site.camerasTotal)];
  // The pill and the screen-reader label have to agree on the same words - the pill
  // switches to the numeric "12 need attention" the moment there is a number to give,
  // and the label used to keep saying the generic "Needs attention" underneath it.
  const alertLabel =
    site.openAlerts !== null && site.openAlerts > 0
      ? t('needAttentionCount', { count: site.openAlerts, number: localizedNumber(site.openAlerts, locale) })
      : t(presentation.label);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('siteA11y', { name: site.name, status: alertLabel, cameras })}
      onPress={() => onPress(site)}
      style={({ pressed }) => ({
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      {/* Scanning a list of sites for the one in trouble, the pill has to be read
          first - not last, after the name and the camera count (prototype line
          300-303). This row puts it on the same line as the tile, at the top. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View
          style={{
            width: TILE,
            height: TILE,
            borderRadius: theme.radius.md,
            backgroundColor: soft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon color={accent} name={presentation.icon} size={20} />
        </View>
        <StatusPill icon={presentation.icon} label={alertLabel} tone={presentation.tone} />
      </View>

      <Text
        style={{
          marginTop: theme.spacing.sm,
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          lineHeight: theme.lineHeight.section,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
          flexShrink: 1,
        }}
      >
        {site.name}
      </Text>

      {/* Footer below a rule line (prototype line 306), so the camera count reads
          as detail under the name instead of competing with it for the same line. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.xxs,
          marginTop: theme.spacing.sm,
          paddingTop: theme.spacing.sm,
          borderTopWidth: 1,
          borderTopColor: theme.color.border,
        }}
      >
        <Icon color={theme.color[camPresentation.colorKey]} name={camPresentation.icon} size={15} />
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.label,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
            flexShrink: 1,
          }}
        >
          {cameras}
        </Text>
      </View>
    </Pressable>
  );
}
