import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { DISCLAIMER } from '../constants/config';
import { colors, spacing } from '../theme';

export function Disclaimer() {
  return <Text style={styles.text}>{DISCLAIMER}</Text>;
}

const styles = StyleSheet.create({
  text: {
    color: colors.textFaint,
    fontSize: 11,
    textAlign: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    lineHeight: 15,
  },
});
