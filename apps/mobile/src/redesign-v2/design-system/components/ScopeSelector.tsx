// apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { ALL_SITES, scopeLabel, useScope, type Scope } from '../../state/ScopeContext';
import { useServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';

export function ScopeSelector() {
  const theme = useTheme();
  // Sites come from the services seam, so every screen scopes correctly without
  // threading a prop - and no screen can quietly pass an empty list.
  const { sites } = useServices();
  const { scope, setScope } = useScope();
  const [open, setOpen] = useState(false);
  const label = scopeLabel(scope);

  function choose(next: Scope) {
    setScope(next);
    setOpen(false);
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Change scope. Currently ${label}`}
        onPress={() => setOpen(true)}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minHeight: theme.touch.minimum,
        }}
      >
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          {label}
        </Text>
        <MaterialIcons name={'expand-more' as never} size={20} color={theme.color.text2} />
      </Pressable>

      {/* Selection lives in a bottom sheet, in the thumb zone rather than a top-right menu. */}
      <Modal animationType="slide" transparent visible={open} onRequestClose={() => setOpen(false)}>
        <Pressable
          accessibilityLabel="Close scope selection"
          onPress={() => setOpen(false)}
          style={{ flex: 1, backgroundColor: theme.color.scrim, justifyContent: 'flex-end' }}
        >
          <View
            style={{
              backgroundColor: theme.color.surface,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
              padding: theme.spacing.md,
              gap: theme.spacing.xs,
            }}
          >
            <Text
              style={{
                color: theme.color.text,
                fontSize: theme.fontSize.section,
                fontWeight: theme.fontWeight.bold,
                fontFamily: theme.fontFamily.bold,
              }}
            >
              Show
            </Text>
            <ScrollView>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="All sites"
                onPress={() => choose(ALL_SITES)}
                style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
              >
                <Text
                  style={{
                    color: theme.color.text,
                    fontSize: theme.fontSize.body,
                    fontFamily: theme.fontFamily.regular,
                  }}
                >
                  All sites
                </Text>
              </Pressable>
              {sites.map((site) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={site.name}
                  key={site.id}
                  onPress={() => choose({ kind: 'site', siteId: site.id, siteName: site.name })}
                  style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
                >
                  <Text
                    style={{
                      color: theme.color.text,
                      fontSize: theme.fontSize.body,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {site.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
