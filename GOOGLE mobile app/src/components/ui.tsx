import React from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { RADIUS, SPACING, TABULAR_NUMS, type Palette } from "../theme";

export function AppCard({
  palette,
  children,
  style,
}: {
  palette: Palette;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function MetricTile({
  palette,
  label,
  value,
  meta,
  tone = "default",
  onPress,
}: {
  palette: Palette;
  label: string;
  value: string | number;
  meta?: string;
  tone?: "default" | "accent" | "ok" | "warn" | "danger";
  onPress?: () => void;
}) {
  const valueColor =
    tone === "accent"
      ? palette.accent
      : tone === "ok"
        ? palette.ok
        : tone === "warn"
          ? palette.warn
          : tone === "danger"
            ? palette.danger
            : palette.text;

  const content = (
    <View
      style={[
        styles.metricTile,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
        },
      ]}
    >
      <Text style={[styles.metricLabel, { color: palette.muted }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.metricValue, { color: valueColor }, TABULAR_NUMS]} numberOfLines={1}>
        {String(value)}
      </Text>
      {meta ? (
        <Text style={[styles.metricMeta, { color: palette.muted }]} numberOfLines={1}>
          {meta}
        </Text>
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        style={({ pressed }) => [{ flex: 1, opacity: pressed ? 0.85 : 1 }]}
      >
        {content}
      </Pressable>
    );
  }
  return <View style={{ flex: 1 }}>{content}</View>;
}

export function FilterBar<T extends string>({
  palette,
  options,
  value,
  onChange,
  formatLabel,
}: {
  palette: Palette;
  options: readonly T[];
  value: T;
  onChange: (next: T) => void;
  formatLabel?: (option: T) => string;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.filterRow}
    >
      {options.map((option) => {
        const active = option === value;
        const label = formatLabel
          ? formatLabel(option)
          : option === "all"
            ? "All"
            : option.charAt(0).toUpperCase() + option.slice(1);
        return (
          <Pressable
            key={option}
            onPress={() => onChange(option)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={[
              styles.filterChip,
              {
                backgroundColor: active ? palette.accent : palette.surface,
                borderColor: active ? palette.accent : palette.border,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.filterText,
                { color: active ? palette.accentText : palette.text },
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function SectionHeader({
  palette,
  title,
  actionLabel,
  onAction,
}: {
  palette: Palette;
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, { color: palette.text }]}>{title}</Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={8} accessibilityRole="button">
          <Text style={[styles.sectionAction, { color: palette.accent }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function ListRow({
  palette,
  title,
  meta,
  rightTitle,
  rightMeta,
  left,
  right,
  badgeCount,
  showChevron = false,
  onPress,
  isLast = false,
}: {
  palette: Palette;
  title: string;
  meta?: string;
  rightTitle?: string;
  rightMeta?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  badgeCount?: number;
  showChevron?: boolean;
  onPress?: () => void;
  isLast?: boolean;
}) {
  const rowContent = (
    <View
      style={[
        styles.listRow,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
      ]}
    >
      {left ? <View style={styles.listRowLeft}>{left}</View> : null}
      <View style={styles.listRowBody}>
        <Text style={[styles.listRowTitle, { color: palette.text }]} numberOfLines={1}>
          {title}
        </Text>
        {meta ? (
          <Text style={[styles.listRowMeta, { color: palette.muted }]} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
      </View>
      {right ? (
        <View style={styles.listRowRight}>{right}</View>
      ) : rightTitle || rightMeta ? (
        <View style={styles.listRowRight}>
          {rightTitle ? (
            <Text style={[styles.listRowRightTitle, { color: palette.text }, TABULAR_NUMS]} numberOfLines={1}>
              {rightTitle}
            </Text>
          ) : null}
          {rightMeta ? (
            <Text style={[styles.listRowMeta, { color: palette.muted }]} numberOfLines={1}>
              {rightMeta}
            </Text>
          ) : null}
        </View>
      ) : null}
      {badgeCount && badgeCount > 0 ? (
        <View style={[styles.countBadge, { backgroundColor: palette.danger }]}>
          <Text style={[styles.countBadgeText, TABULAR_NUMS]}>
            {badgeCount > 99 ? "99+" : badgeCount}
          </Text>
        </View>
      ) : null}
      {showChevron ? (
        <Ionicons name="chevron-forward" size={18} color={palette.muted} style={{ marginLeft: 4 }} />
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        style={({ pressed }) => [{ opacity: pressed ? 0.72 : 1 }]}
      >
        {rowContent}
      </Pressable>
    );
  }
  return rowContent;
}

export function StatusTag({
  palette,
  label,
  tone = "neutral",
}: {
  palette: Palette;
  label: string;
  tone?: "neutral" | "ok" | "warn" | "danger" | "accent";
}) {
  const bg =
    tone === "ok"
      ? palette.okSoft
      : tone === "warn"
        ? palette.warnSoft
        : tone === "danger"
          ? palette.dangerSoft
          : tone === "accent"
            ? palette.accentSoft
            : palette.surfaceAlt;
  const fg =
    tone === "ok"
      ? palette.ok
      : tone === "warn"
        ? palette.warn
        : tone === "danger"
          ? palette.danger
          : tone === "accent"
            ? palette.accent
            : palette.muted;
  return (
    <View style={[styles.statusTag, { backgroundColor: bg }]}>
      <Text style={[styles.statusTagText, { color: fg }]}>{label}</Text>
    </View>
  );
}

export function EmptyState({
  palette,
  icon = "receipt-outline",
  title,
  message,
  actionLabel,
  onAction,
}: {
  palette: Palette;
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={[styles.emptyWrap, { borderColor: palette.border, backgroundColor: palette.surface }]}>
      <View style={[styles.emptyIconWrap, { backgroundColor: palette.surfaceAlt }]}>
        <Ionicons name={icon} size={24} color={palette.muted} />
      </View>
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.emptyMessage, { color: palette.muted }]}>{message}</Text>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          style={[styles.emptyButton, { backgroundColor: palette.accent }]}
        >
          <Text style={[styles.emptyButtonText, { color: palette.accentText }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SkeletonBlock({
  palette,
  height = 72,
  style,
}: {
  palette: Palette;
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          height,
          borderRadius: RADIUS.lg,
          backgroundColor: palette.surfaceAlt,
          opacity: 0.75,
        },
        style,
      ]}
    />
  );
}

export function StatusBanner({
  palette,
  tone,
  icon,
  text,
  actionLabel,
  onAction,
}: {
  palette: Palette;
  tone: "ok" | "warn" | "danger" | "neutral";
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const bg =
    tone === "ok"
      ? palette.okSoft
      : tone === "warn"
        ? palette.warnSoft
        : tone === "danger"
          ? palette.dangerSoft
          : palette.surfaceAlt;
  const fg =
    tone === "ok"
      ? palette.ok
      : tone === "warn"
        ? palette.warn
        : tone === "danger"
          ? palette.danger
          : palette.text;

  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Ionicons name={icon} size={17} color={fg} />
      <Text style={[styles.bannerText, { color: fg }]} numberOfLines={2}>
        {text}
      </Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={8} accessibilityRole="button">
          <Text style={[styles.bannerAction, { color: fg }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.lg,
  },
  metricTile: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    minHeight: 82,
    justifyContent: "space-between",
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  metricValue: {
    fontSize: 22,
    fontWeight: "700",
    marginTop: 4,
  },
  metricMeta: {
    fontSize: 11,
    marginTop: 2,
  },
  filterRow: {
    gap: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  filterChip: {
    minHeight: 40,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  filterText: {
    fontSize: 13,
    fontWeight: "600",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.xs,
    marginBottom: SPACING.sm,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  sectionAction: {
    fontSize: 13,
    fontWeight: "600",
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 56,
    paddingVertical: 10,
  },
  listRowLeft: {
    marginRight: SPACING.md,
  },
  listRowBody: {
    flex: 1,
    minWidth: 0,
  },
  listRowTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  listRowMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  listRowRight: {
    alignItems: "flex-end",
    marginLeft: SPACING.sm,
  },
  listRowRightTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  countBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: SPACING.sm,
  },
  countBadgeText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  statusTag: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: "flex-start",
  },
  statusTagText: {
    fontSize: 11,
    fontWeight: "700",
  },
  emptyWrap: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.xxl,
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.sm,
  },
  emptyIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  emptyMessage: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
    maxWidth: 280,
  },
  emptyButton: {
    marginTop: SPACING.sm,
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyButtonText: {
    fontSize: 14,
    fontWeight: "700",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  bannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  bannerAction: {
    fontSize: 13,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
});
