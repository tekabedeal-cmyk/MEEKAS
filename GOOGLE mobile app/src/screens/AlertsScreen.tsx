import React from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { NotificationItem } from "../types/erp";
import { formatShortDate, formatTime } from "../utils/business";
import { RADIUS, SPACING, type Palette } from "../theme";
import { EmptyState, StatusTag } from "../components/ui";

export function AlertsScreen({
  palette,
  notifications,
  refreshing,
  onRefresh,
}: {
  palette: Palette;
  notifications: NotificationItem[];
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <FlatList
      data={notifications}
      keyExtractor={(item) => String(item.id)}
      contentContainerStyle={styles.list}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={palette.accent}
          colors={[palette.accent]}
        />
      }
      ListEmptyComponent={
        <EmptyState
          palette={palette}
          icon="notifications-off-outline"
          title="You are all caught up"
          message="Shift alerts, cancellation requests, and bank reminders will appear here."
        />
      }
      renderItem={({ item }) => {
        const level = String(item.severity || item.level || "info").toLowerCase();
        const tone =
          level === "critical" || level === "error" || level === "danger"
            ? "danger"
            : level === "warn" || level === "warning"
              ? "warn"
              : "accent";
        const iconName: keyof typeof Ionicons.glyphMap =
          tone === "danger"
            ? "alert-circle-outline"
            : tone === "warn"
              ? "warning-outline"
              : "notifications-outline";
        const iconColor =
          tone === "danger" ? palette.danger : tone === "warn" ? palette.warn : palette.accent;

        return (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.topRow}>
              <Ionicons name={iconName} size={20} color={iconColor} />
              <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
                {item.title || "Notification"}
              </Text>
              {!item.is_read ? <StatusTag palette={palette} label="New" tone={tone} /> : null}
            </View>
            {item.message ? (
              <Text style={[styles.message, { color: palette.muted }]}>{item.message}</Text>
            ) : null}
            <Text style={[styles.time, { color: palette.muted }]}>
              {formatShortDate(item.created_at)} · {formatTime(item.created_at)}
            </Text>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    padding: SPACING.lg,
    gap: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 6,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  title: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
  },
  message: {
    fontSize: 13,
    lineHeight: 19,
  },
  time: {
    fontSize: 11,
  },
});
