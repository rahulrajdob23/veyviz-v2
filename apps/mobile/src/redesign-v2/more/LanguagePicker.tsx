import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { useAppLanguage } from '../i18n';
import { useOptionalServices } from '../state/ServicesContext';

// Also used before sign-in: language belongs to this device, not an account.
export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation('settings');
  const theme = useTheme();
  const { selection, setSelection, ready, pendingRestart } = useAppLanguage();
  const checkingAccess = useOptionalServices()?.checkingForegroundAccess === true;
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (checkingAccess) setOpen(false);
  }, [checkingAccess]);
  const choices = [
    { value: 'system', label: t('languageSystem') },
    { value: 'en', label: 'English' },
    { value: 'ar', label: 'العربية' },
  ] as const;

  const choose = async (value: 'system' | 'en' | 'ar') => {
    if (saving || !ready || value === selection) return;
    setSaving(true);
    setFailed(false);
    try {
      await setSelection(value);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const content = (
    <View>
      <SectionHeader title={t('language')} />
      <View accessibilityRole="radiogroup" style={{ borderWidth: 1, borderColor: theme.color.border, borderRadius: theme.radius.lg, backgroundColor: theme.color.surface }}>
        {choices.map(({ value, label }) => {
          const selected = value === selection;
          const disabled = !ready || saving;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              onPress={() => void choose(value)}
              style={{ minHeight: theme.touch.minimum + 8, padding: theme.spacing.sm, flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, opacity: disabled ? 0.6 : 1 }}
            >
              <Text style={{ flex: 1, color: theme.color.text, fontSize: theme.fontSize.body, fontFamily: theme.fontFamily.regular }}>{label}</Text>
              {selected ? <>
                <Text style={{ flexShrink: 1, color: theme.color.primary, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.medium }}>{t('languageSelected')}</Text>
                <Icon name="check" size={20} color={theme.color.primary} />
              </> : null}
            </Pressable>
          );
        })}
      </View>
      {pendingRestart ? <Text accessibilityLiveRegion="polite" style={{ color: theme.color.text2, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.regular, paddingTop: theme.spacing.xs }}>{t('languageRestart')}</Text> : null}
      {failed ? <Text accessibilityRole="alert" style={{ color: theme.color.danger, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.regular, paddingTop: theme.spacing.xs }}>{t('languageSaveFailed')}</Text> : null}
    </View>
  );

  if (!compact) return content;
  const currentLabel = choices.find((choice) => choice.value === selection)?.label ?? t('languageSystem');
  return <>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('languageOpen', { language: currentLabel })}
      disabled={checkingAccess}
      onPress={() => setOpen(true)}
      style={{ minHeight: theme.touch.minimum, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.spacing.xs, paddingHorizontal: theme.spacing.md }}
    >
      <Text style={{ color: theme.color.primary, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.medium }}>{t('language')}: {currentLabel}</Text>
      <Icon name="expand" size={20} color={theme.color.primary} />
    </Pressable>
    {!checkingAccess && <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={{ flex: 1, backgroundColor: '#0008', justifyContent: 'center', padding: theme.spacing.lg }}>
        <ScrollView accessibilityViewIsModal contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }} style={{ flexGrow: 0, backgroundColor: theme.color.surface, borderRadius: theme.radius.lg }}>
          {content}
          <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={{ minHeight: theme.touch.minimum, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: theme.color.primary, fontSize: theme.fontSize.body, fontFamily: theme.fontFamily.medium }}>{t('languageClose')}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>}
  </>;
}
