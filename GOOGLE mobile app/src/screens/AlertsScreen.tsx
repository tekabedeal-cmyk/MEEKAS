import React, { useMemo } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type {
  BankTransaction,
  CancellationRequest,
  InventoryReport,
  NotificationItem,
  ScreenKey,
} from "../types/erp";
import { formatShortDate, formatTime } from "../utils/business";
import { buildLiveAlerts } from "../utils/alerts";
import { RADIUS, SPACING, type Palette } from "../theme";
import { EmptyState } from "../components/ui";

export function AlertsScreen({
  palette,
  notifications,
  cancellations,
  transactions,
  activeSessionId,
  inventory,
  refreshing,
  onRefresh,
  onNavigate,
}: {
  palette: Palette;
  notifications: NotificationItem[];
  cancellations: CancellationRequest[];
  transactions: BankTransaction[];
  activeSessionId?: string;
  inventory: InventoryReport | null;
  refreshing: boolean;
  onRefresh: () => void;
  onNavigate: (screen: ScreenKey) => void;
}) {
  const liveAlerts = useMemo(
    () => buildLiveAlerts({ cancellations, transactions, activeSessionId, inventory }),
    [cancellations, transactions, activeSessionId, inventory]
  );
  const history = useMemo(
    () => [...notifications]
      .sort((a, b) => Date.parse(String(b.created_at || "")) - Date.parse(String(a.created_at || "")))
      .slice(0, 50),
    [notifications]
  );

  return (
    <FlatList
      data={history}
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
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={[styles.sectionTitle, { color: palette.text }]}>Live action needed</Text>
          {liveAlerts.length ? liveAlerts.map((alert) => {
            const accent = alert.tone === "danger" ? palette.danger : palette.warn;
            return (
              <Pressable
                key={alert.id}
                accessibilityRole="button"
                accessibilityLabel={`${alert.title}. ${alert.message}. Open ${alert.screen}.`}
                onPress={() => onNavigate(alert.screen)}
                style={({ pressed }) => [
                  styles.card,
                  { backgroundColor: palette.surface, borderColor: palette.border, opacity: pressed ? 0.78 : 1 },
                ]}
              >
                <View style={styles.topRow}>
                  <Ionicons name={alert.icon} size={20} color={accent} />
                  <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
                    {alert.title}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={palette.muted} />
                </View>
                <Text style={[styles.message, { color: palette.muted }]}>{alert.message}</Text>
                {alert.created_at ? (
                  <Text style={[styles.time, { color: palette.muted }]}>
                    {formatShortDate(alert.created_at)} · {formatTime(alert.created_at)}
                  </Text>
                ) : null}
              </Pressable>
            );
          }) : (
            <View style={[styles.emptyLive, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Ionicons name="checkmark-circle-outline" size={20} color={palette.ok} />
              <Text style={[styles.message, { color: palette.muted }]}>
                No current action needed. Resolved issues remain in the history below.
              </Text>
            </View>
          )}
          <View style={styles.historyHeading}>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Notification history</Text>
            <Text style={[styles.historyMeta, { color: palette.muted }]}>Latest records first · up to 50</Text>
          </View>
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          palette={palette}
          icon="notifications-off-outline"
          title="No notification records"
          message="Past system notifications will be kept here. Current work appears above."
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
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.topRow}>
              <Ionicons name={iconName} size={20} color={iconColor} />
              <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
                {item.title || "Notification"}
              </Text>
              <Text style={[styles.recordLabel, { color: palette.muted }]}>Record</Text>
            </View>
            {item.message ? <Text style={[styles.message, { color: palette.muted }]}>{item.message}</Text> : null}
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
  header: {
    gap: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  historyHeading: {
    marginTop: SPACING.md,
    gap: 3,
  },
  historyMeta: {
    fontSize: 11,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 6,
  },
  emptyLive: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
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
  recordLabel: {
    fontSize: 10,
    fontWeight: "700",
  },
});
