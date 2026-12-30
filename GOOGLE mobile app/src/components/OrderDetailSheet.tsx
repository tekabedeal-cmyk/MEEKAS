import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ErpOrder } from "../types/erp";
import { calculateOrderTotal, formatCurrency, formatTime } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import { StatusTag } from "./ui";

function statusTone(status: string): "ok" | "warn" | "danger" | "accent" | "neutral" {
  const s = status.toLowerCase();
  if (s === "completed" || s === "paid" || s === "served") return "ok";
  if (s === "ready") return "accent";
  if (s === "preparing" || s === "queued") return "warn";
  if (s === "cancelled" || s === "voided") return "danger";
  return "neutral";
}

export function OrderDetailSheet({
  palette,
  order,
  onClose,
}: {
  palette: Palette;
  order: ErpOrder | null;
  onClose: () => void;
}) {
  if (!order) return null;

  const total = calculateOrderTotal(order);
  const paid = Number(order.paid_total || 0);
  const balance =
    typeof order.balance_due === "number" ? order.balance_due : Math.max(0, total - paid);
  const ticket = order.order_ref || `#${order.id}`;
  const tableLabel = order.table_name || order.table_number || "Walk-in";

  return (
    <Modal visible={Boolean(order)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: palette.border }]} />

          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: palette.text }]}>{ticket}</Text>
              <Text style={[styles.meta, { color: palette.muted }]}>
                {tableLabel} · {order.waiter_name || "Unassigned"} · {formatTime(order.created_at)}
              </Text>
            </View>
            <StatusTag
              palette={palette}
              label={order.status.charAt(0).toUpperCase() + order.status.slice(1)}
              tone={statusTone(order.status)}
            />
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close order details"
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={22} color={palette.muted} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            {(order.items || []).map((item, idx) => {
              const lineTotal =
                Number(item.price || 0) *
                Number(item.qty || 0) *
                (1 - Number(item.discount || 0) / 100);
              return (
                <View
                  key={item.line_id || `${item.name}-${idx}`}
                  style={[
                    styles.itemRow,
                    { borderBottomColor: palette.border },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.itemName,
                        {
                          color: item.is_cancelled ? palette.muted : palette.text,
                          textDecorationLine: item.is_cancelled ? "line-through" : "none",
                        },
                      ]}
                    >
                      {item.qty}× {item.name}
                    </Text>
                    {item.discount ? (
                      <Text style={[styles.itemMeta, { color: palette.warn }]}>
                        {item.discount}% line discount
                      </Text>
                    ) : null}
                    {item.is_cancelled ? (
                      <Text style={[styles.itemMeta, { color: palette.danger }]}>Cancelled</Text>
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.itemPrice,
                      { color: item.is_cancelled ? palette.muted : palette.text },
                      TABULAR_NUMS,
                    ]}
                  >
                    {formatCurrency(lineTotal)}
                  </Text>
                </View>
              );
            })}

            {order.notes ? (
              <View style={[styles.notesBox, { backgroundColor: palette.surfaceAlt }]}>
                <Text style={[styles.notesLabel, { color: palette.muted }]}>Kitchen note</Text>
                <Text style={[styles.notesText, { color: palette.text }]}>{order.notes}</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={[styles.totals, { borderTopColor: palette.border }]}>
            {order.order_discount ? (
              <View style={styles.totalRow}>
                <Text style={[styles.totalLabel, { color: palette.muted }]}>Order discount</Text>
                <Text style={[styles.totalValue, { color: palette.warn }, TABULAR_NUMS]}>
                  -{order.order_discount}%
                </Text>
              </View>
            ) : null}
            <View style={styles.totalRow}>
              <Text style={[styles.grandLabel, { color: palette.text }]}>Total</Text>
              <Text style={[styles.grandValue, { color: palette.text }, TABULAR_NUMS]}>
                {formatCurrency(total)}
              </Text>
            </View>
            <View style={styles.totalRow}>
              <Text style={[styles.totalLabel, { color: palette.muted }]}>Paid</Text>
              <Text style={[styles.totalValue, { color: palette.ok }, TABULAR_NUMS]}>
                {formatCurrency(paid)}
              </Text>
            </View>
            <View style={styles.totalRow}>
              <Text style={[styles.totalLabel, { color: palette.muted }]}>Balance due</Text>
              <Text
                style={[
                  styles.totalValue,
                  { color: balance > 0 ? palette.danger : palette.ok },
                  TABULAR_NUMS,
                ]}
              >
                {formatCurrency(balance)}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "82%",
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderTopWidth: 1,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxl,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: SPACING.md,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    padding: 4,
  },
  scroll: {
    maxHeight: 300,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: SPACING.md,
  },
  itemName: {
    fontSize: 15,
    fontWeight: "500",
  },
  itemMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  itemPrice: {
    fontSize: 14,
    fontWeight: "600",
  },
  notesBox: {
    marginTop: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  notesLabel: {
    fontSize: 11,
    fontWeight: "700",
    marginBottom: 4,
  },
  notesText: {
    fontSize: 13,
  },
  totals: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    gap: 6,
  },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  totalLabel: {
    fontSize: 13,
  },
  totalValue: {
    fontSize: 14,
    fontWeight: "600",
  },
  grandLabel: {
    fontSize: 16,
    fontWeight: "700",
  },
  grandValue: {
    fontSize: 18,
    fontWeight: "700",
  },
});
