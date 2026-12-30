import React, { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { PosSession, SessionReport } from "../types/erp";
import { formatCurrency, formatShortDate, formatTime } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { EmptyState, StatusTag } from "../components/ui";

export function SessionsScreen({
  palette,
  sessions,
  refreshing,
  onRefresh,
  onLoadReport,
}: {
  palette: Palette;
  sessions: PosSession[];
  refreshing: boolean;
  onRefresh: () => void;
  onLoadReport: (sessionId: string) => Promise<SessionReport>;
}) {
  const [selectedSession, setSelectedSession] = useState<PosSession | null>(null);
  const [report, setReport] = useState<SessionReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  const openSession = async (session: PosSession) => {
    setSelectedSession(session);
    setReport(null);
    setLoadingReport(true);
    try {
      const data = await onLoadReport(session.id);
      setReport(data);
    } finally {
      setLoadingReport(false);
    }
  };

  const cc = report?.cash_control;

  return (
    <View style={styles.container}>
      <FlatList
        data={sessions}
        keyExtractor={(item) => item.id}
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
            icon="cash-outline"
            title="No POS sessions yet"
            message="Open and closed register shifts will appear here with cash control totals."
          />
        }
        renderItem={({ item }) => {
          const isOpen = String(item.status || "").toLowerCase() === "open";
          return (
            <Pressable
              onPress={() => openSession(item)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  opacity: pressed ? 0.84 : 1,
                },
              ]}
            >
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: palette.text }]}>
                    {item.register_name || "Main register"}
                  </Text>
                  <Text style={[styles.meta, { color: palette.muted }]}>
                    {item.opened_by || "Staff"} · {formatShortDate(item.opened_at)}{" "}
                    {formatTime(item.opened_at)}
                  </Text>
                </View>
                <StatusTag
                  palette={palette}
                  label={isOpen ? "Open" : "Closed"}
                  tone={isOpen ? "ok" : "neutral"}
                />
              </View>
              <View style={styles.bottomRow}>
                <Text style={[styles.meta, { color: palette.muted }, TABULAR_NUMS]}>
                  Opening {formatCurrency(item.opening_balance || 0)}
                </Text>
                <Text style={[styles.link, { color: palette.accent }]}>Cash control ›</Text>
              </View>
            </Pressable>
          );
        }}
      />

      <Modal
        visible={Boolean(selectedSession)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedSession(null)}
      >
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectedSession(null)} />
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={[styles.handle, { backgroundColor: palette.border }]} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetTitle, { color: palette.text }]}>
                  {selectedSession?.register_name || "Cash control"}
                </Text>
                <Text style={[styles.meta, { color: palette.muted }]}>
                  {selectedSession?.opened_by || "Staff"} · {formatShortDate(selectedSession?.opened_at)}
                </Text>
              </View>
              <Pressable onPress={() => setSelectedSession(null)} hitSlop={10}>
                <Ionicons name="close" size={22} color={palette.muted} />
              </Pressable>
            </View>

            {loadingReport ? (
              <View style={styles.loader}>
                <ActivityIndicator color={palette.accent} />
                <Text style={[styles.meta, { color: palette.muted }]}>Loading cash summary…</Text>
              </View>
            ) : cc ? (
              <View style={styles.ccList}>
                {[
                  { label: "Opening float", value: cc.opening_cash, color: palette.text },
                  { label: "Cash sales", value: cc.cash_sales, color: palette.ok },
                  { label: "Cash movements", value: cc.cash_movements, color: palette.text },
                  { label: "Expected cash", value: cc.expected_cash, color: palette.text, bold: true },
                  { label: "Counted cash", value: cc.counted_cash, color: palette.text },
                  {
                    label: "Discrepancy",
                    value: cc.discrepancy,
                    color: cc.discrepancy === 0 ? palette.ok : palette.danger,
                    bold: true,
                  },
                ].map((row, idx, arr) => (
                  <View
                    key={row.label}
                    style={[
                      styles.ccRow,
                      idx < arr.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.ccLabel,
                        { color: row.bold ? palette.text : palette.muted, fontWeight: row.bold ? "700" : "500" },
                      ]}
                    >
                      {row.label}
                    </Text>
                    <Text style={[styles.ccValue, { color: row.color }, TABULAR_NUMS]}>
                      {formatCurrency(row.value)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={[styles.meta, { color: palette.muted, paddingVertical: SPACING.lg }]}>
                Unable to load cash control details for this session.
              </Text>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: {
    padding: SPACING.lg,
    gap: SPACING.sm,
    paddingBottom: SPACING.xxl,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  bottomRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  link: {
    fontSize: 13,
    fontWeight: "700",
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderTopWidth: 1,
    padding: SPACING.xl,
    paddingBottom: SPACING.xxl,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: SPACING.md,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: SPACING.md,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: "700",
  },
  loader: {
    paddingVertical: SPACING.xxl,
    alignItems: "center",
    gap: SPACING.sm,
  },
  ccList: {
    marginTop: SPACING.xs,
  },
  ccRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 13,
  },
  ccLabel: {
    fontSize: 14,
  },
  ccValue: {
    fontSize: 15,
    fontWeight: "700",
  },
});
