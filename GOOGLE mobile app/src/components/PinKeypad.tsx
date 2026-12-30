import React, { useCallback, useEffect, useRef } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { RADIUS, SPACING, type Palette } from "../theme";

const KEY_ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
] as const;

const KEY_SIZE = 70;

export function PinKeypad({
  palette,
  pin,
  loading,
  error,
  biometricAvailable,
  onChange,
  onSubmit,
  onBiometric,
}: {
  palette: Palette;
  pin: string;
  loading: boolean;
  error: string | null;
  biometricAvailable: boolean;
  onChange: (next: string) => void;
  onSubmit: (completedPin: string) => void;
  onBiometric?: () => void;
}) {
  const pinRef = useRef(pin);
  pinRef.current = pin;

  const triggerTapHaptic = useCallback(() => {
    if (Platform.OS !== "web") {
      Haptics.selectionAsync().catch(() => {});
    }
  }, []);

  const handleDigit = useCallback(
    (digit: string) => {
      if (loading || pinRef.current.length >= 4) return;
      triggerTapHaptic();
      const next = `${pinRef.current}${digit}`;
      pinRef.current = next;
      onChange(next);
      if (next.length === 4) {
        setTimeout(() => onSubmit(next), 90);
      }
    },
    [loading, onChange, onSubmit, triggerTapHaptic]
  );

  const handleBackspace = useCallback(() => {
    if (loading || pinRef.current.length === 0) return;
    triggerTapHaptic();
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    onChange(next);
  }, [loading, onChange, triggerTapHaptic]);

  const handleClear = useCallback(() => {
    if (loading || pinRef.current.length === 0) return;
    triggerTapHaptic();
    pinRef.current = "";
    onChange("");
  }, [loading, onChange, triggerTapHaptic]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === "Escape" || e.key === "Delete") {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleBackspace, handleClear, handleDigit]);

  return (
    <View style={styles.container}>
      <View style={styles.brand}>
        <View
          style={[
            styles.logoFrame,
            {
              backgroundColor: "#1C1814",
              borderColor: palette.mode === "dark" ? "#3B3122" : "rgba(154,107,6,0.28)",
            },
          ]}
        >
          <Image
            source={require("../../assets/icon-main.png")}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="MEEKA'S ERP logo"
          />
        </View>
        <Text style={[styles.eyebrow, { color: palette.accent }]}>MEEKA&apos;S ERP</Text>
        <Text style={[styles.title, { color: palette.text }]}>Admin Console</Text>
        <Text style={[styles.subtitle, { color: palette.muted }]}>
          {loading ? "Signing you in…" : "Enter your 4-digit passcode"}
        </Text>
      </View>

      <View style={styles.dotsRow} accessibilityLabel={`${pin.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((idx) => {
          const filled = idx < pin.length;
          return (
            <View
              key={idx}
              style={[
                styles.dot,
                {
                  borderColor: error ? palette.danger : filled ? palette.accent : palette.border,
                  backgroundColor:
                    error && filled ? palette.danger : filled ? palette.accent : "transparent",
                },
              ]}
            />
          );
        })}
      </View>

      <View style={styles.messageSlot}>
        {error ? (
          <Text
            style={[styles.errorText, { color: palette.danger }]}
            accessibilityLiveRegion="polite"
            numberOfLines={2}
          >
            {error}
          </Text>
        ) : null}
      </View>

      <View style={styles.pad}>
        {KEY_ROWS.map((row) => (
          <View key={row.join("")} style={styles.row}>
            {row.map((digit) => (
              <Pressable
                key={digit}
                disabled={loading}
                onPress={() => handleDigit(digit)}
                accessibilityRole="button"
                accessibilityLabel={digit}
                style={({ pressed }) => [
                  styles.key,
                  {
                    backgroundColor: pressed ? palette.accentSoft : palette.surface,
                    borderColor: pressed ? palette.accent : palette.border,
                    opacity: loading ? 0.55 : 1,
                    transform: [{ scale: pressed ? 0.94 : 1 }],
                  },
                ]}
              >
                <Text style={[styles.keyText, { color: palette.text }]}>{digit}</Text>
              </Pressable>
            ))}
          </View>
        ))}

        <View style={styles.row}>
          <Pressable
            disabled={loading}
            onPress={handleClear}
            accessibilityRole="button"
            accessibilityLabel="Clear PIN"
            style={({ pressed }) => [
              styles.actionKey,
              {
                backgroundColor: pressed ? palette.surfaceAlt : "transparent",
                opacity: pin.length === 0 ? 0.45 : 1,
              },
            ]}
          >
            <Text style={[styles.secondaryKeyText, { color: palette.muted }]}>Clear</Text>
          </Pressable>

          <Pressable
            disabled={loading}
            onPress={() => handleDigit("0")}
            accessibilityRole="button"
            accessibilityLabel="0"
            style={({ pressed }) => [
              styles.key,
              {
                backgroundColor: pressed ? palette.accentSoft : palette.surface,
                borderColor: pressed ? palette.accent : palette.border,
                opacity: loading ? 0.55 : 1,
                transform: [{ scale: pressed ? 0.94 : 1 }],
              },
            ]}
          >
            <Text style={[styles.keyText, { color: palette.text }]}>0</Text>
          </Pressable>

          <Pressable
            disabled={loading}
            onPress={handleBackspace}
            accessibilityRole="button"
            accessibilityLabel="Delete last digit"
            style={({ pressed }) => [
              styles.actionKey,
              {
                backgroundColor: pressed ? palette.surfaceAlt : "transparent",
                opacity: pin.length === 0 ? 0.45 : 1,
              },
            ]}
          >
            <Ionicons name="backspace-outline" size={24} color={palette.text} />
          </Pressable>
        </View>
      </View>

      {biometricAvailable && onBiometric ? (
        <Pressable
          disabled={loading}
          onPress={onBiometric}
          accessibilityRole="button"
          accessibilityLabel="Unlock with biometrics"
          style={({ pressed }) => [
            styles.bioButton,
            {
              backgroundColor: pressed ? palette.accentSoft : palette.surface,
              borderColor: palette.border,
            },
          ]}
        >
          <Ionicons name="finger-print" size={19} color={palette.accent} />
          <Text style={[styles.bioText, { color: palette.text }]}>Unlock with biometrics</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    maxWidth: 296,
    alignItems: "center",
    alignSelf: "center",
  },
  brand: {
    alignItems: "center",
    marginBottom: SPACING.lg,
  },
  logoFrame: {
    width: 72,
    height: 72,
    borderRadius: 22,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    shadowColor: "#1C1814",
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  logo: {
    width: 48,
    height: 48,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.4,
    marginBottom: 3,
  },
  title: {
    fontSize: 25,
    fontWeight: "700",
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 5,
  },
  dotsRow: {
    flexDirection: "row",
    gap: 16,
    marginBottom: 6,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  messageSlot: {
    minHeight: 28,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
    paddingHorizontal: SPACING.sm,
  },
  errorText: {
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  pad: {
    width: "100%",
    gap: 14,
    alignItems: "center",
  },
  row: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 6,
  },
  key: {
    width: KEY_SIZE,
    height: KEY_SIZE,
    borderRadius: KEY_SIZE / 2,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#1C1814",
    shadowOpacity: 0.05,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  actionKey: {
    width: KEY_SIZE,
    height: KEY_SIZE,
    borderRadius: KEY_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  keyText: {
    fontSize: 24,
    fontWeight: "600",
  },
  secondaryKeyText: {
    fontSize: 14,
    fontWeight: "600",
  },
  bioButton: {
    marginTop: SPACING.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  bioText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
