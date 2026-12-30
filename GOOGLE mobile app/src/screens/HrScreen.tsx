import React, { useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import type { AttendanceRecord, EmployeeRecord, ReportPeriod } from "../types/erp";
import { formatTime } from "../utils/business";
import { SPACING, type Palette } from "../theme";
import {
  AppCard,
  EmptyState,
  FilterBar,
  ListRow,
  SkeletonBlock,
  StatusTag,
} from "../components/ui";

const PERIODS: ReportPeriod[] = ["daily", "weekly", "monthly"];

export function HrScreen({
  palette,
  onLoadHr,
}: {
  palette: Palette;
  onLoadHr: (period: ReportPeriod) => Promise<{
    employees: EmployeeRecord[];
    attendance: AttendanceRecord[];
  }>;
}) {
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async (next: ReportPeriod) => {
    setLoading(true);
    try {
      const data = await onLoadHr(next);
      setEmployees(data.employees);
      setAttendance(data.attendance);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(period);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);

  const attByEmployee = new Map<string, AttendanceRecord>();
  for (const row of attendance) {
    if (row.employee_id) attByEmployee.set(String(row.employee_id), row);
  }

  const activeEmployees = employees.filter((e) => e.is_active !== false);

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
        {loading && activeEmployees.length === 0 ? (
          <>
            <SkeletonBlock palette={palette} height={64} />
            <SkeletonBlock palette={palette} height={64} />
            <SkeletonBlock palette={palette} height={64} />
          </>
        ) : activeEmployees.length === 0 ? (
          <EmptyState
            palette={palette}
            icon="id-card-outline"
            title="No staff records found"
            message="Active employees and clock-in statuses will appear here."
          />
        ) : (
          <AppCard palette={palette} style={{ paddingVertical: 4 }}>
            {activeEmployees.map((emp, idx) => {
              const id = String(emp.employee_id || emp.id);
              const name =
                emp.full_name ||
                [emp.first_name, emp.last_name].filter(Boolean).join(" ") ||
                "Staff member";
              const record = attByEmployee.get(id);
              const rawStatus = String(record?.status || "").toLowerCase();
              const isLate = rawStatus === "late" || Number(record?.late_minutes || 0) > 0;
              const isPresent = rawStatus === "present" || Number(record?.days_present || 0) > 0 || Boolean(record?.clock_in_at);

              const statusLabel = isLate
                ? "Late"
                : isPresent
                  ? "Present"
                  : "Off duty";
              const tone = isLate ? "warn" : isPresent ? "ok" : "neutral";
              const metaParts = [emp.position || emp.department_name || emp.department || "Team"];
              if (record?.clock_in_at) metaParts.push(`In ${formatTime(record.clock_in_at)}`);
              else if (record?.days_present) metaParts.push(`${record.days_present}d present`);

              return (
                <ListRow
                  key={id}
                  palette={palette}
                  title={name}
                  meta={metaParts.join(" · ")}
                  right={<StatusTag palette={palette} label={statusLabel} tone={tone} />}
                  isLast={idx === activeEmployees.length - 1}
                />
              );
            })}
          </AppCard>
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
    paddingBottom: SPACING.xxl,
  },
});
