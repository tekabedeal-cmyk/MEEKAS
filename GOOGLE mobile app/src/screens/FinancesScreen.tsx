import React, { useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { PosReport, ReportPeriod } from "../types/erp";
import { canonicalPaymentMethod, formatCurrency } from "../utils/business";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";
import {
  AppCard,
  EmptyState,
  FilterBar,
  MetricTile,
  SectionHeader,
  SkeletonBlock,
} from "../components/ui";

const PERIODS: ReportPeriod[] = ["daily", "weekly", "monthly"];

export function FinancesScreen({
  palette,
  onLoadPeriod,
}: {
  palette: Palette;
  onLoadPeriod: (period: ReportPeriod) => Promise<PosReport>;
}) {
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [report, setReport] = useState<PosReport | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (next: ReportPeriod) => {
    setLoading(true);
    try {
      const data = await onLoadPeriod(next);
      setReport(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(period);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  const summary = report?.summary || {};
  const rawPayments = report?.payment_method_totals || report?.payment_totals || {};
  const normalizedTotals = Object.entries(rawPayments).reduce<Record<string, number>>(
    (acc, [method, amount]) => {
      const key = canonicalPaymentMethod(method);
      acc[key] = (acc[key] || 0) + Number(amount || 0);
      return acc;
    },
    {}
  );
  const methodEntries = Object.entries(normalizedTotals).sort((a, b) => b[1] - a[1]);
  const maxMethodAmount = methodEntries.reduce((max, [, v]) => Math.max(max, v), 0);

  return (
    <View style={styles.container}>
      <View style={styles.filterWrap}>
        <FilterBar
          palette={palette}
          options={PERIODS}
          value={period}
          onChange={setPeriod}
        />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => load(period)}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        }
      >
        {loading && !report ? (
          <>
            <SkeletonBlock palette={palette} height={110} />
            <SkeletonBlock palette={palette} height={180} />
          </>
        ) : (
          <>
            <View style={styles.gridRow}>
              <MetricTile
                palette={palette}
                label="Revenue"
                value={formatCurrency(summary.revenue || 0)}
                tone="accent"
              />
              <MetricTile
                palette={palette}
                label="Tickets"
                value={summary.total_tickets || 0}
                meta={`${summary.completed_tickets || 0} completed`}
              />
            </View>

            <View style={styles.gridRow}>
              <MetricTile
                palette={palette}
                label="Average ticket"
                value={formatCurrency(summary.average_ticket || 0)}
              />
              <MetricTile
                palette={palette}
                label="Unpaid balance"
                value={formatCurrency(report?.unpaid_total || 0)}
                tone={Number(report?.unpaid_total || 0) > 0 ? "danger" : "ok"}
              />
            </View>

            <SectionHeader palette={palette} title="Payment methods" />
            {methodEntries.length === 0 ? (
              <EmptyState
                palette={palette}
                icon="pie-chart-outline"
                title="No payments recorded"
                message={`No payment totals found for the ${period} report.`}
              />
            ) : (
              <AppCard palette={palette} style={{ gap: SPACING.md }}>
                {methodEntries.map(([method, amount]) => {
                  const pct = maxMethodAmount > 0 ? Math.max(4, Math.round((amount / maxMethodAmount) * 100)) : 0;
                  return (
                    <View key={method} style={{ gap: 6 }}>
                      <View style={styles.methodRow}>
                        <Text style={[styles.methodName, { color: palette.text }]}>{method}</Text>
                        <Text style={[styles.methodAmount, { color: palette.text }, TABULAR_NUMS]}>
                          {formatCurrency(amount)}
                        </Text>
                      </View>
                      <View style={[styles.track, { backgroundColor: palette.surfaceAlt }]}>
                        <View
                          style={[
                            styles.fill,
                            { width: `${pct}%`, backgroundColor: palette.accent },
                          ]}
                        />
                      </View>
                    </View>
                  );
                })}
              </AppCard>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  filterWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
  },
  content: {
    padding: SPACING.lg,
    paddingTop: SPACING.sm,
    gap: SPACING.md,
    paddingBottom: SPACING.xxl,
  },
  gridRow: {
    flexDirection: "row",
    gap: SPACING.md,
  },
  methodRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  methodName: {
    fontSize: 14,
    fontWeight: "600",
  },
  methodAmount: {
    fontSize: 14,
    fontWeight: "700",
  },
  track: {
    height: 8,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  fill: {
    height: 8,
    borderRadius: RADIUS.pill,
  },
});
