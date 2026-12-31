import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { InventoryReport } from "../types/erp";
import type { Palette } from "../theme";
import { formatCurrency } from "../utils/business";
import { AppCard, MetricTile, SectionHeader } from "../components/ui";

export function InventoryScreen({ palette, report }: { palette: Palette; report: InventoryReport | null }) {
  const summary = report?.summary || {};
  return <ScrollView contentContainerStyle={styles.content}>
    <SectionHeader palette={palette} title="Inventory overview" />
    <View style={styles.row}>
      <MetricTile palette={palette} label="Low stock" value={summary.low_stock_count || 0} tone={summary.low_stock_count ? "warn" : "ok"} />
      <MetricTile palette={palette} label="Critical" value={summary.critical_count || 0} tone={summary.critical_count ? "danger" : "ok"} />
    </View>
    <View style={styles.row}>
      <MetricTile palette={palette} label="Active SKUs" value={summary.sku_count || 0} />
      <MetricTile palette={palette} label="Stock value" value={formatCurrency(summary.stock_value || 0)} />
    </View>
    <AppCard palette={palette}>
      <Text style={[styles.heading, { color: palette.text }]}>Items needing attention</Text>
      {(report?.low_stock || []).slice(0, 20).map((item, index) => <View key={String(item.id || index)} style={[styles.item, { borderBottomColor: palette.border }]}>
        <Text style={[styles.name, { color: palette.text }]}>{item.name || item.item_name || "Inventory item"}</Text>
        <Text style={[styles.qty, { color: item.status === "critical" ? palette.danger : palette.warn }]}>{item.current_stock ?? item.quantity ?? "—"} {item.unit || ""} · {item.status || "low"}</Text>
      </View>)}
      {!report?.low_stock?.length ? <Text style={[styles.name, { color: palette.muted }]}>No low-stock items.</Text> : null}
    </AppCard>
    <AppCard palette={palette}>
      <Text style={[styles.heading, { color: palette.text }]}>Kitchen requisitions</Text>
      {(report?.requisitions || []).slice(0, 30).map((request) => <View key={request.id} style={[styles.item, { borderBottomColor: palette.border }]}>
        <Text style={[styles.name, { color: palette.text }]}>{request.department} · {request.id}</Text>
        <Text style={[styles.qty, { color: request.status === "pending" ? palette.warn : palette.muted }]}>{request.status} · {request.requested_by}</Text>
        {request.lines.map((line) => <Text key={line.item_id} style={[styles.qty, { color: palette.muted }]}>{line.item_name || line.item_id} · {line.quantity} {line.unit || ""}</Text>)}
      </View>)}
      {!report?.requisitions?.length ? <Text style={[styles.name, { color: palette.muted }]}>No kitchen requests yet.</Text> : null}
    </AppCard>
  </ScrollView>;
}

const styles = StyleSheet.create({ content: { padding: 16, gap: 12 }, row: { flexDirection: "row", gap: 10 }, heading: { fontSize: 15, fontWeight: "700", marginBottom: 8 }, item: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth }, name: { fontSize: 13, fontWeight: "600" }, qty: { fontSize: 12, marginTop: 3 } });
