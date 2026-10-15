import { useAppLanguage } from '../../i18n';
import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/home/components/AttentionCard.tsx
//
// The design's attention card (prototype lines 240-249) is read in four passes and each
// one is a separate element: the coloured left bar says how bad without being read, the
// tinted tile says what kind of problem before it is read, the tag plus age says whether
// it can wait, and the footer says whether the owner can go and verify it themselves.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../../design-system/theme';
import { attentionTone, formatIncidentAge, type AttentionItem } from '../attentionRanking';
import { humanizeAlertTitle } from '../../alerts/alertProjection';

const KIND_ICON: Record<AttentionItem['kind'], string> = {
  'urgent-alert': 'error',
  'watchlist-match': 'person-search',
  'camera-fault': 'videocam-off',
  'vehicle-activity': 'directions-car',
};

// The design's three tags, one word each (prototype 244). Colour never carries the state
// on its own - the word is always there beside it.
const TONE_LABEL = { urgent: 'urgent', attention: 'attention', watchlist: 'watchlist' } as const;

const TILE = 44;

export function AttentionCard({
  item,
  now,
  onPress,
}: {
  item: AttentionItem;
  // Injectable clock: the age is relative, so a test cannot assert it without one.
  now?: Date;
  onPress: (item: AttentionItem) => void;
}) {
  const { t } = useTranslation('home');
  const { t: alertT } = useTranslation('alerts');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const tone = attentionTone(item);
  const accent = {
    urgent: theme.color.danger,
    attention: theme.color.warning,
    watchlist: theme.color.intel,
  }[tone];
  const soft = {
    urgent: theme.color.dangerSoft,
    attention: theme.color.warningSoft,
    watchlist: theme.color.intelSoft,
  }[tone];
  const age = formatIncidentAge(item.occurredAt, now, t, locale);
  const title = item.titleKey ? t(item.titleKey) : item.rawTitle !== undefined ? humanizeAlertTitle(item.rawTitle, alertT) : item.title;
  const evidenceLabel = t(item.evidence.labelKey ?? 'evidenceUnknown');

  return (
    <Pressable
      accessibilityRole="button"
      // The tag and the age are colour and 11px type on screen; a screen reader gets
      // them as words, in the order the eye reads them.
      accessibilityLabel={t('attentionA11y', { tone: t(TONE_LABEL[tone]), age, title, location: item.detail, evidence: evidenceLabel })}
      onPress={() => onPress(item)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: theme.spacing.sm,
        padding: theme.spacing.sm,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        // The 4px severity bar the whole stack is scanned by.
        borderStartWidth: 4,
        borderStartColor: accent,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
        // The border-vs-fill contrast alone is 1.23:1 - invisible. A stack of
        // same-severity cards (three urgent alerts in a row share one accent
        // colour) needs the design's own elevation, not just the border, to
        // read as separate cards. theme.color.text stands in for the design's
        // literal shadow hex - both are the same near-black navy, and a raw
        // hex here would fail the token gate.
        shadowColor: theme.color.text,
        shadowOpacity: 0.05,
        shadowRadius: 22,
        shadowOffset: { width: 0, height: 8 },
        elevation: 2,
      })}
    >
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
        <MaterialIcons name={KIND_ICON[item.kind] as never} size={22} color={accent} />
      </View>

      <View style={{ flex: 1, gap: theme.spacing.xxs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
          <Text
            style={{
              color: accent,
              fontSize: theme.fontSize.caption,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
              letterSpacing: 0.5,
            }}
          >
            {t(TONE_LABEL[tone]).toUpperCase()}
          </Text>
          <Text
            style={{
              color: theme.color.text3,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {age}
          </Text>
        </View>

        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          {title}
        </Text>

        {item.detail ? (
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.label,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {item.detail}
          </Text>
        ) : null}

        {/* Stated before the tap, so a card that leads to nothing watchable never
            becomes a dead end discovered on the next screen. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xxs }}>
          <MaterialIcons name={item.evidence.icon as never} size={14} color={theme.color.text2} />
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.caption,
              fontWeight: theme.fontWeight.semibold,
              fontFamily: theme.fontFamily.semibold,
            }}
          >
            {evidenceLabel}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}
