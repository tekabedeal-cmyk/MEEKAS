# MEEKA Admin Mobile

This is an isolated Expo/React Native foundation for the administrative mobile app.

Scope: read-only reports, POS session summaries, payment/validation oversight, employees, and alerts. POS selling, kitchen workflow, table operations, and register mutations remain in the web ERP.

The app now has a PIN-only sign-in shell that calls the existing server-side PIN endpoint. It does not embed a PIN or modify the live system. The next implementation step is the authenticated, read-only API client and dashboard screens.

Branding uses the supplied MEEKA app icon. Copy it to `assets/icon.png` before building the APK.
