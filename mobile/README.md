# Norlo Repairs mobile app

Android-first native staff app built with Expo SDK 58 and React Native. The same screens support iPhone and iPad. This package installs independently of the dashboard and has its own dependency lockfile.

## First staff trial

The default build is **Practice**. It has sample jobs, technician and manager accounts, labor timers, notes, camera/photo attachment, part requests, wrong-part reporting, a repair board and phone-order/return forms. Practice actions are local to the session and never call the live dashboard. Restarting the practice session resets the sample records.

The `Build Norlo Repairs practice app` workflow exports Android/iOS/web bundles and creates a self-contained, 64-bit Android practice APK. Its separate `.practice` application ID cannot replace the future production app. The generated Android project's development signing key is for this practice build only; it is not a store release or the company's production signing key.

Download the `Norlo-Repairs-Practice-Android` artifact from the successful workflow run, unzip it and install the APK on a 64-bit Android test device. Android may ask permission to install a file from the selected browser/file manager. Do not enter live credentials in practice mode; it does not display a login form.

## Development

```sh
cd mobile
npm ci
npm run typecheck
npm test
npm run web
```

Use `npx expo run:android` with Android Studio or `npx expo run:ios` on a Mac with Xcode for device development. `npx expo export --platform all` validates platform bundles. The browser preview exercises the practice screens; native camera, secure storage, hardware back, real-device layout and signed installation still require device testing.

The Android config plugin pins NDK r27 `27.3.13750724`, matching the installed hosted-runner toolchain and avoiding the failing legacy r27 archive download. Install this revision through Android Studio when building locally.

## Connecting a reviewed staff trial

No database migration is required. The companion Worker gateway is disabled unless `MOBILE_APP_ENABLED=true`. It rejects writes unless `MOBILE_APP_WRITES_ENABLED=true`. Keep both unset in production while evaluating the practice build. Deploy and test against a separate staging Worker, staging D1 database and staging file bucket before enabling staff writes. Avoid production scheduled jobs in staging.

A live app build must explicitly set `EXPO_PUBLIC_APP_MODE=live` and `EXPO_PUBLIC_API_URL` to a reviewed HTTPS origin without a path. Public build variables must never contain passwords or signing keys. `app.config.ts` refuses an incomplete live configuration.

The native app signs in with an existing staff account. It stores only the newly issued 12-hour session token in the OS secure store, with no password persistence. Mobile logout revokes that session. The gateway translates the bearer token into the normal dashboard session and re-enters the original Worker, so existing role, ownership, labor, warehouse and completion guards remain authoritative. Manager endpoints and write actions have an additional explicit allowlist. No automatic write retries occur after timeouts.

During the first trial, maintenance checklists and complex work-order corrections remain in the dashboard. Server completion guards still apply. Alerts refresh while the app is open; background push delivery has not been configured.

## Store release prerequisites

- Company Google Play Console and Apple Developer/App Store Connect access, plus the final ownership of app identifiers and signing credentials.
- Real Android/iPhone/iPad acceptance tests, a reviewed staff server and privacy/support URLs.
- Store screenshots, privacy/data-safety disclosures and a limited review/demo account.
- Firebase and APNs credentials plus device registration/delivery handling before promising background push alerts.

`eas.json` provides separate practice, staff and production profiles. Link the company's Expo project before using hosted builds; set the reviewed server origin in the selected live build environment. Do not publish a practice APK as the production listing.
