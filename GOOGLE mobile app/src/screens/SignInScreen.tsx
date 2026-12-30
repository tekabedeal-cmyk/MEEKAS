import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { PinKeypad } from "../components/PinKeypad";
import { SPACING, type Palette, type ThemeMode } from "../theme";

export function SignInScreen({
  palette,
  themeMode,
  pin,
  loading,
  error,
  biometricAvailable,
  onChangePin,
  onSubmitPin,
  onBiometricUnlock,
  onToggleTheme,
}: {
  palette: Palette;
  themeMode: ThemeMode;
  pin: string;
  loading: boolean;
  error: string | null;
  biometricAvailable: boolean;
  onChangePin: (next: string) => void;
  onSubmitPin: (completedPin: string) => void;
  onBiometricUnlock?: () => void;
  onToggleTheme?: () => void;
}) {
  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <View style={styles.topRow}>
        <View />
        {onToggleTheme ? (
          <Pressable
            onPress={onToggleTheme}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Switch light or dark theme"
            style={[
              styles.themeBtn,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <Ionicons
              name={themeMode === "dark" ? "sunny-outline" : "moon-outline"}
              size={18}
              color={palette.text}
            />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.center}>
        <PinKeypad
          palette={palette}
          pin={pin}
          loading={loading}
          error={error}
          biometricAvailable={biometricAvailable}
          onChange={onChangePin}
          onSubmit={onSubmitPin}
          onBiometric={onBiometricUnlock}
        />
      </View>

      <View style={styles.footer}>
        <Ionicons name="lock-closed-outline" size={13} color={palette.muted} />
        <Text style={[styles.hint, { color: palette.muted }]}>
          Secured session · Admin access only
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: SPACING.xl,
    paddingTop: 24,
    paddingBottom: SPACING.lg,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 40,
  },
  themeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingTop: SPACING.sm,
  },
  hint: {
    fontSize: 12,
  },
});
