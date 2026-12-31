import React, { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { RADIUS, SPACING, type Palette } from "../theme";

export function ConfirmSheet({
  palette,
  visible,
  title,
  message,
  confirmLabel,
  confirmTone = "danger",
  centered = false,
  bottomOffset = 0,
  requireNote = false,
  notePlaceholder = "Add an optional note…",
  busy = false,
  onCancel,
  onConfirm,
}: {
  palette: Palette;
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  confirmTone?: "accent" | "ok" | "danger";
  centered?: boolean;
  bottomOffset?: number;
  requireNote?: boolean;
  notePlaceholder?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");

  useEffect(() => {
    if (visible) setNote("");
  }, [visible]);

  const confirmBg =
    confirmTone === "ok"
      ? palette.ok
      : confirmTone === "accent"
        ? palette.accent
        : palette.danger;

  const confirmFg = confirmTone === "accent" ? palette.accentText : "#FFFFFF";

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[styles.backdrop, centered && styles.centeredBackdrop]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={busy ? undefined : onCancel} />
          <View
          style={[
            styles.sheet,
            centered && styles.centeredSheet,
            bottomOffset > 0 && styles.floatingSheet,
            bottomOffset > 0 && { marginBottom: bottomOffset },
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <ScrollView
            style={centered ? styles.centeredBody : undefined}
            contentContainerStyle={styles.dialogBodyContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={centered}
          >
            <View style={[styles.handle, { backgroundColor: palette.border }]} />
            <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
            <Text style={[styles.message, { color: palette.muted }]}>{message}</Text>

            <Text style={[styles.inputLabel, { color: palette.text }]}>
              Note{requireNote ? " (recommended)" : " (optional)"}
            </Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={notePlaceholder}
              placeholderTextColor={palette.muted}
              multiline
              numberOfLines={3}
              editable={!busy}
              style={[
                styles.input,
                {
                  color: palette.text,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                },
              ]}
            />
          </ScrollView>

          <View style={styles.actions}>
            <Pressable
              disabled={busy}
              onPress={onCancel}
              accessibilityRole="button"
              style={[
                styles.button,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text style={[styles.buttonText, { color: palette.text }]}>Cancel</Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => onConfirm(note.trim())}
              accessibilityRole="button"
              style={[
                styles.button,
                {
                  backgroundColor: confirmBg,
                  borderColor: confirmBg,
                  opacity: busy ? 0.65 : 1,
                },
              ]}
            >
              <Text style={[styles.buttonText, { color: confirmFg }]}>
                {busy ? "Saving…" : confirmLabel}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "flex-end",
  },
  centeredBackdrop: {
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xl,
  },
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderTopWidth: 1,
    padding: SPACING.xl,
    paddingBottom: SPACING.xxl,
  },
  floatingSheet: {
    borderBottomLeftRadius: RADIUS.xl,
    borderBottomRightRadius: RADIUS.xl,
    borderWidth: 1,
  },
  centeredSheet: {
    width: "100%",
    maxWidth: 480,
    maxHeight: "92%",
    borderRadius: RADIUS.xl,
    borderTopWidth: 1,
    borderWidth: 1,
    paddingBottom: SPACING.xl,
  },
  centeredBody: {
    flexShrink: 1,
  },
  dialogBodyContent: {
    flexGrow: 0,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: SPACING.lg,
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
  },
  message: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: SPACING.xs,
    marginBottom: SPACING.lg,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 6,
  },
  input: {
    minHeight: 74,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.md,
    fontSize: 14,
    textAlignVertical: "top",
    marginBottom: SPACING.lg,
  },
  actions: {
    flexDirection: "row",
    gap: SPACING.md,
  },
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: {
    fontSize: 15,
    fontWeight: "700",
  },
});
