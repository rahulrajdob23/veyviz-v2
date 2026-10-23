import { isTestReplay, withTestReplay } from '../../../services/operatorPresentation';
import { useTranslation } from 'react-i18next';
import { useAppLanguage } from '../../i18n';
import { alertText, type AlertTextKey } from '../../i18n/catalogs/alerts';
// apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { HumanLocationLabel, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import {
  formatAlertAge,
  formatAlertStatusLine,
  formatOccurredAt,
  humanizeKey,
  resolveAlertEvidenceState,
  type AlertEvidenceState,
  type ProjectedAlert,
} from '../alertProjection';

// High is not Critical, and the queue is where that matters most: on this tenant
// a night is 77 High rows and one Critical row, and while the two wore the same
// tone and the same glyph the one row worth acting on was invisible in the
// column. All three of the pill's signals now differ - glyph, word, colour - and
// the order matters. The glyph is first because it survives greyscale, direct
// sunlight and colour blindness; the light palette leaves `danger` and
// `dangerHigh` at nearly the same darkness (see tokens.ts), so hue alone would
// separate them for some owners and not others. Critical keeps the filled error
// disc; High takes the bare exclamation, which reads as "act on this" without
// claiming the disc's finality. The triangle stays Medium's, as it already was.
const SEVERITY_PRESENTATION: Record<string, { tone: StatusTone; icon: string; labelKey: AlertTextKey }> = {
  critical: { tone: 'danger', icon: 'error', labelKey: 'critical' },
  high: { tone: 'dangerHigh', icon: 'priority-high', labelKey: 'high' },
  medium: { tone: 'warning', icon: 'warning', labelKey: 'medium' },
  low: { tone: 'neutral', icon: 'info', labelKey: 'low' },
  info: { tone: 'neutral', icon: 'info', labelKey: 'info' },
};

// A severity string the row does carry, but one this map does not recognise, is
// still shown in the row's own word - never silently dropped to the fallback,
// which would hide a real (if unfamiliar) severity behind a dash. It is
// humanized on the way out, not merely capitalised: an unrecognised `very_high`
// reached the screen as "Very_high" before, which is the same raw-key leak
// alertProjection.ts already forbids everywhere else.
function presentSeverity(severity: string | null, t: import('i18next').TFunction): {
  tone: StatusTone;
  icon: string;
  label: string;
} {
  if (!severity) return { tone: 'neutral', icon: 'help-outline', label: '\u2014' };
  const known = SEVERITY_PRESENTATION[severity];
  if (known) return { tone: known.tone, icon: known.icon, label: alertText(known.labelKey, t) };
  return { tone: 'neutral', icon: 'help-outline', label: humanizeKey(severity, t) };
}

// D3's own words (design-copy spec, "D3 Evidence viewer") for the two evidence
// forms, plus DESIGN_SYSTEM.md's language rule for the state before either exists.
const EVIDENCE_PRESENTATION: Record<AlertEvidenceState, { icon: string; labelKey: AlertTextKey }> = {
  clip: { icon: 'play-circle-filled', labelKey: 'playVideo' },
  still: { icon: 'image', labelKey: 'stillImage' },
  unavailable: { icon: 'image-not-supported', labelKey: 'noEvidence' },
};

export function AlertCard({
  alert,
  now,
  onPress,
  incident,
}: {
  alert: ProjectedAlert;
  // Injectable clock: the age on the pill row is relative, so a test cannot
  // assert it without one (same reason AttentionCard takes it).
  now?: Date;
  onPress: (alert: ProjectedAlert) => void;
  incident?: { timeRange: string; evidenceUnknown: boolean; originalDetails?: readonly string[] };
}) {
  const { t } = useTranslation('alerts');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const replay = isTestReplay(alert);
  const severity = presentSeverity(alert.severity, t);
  const evidence = incident?.evidenceUnknown ? { icon: 'launch', labelKey: 'incidentEvidenceHint' as const } : EVIDENCE_PRESENTATION[resolveAlertEvidenceState(alert)];
  // Two forms of the same instant, on purpose. The eye gets the compact age the
  // design draws (`34m`), which is what triage actually asks. A screen reader
  // gets the exact time, which is what a compact token cannot say out loud.
  const age = formatAlertAge(alert.occurredAt, now, locale);
  const time = incident?.timeRange ?? formatOccurredAt(alert.occurredAt, t, locale);
  const statusLine = incident?.evidenceUnknown
    ? [alert.status ? humanizeKey(alert.status, t) : null, alertText('incidentEvidenceHint', t)].filter(Boolean).join(' · ')
    : formatAlertStatusLine(alert, t);
  const cameraName = alert.cameraName;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        t(incident ? 'incidentA11y' : 'alertA11y', { severity: severity.label }),
        withTestReplay(alert.titleKey ? alertText(alert.titleKey, t) : alert.title, replay),
        // Spoken order matches the visual order: the matched name sits above
        // the camera name on screen (line 151), so it is read out before it
        // too. The match score is never in this string - only the name.
        alert.isWatchlistMatch && alert.watchlistPersonName
          ? t('matched', { name: alert.watchlistPersonName })
          : null,
        ...(incident?.originalDetails ?? []).map(text => t('originalText', { text })),
        cameraName,
        alert.location,
        time,
        statusLine,
      ]
        .filter((part): part is string => Boolean(part))
        .join('. ')}
      onPress={() => onPress(alert)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: theme.spacing.sm,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View
        accessible
        accessibilityLabel={alertText(evidence.labelKey, t)}
        style={{
          alignItems: 'center',
          backgroundColor: theme.color.surface2,
          borderRadius: theme.radius.md,
          height: 56,
          justifyContent: 'center',
          width: 56,
        }}
      >
        <MaterialIcons name={evidence.icon as never} size={24} color={theme.color.text3} />
      </View>

      <View style={{ flex: 1, gap: theme.spacing.xxs }}>
        {/* The design's pill row (markup 405-406): urgency on the left, age hard
            right in tabular figures so a column of cards reads as a column of
            ages. Both are announced in the row's own label above, so neither is
            marked accessible again here. */}
        <View
          style={{
            alignItems: 'center',
            flexDirection: 'row',
            gap: theme.spacing.xxs,
            justifyContent: 'space-between',
          }}
        >
          <StatusPill tone={severity.tone} icon={severity.icon} label={severity.label} />
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.caption,
              fontVariant: ['tabular-nums'],
              fontWeight: theme.fontWeight.medium,
            }}
          >
            {age}
          </Text>
        </View>
        {replay ? <Text accessibilityLabel="TEST REPLAY" style={{ color: theme.color.warning, fontFamily: theme.fontFamily.bold, fontSize: theme.fontSize.caption }}>TEST REPLAY</Text> : null}
        <Text
          numberOfLines={2}
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {alert.titleKey ? alertText(alert.titleKey, t) : alert.title}
        </Text>
        {incident?.originalDetails?.map(text => <Text key={text} style={{ color: theme.color.text2, fontFamily: theme.fontFamily.regular, fontSize: theme.fontSize.label }}>{t('originalText', { text })}</Text>)}
        {alert.isWatchlistMatch && alert.watchlistPersonName ? (
          <Text
            style={{
              color: theme.color.intel,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.label,
              fontWeight: theme.fontWeight.medium,
            }}
          >
            {t('matched', { name: alert.watchlistPersonName })}
          </Text>
        ) : null}
        {cameraName ? (
          <Text
            numberOfLines={1}
            style={{
              color: theme.color.text2,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.label,
              fontWeight: theme.fontWeight.medium,
            }}
          >
            {cameraName}
          </Text>
        ) : null}
        {alert.location ? <HumanLocationLabel site={alert.location} /> : null}
        {incident ? <Text style={{ color: theme.color.text3, fontFamily: theme.fontFamily.regular, fontSize: theme.fontSize.caption }}>{incident.timeRange}</Text> : null}
        {/* The workflow state and what there is to look at (markup 410). Without
            it the queue cannot say whether anyone has touched this alert, and a
            tap into an alert whose video has not landed is a wasted trip. */}
        <Text
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.caption,
          }}
        >
          {statusLine}
        </Text>
      </View>
    </Pressable>
  );
}
