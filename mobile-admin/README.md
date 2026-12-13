# MEEKA Admin Mobile

This is an isolated Expo/React Native foundation for the administrative mobile app.

Scope: read-only reports, POS session summaries, payment/validation oversight, employees, and alerts. POS selling, kitchen workflow, table operations, and register mutations remain in the web ERP.

The app now has a PIN-only sign-in shell that calls the existing server-side PIN endpoint. It does not embed a PIN or modify the live system. The returned access token is stored with Expo SecureStore so the administrator can reopen the app without re-entering the PIN on every launch; signing out removes it.

The first read-only dashboard is connected to the existing POS report, active-session, session-history, and unread-notification endpoints. It shows sales, ticket count, open-ticket count, session state, recent orders, top items, waiter totals, register history, and unread alerts. API calls are isolated in `src/api.ts` and only run after a valid token is present.

Branding uses the supplied MEEKA app icon. Copy it to `assets/icon.png` before building the APK.
