# MEEKA'S Admin — GOOGLE mobile app

Isolated, modular Android-first redesign of the MEEKA'S Admin mobile app.

- **Zero interference:** Leaves `mobile-admin/`, the web ERP, and backend APIs completely untouched.
- **Side-by-side install:** Uses Android package ID `com.meekas.erp.admin.v2` so it can be installed next to the original app.
- **Same ERP contract:** Connects directly to the existing `/api/auth`, `/api/reports/pos`, `/api/pos`, `/api/kds`, `/api/reports/transactions`, `/api/cancellation-requests`, `/api/notifications`, `/api/attendance`, and `/ws/kds` endpoints.

## Run locally

```bash
cd "GOOGLE mobile app"
npm install
npx expo start
```

Configure the backend with environment variables (optional — defaults to the existing production API):

```env
EXPO_PUBLIC_API_BASE=https://77.216.217.129
EXPO_PUBLIC_TENANT_ID=tenant_001
```

## Build Android APK

```bash
npx eas build -p android --profile preview
```

## Architecture

- `src/theme/` — Unified Light & Dark design tokens, typography, spacing, and radii
- `src/types/` — Strongly typed ERP domain models
- `src/api/` — Typed API client with timeouts, error handling, and WebSocket KDS URL helper
- `src/utils/` — Pure business-logic helpers (event-grouped bank reconciliation, currency/time formatting, order totals, storage)
- `src/components/` — Reusable PinKeypad, MetricCard, FilterBar, ListRow, ConfirmSheet, BottomNav, Skeleton, EmptyState
- `src/screens/` — Focused screens: SignIn, Home, Orders, Banks, Kds, Cancellations, Waiters, Sessions, Finances, SalesDetails, Hr, Alerts, More
