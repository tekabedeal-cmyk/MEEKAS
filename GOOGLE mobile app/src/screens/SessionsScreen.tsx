import React, { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { PosSession, SessionReport } from "../types/erp";
import { formatCurrency, formatShortDate, formatTime } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { EmptyState, StatusTag } from "../components/ui";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";

function toLocalDayKey(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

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
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const orderedSessions = [...sessions].sort((a, b) =>
    new Date(b.opened_at || 0).getTime() - new Date(a.opened_at || 0).getTime()
  );
  const latestSessionDay = orderedSessions
    .map((session) => toLocalDayKey(session.opened_at))
    .find((day): day is string => Boolean(day)) || null;

  const openSession = async (session: PosSession) => {
    setSelectedSession(session);
    setReport(null);
    setReportError(null);
    setLoadingReport(true);
    try {
      const data = await onLoadReport(session.id);
      setReport(data);
    } catch (error) {
      setReportError(error instanceof Error ? error.message : "Could not load this session report.");
    } finally {
      setLoadingReport(false);
    }
  };

  const downloadReport = async () => {
    if (!report || !selectedSession) return;
    setDownloadingPdf(true);
    try {
      const rowsData: Array<[string, number | undefined]> = [
        ["Revenue", report.summary?.revenue],
        ["Tickets", report.summary?.total_tickets],
        ["Average ticket", report.summary?.average_ticket],
        ["Orders with balance due", report.orders?.filter((order) => Number(order.balance_due || 0) > 0).length],
        ["Outstanding balance", report.orders?.reduce((sum, order) => sum + Math.max(0, Number(order.balance_due || 0)), 0)],
        ["Voided tickets", report.summary?.voided_tickets],
        ["Voided total", report.summary?.voided_total],
        ["Opening float", cc?.opening_cash], ["Cash sales", cc?.cash_sales],
        ["Cash movements", cc?.cash_movements], ["Expected cash", cc?.expected_cash],
        ["Counted cash", cc?.counted_cash], ["Discrepancy", cc?.discrepancy],
      ];
      const rows = rowsData.map(([label, value]) => `<tr><td>${label}</td><td>${typeof value === "number" ? formatCurrency(value) : value ?? "—"}</td></tr>`).join("");
      const table = (items: Array<[string, string]>) => `<table>${items.map(([name, value]) => `<tr><td>${name}</td><td>${value}</td></tr>`).join("")}</table>`;
      const html = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:Arial,sans-serif;padding:28px;color:#211c16}h1{color:#8e650b}h2{margin-top:24px}table{width:100%;border-collapse:collapse}td{padding:8px;border-bottom:1px solid #ddd}td:last-child{text-align:right;font-weight:bold}</style></head><body><h1>${formatShortDate(selectedSession.opened_at)}</h1><p>MEEKAS POS Session Report · ${selectedSession.display_name || selectedSession.register_name || "Main register"} · ${selectedSession.opened_by || "Staff"}</p><p>${formatTime(selectedSession.opened_at)} — ${selectedSession.closed_at ? `${formatTime(selectedSession.closed_at)} · Closed` : "Still open"}</p><h2>Summary and cash control</h2>${table(rowsData.map(([label, value]): [string, string] => [label, typeof value === "number" ? formatCurrency(value) : String(value ?? "—")]))}<h2>Payments</h2>${table(Object.entries(report.payment_method_totals || report.payment_totals || {}).map(([name, amount]): [string, string] => [name, formatCurrency(amount)]))}<h2>Top items</h2>${table((report.top_items || []).map((item): [string, string] => [item.name, `${item.qty} sold · ${formatCurrency(item.revenue)}`]))}<h2>Categories</h2>${table((report.category_totals || []).map((item): [string, string] => [item.category, formatCurrency(item.revenue)]))}<h2>Waiter totals</h2>${table((report.waiter_totals || []).map((item): [string, string] => [item.name, `${item.orders} orders · ${formatCurrency(item.revenue)}`]))}<h2>Created by</h2>${table((report.creator_totals || []).map((item): [string, string] => [item.employee_id || item.user_id || "Unattributed", `${item.orders} orders · ${formatCurrency(item.revenue)}`]))}<h2>Payment processors</h2>${table((report.payment_processor_totals || []).map((item): [string, string] => [item.name || "Unattributed", `${item.payments || 0} payments · ${formatCurrency(item.amount || 0)}`]))}<h2>Order tickets</h2>${table((report.orders || []).map((order): [string, string] => [order.order_ref || `#${order.id}`, `${order.status} · ${formatCurrency(order.total || 0)} · Paid ${formatCurrency(order.paid_total || 0)} · Due ${formatCurrency(order.balance_due || 0)}`]))}<h2>Cash movements</h2>${table((report.cash_movements || []).map((item): [string, string] => [item.reason || item.type || "Movement", `${formatCurrency(item.amount)} ${item.note || ""}`]))}</body></html>`;
      const file = await Print.printToFileAsync({ html });
      if (!(await Sharing.isAvailableAsync())) {
        setReportError("PDF was created, but sharing is unavailable on this device.");
        return;
      }
      const safeUri = `${FileSystem.cacheDirectory}MEEKAS-session-${selectedSession.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
      await FileSystem.copyAsync({ from: file.uri, to: safeUri });
      await Sharing.shareAsync(safeUri, { mimeType: "application/pdf", dialogTitle: "Session PDF report" });
    } catch (error) {
      setReportError(error instanceof Error ? `Could not create or share PDF: ${error.message}` : "Could not create or share this PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const cc = report?.cash_control || {
    opening_cash: 0, cash_sales: 0, cash_movements: 0, expected_cash: 0, counted_cash: 0, discrepancy: 0,
  };

  return (
    <View style={styles.container}>
      <FlatList
        data={orderedSessions}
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
            message="Open and closed POS sessions will appear here with full session reports."
          />
        }
        renderItem={({ item }) => {
          const sessionStatus = String(item.status || "").trim().toLowerCase();
          const isOpen = sessionStatus === "active" || sessionStatus === "open";
          const isLatestDay = toLocalDayKey(item.opened_at) === latestSessionDay;
          return (
            <Pressable
              onPress={() => openSession(item)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: isLatestDay ? palette.forest : palette.surface,
                  borderColor: isLatestDay ? palette.forest : palette.border,
                  opacity: pressed ? 0.84 : 1,
                },
              ]}
            >
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: isLatestDay ? "#FFFFFF" : palette.text }]}>
                    {item.display_name || item.register_name || "Main register"}
                  </Text>
                  <Text style={[styles.meta, { color: isLatestDay ? "#D8EBDD" : palette.muted }]}>
                  {item.opened_by || "Staff"} · {formatShortDate(item.opened_at)} {formatTime(item.opened_at)}
                  {item.closed_at ? ` · Closed ${formatTime(item.closed_at)}` : ""}
                  </Text>
                </View>
                <StatusTag
                  palette={palette}
                  label={isOpen ? "Active" : "Closed"}
                  tone={isOpen ? "ok" : "neutral"}
                />
              </View>
              <View style={styles.bottomRow}>
                <Text style={[styles.meta, { color: isLatestDay ? "#D8EBDD" : palette.muted }, TABULAR_NUMS]}>
                  {isOpen ? "Active POS session" : "Session closed"}
                </Text>
                <Text style={[styles.link, { color: isLatestDay ? "#FFFFFF" : palette.accent }]}>View full report ›</Text>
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
                  {formatShortDate(selectedSession?.opened_at)}
                </Text>
                <Text style={[styles.meta, { color: palette.muted }]}>
                  {selectedSession?.display_name || selectedSession?.register_name || "Main register"} · {selectedSession?.opened_by || "Staff"}
                </Text>
                <Text style={[styles.meta, { color: palette.muted }]}>
                  {formatTime(selectedSession?.opened_at)} — {selectedSession?.closed_at ? `${formatTime(selectedSession.closed_at)} · Closed` : "Still open"}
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
            ) : report ? (
              <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={styles.reportContent}>
                <Pressable disabled={downloadingPdf} onPress={() => void downloadReport()} style={[styles.downloadButton, { backgroundColor: palette.accent }]}>
                  {downloadingPdf ? <ActivityIndicator color={palette.accentText} /> : <Ionicons name="download-outline" size={18} color={palette.accentText} />}
                  <Text style={[styles.downloadLabel, { color: palette.accentText }]}>{downloadingPdf ? "Preparing PDF…" : "Download session PDF"}</Text>
                </Pressable>
                <Text style={[styles.sectionTitle, { color: palette.text }]}>Sales overview</Text>
                {[{ label: "Revenue", value: report.summary?.revenue, money: true }, { label: "Tickets", value: report.summary?.total_tickets }, { label: "Average ticket", value: report.summary?.average_ticket, money: true }, { label: "Orders with balance due", value: report.orders?.filter((order) => Number(order.balance_due || 0) > 0).length }, { label: "Outstanding balance", value: report.orders?.reduce((sum, order) => sum + Math.max(0, Number(order.balance_due || 0)), 0), money: true }, { label: "Voided tickets", value: report.summary?.voided_tickets }, { label: "Voided total", value: report.summary?.voided_total, money: true }].map((row) => (
                  <View key={row.label} style={styles.ccRow}><Text style={[styles.ccLabel, { color: palette.muted }]}>{row.label}</Text><Text style={[styles.ccValue, { color: palette.text }, TABULAR_NUMS]}>{row.money ? formatCurrency(row.value) : Number(row.value || 0)}</Text></View>
                ))}
                <Text style={[styles.sectionTitle, { color: palette.text }]}>Cash control</Text>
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
                <Text style={[styles.sectionTitle, { color: palette.text }]}>Payment methods</Text>
                {Object.entries(report.payment_method_totals || report.payment_totals || {}).map(([name, amount]) => <View key={name} style={styles.ccRow}><Text style={[styles.ccLabel, { color: palette.muted }]}>{name}</Text><Text style={[styles.ccValue, { color: palette.text }, TABULAR_NUMS]}>{formatCurrency(amount)}</Text></View>)}
                <Text style={[styles.sectionTitle, { color: palette.text }]}>Orders · {report.orders?.length || 0}</Text>
                {(report.orders || []).map((order) => <View key={String(order.id)} style={styles.orderReportRow}><Text style={[styles.ccLabel, { color: palette.text }]}>{order.order_ref || `#${order.id}`}</Text><Text style={[styles.meta, { color: palette.muted }]}>{order.status} · {formatCurrency(order.total || 0)}</Text></View>)}
                {["top_items", "category_totals", "waiter_totals", "creator_totals", "payment_processor_totals", "cash_movements"].map((section) => {
                  const items = (report as unknown as Record<string, unknown>)[section];
                  if (!Array.isArray(items) || !items.length) return null;
                  const title = section.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
                  return <View key={section}><Text style={[styles.sectionTitle, { color: palette.text }]}>{title}</Text>{items.map((entry: Record<string, unknown>, index: number) => <View key={`${section}-${index}`} style={styles.orderReportRow}><Text style={[styles.ccLabel, { color: palette.text }]}>{String(entry.name || entry.category || entry.reason || entry.type || entry.employee_id || `Item ${index + 1}`)}</Text><Text style={[styles.meta, { color: palette.muted }]}>{entry.qty ? `${entry.qty} · ` : ""}{entry.orders ? `${entry.orders} orders · ` : ""}{entry.payments ? `${entry.payments} payments · ` : ""}{formatCurrency(Number(entry.revenue || entry.amount || 0))}</Text></View>)}</View>;
                })}
              </ScrollView>
            ) : (
              <Text style={[styles.meta, { color: palette.danger, paddingVertical: SPACING.lg }]}>{reportError || "Unable to load this session report."}</Text>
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
  reportContent: { paddingBottom: SPACING.xxl },
  sectionTitle: { fontSize: 14, fontWeight: "700", marginTop: SPACING.md, marginBottom: SPACING.xs },
  downloadButton: { minHeight: 44, borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  downloadLabel: { fontSize: 14, fontWeight: "700" },
  orderReportRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#ddd", paddingVertical: 8 },
});
