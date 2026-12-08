# App Store listing (iOS)

Everything App Store Connect asks for, ready to paste. The app is published under UTD's **NPTS** Apple Developer
account (see CLAUDE.md), bundle ID `edu.utdallas.epics.indoornav`. Character limits are Apple's.

Fields marked **(you)** need a real person's details: fill them in App Store Connect, not in this file (it's public).

## App Information

| Field | Value |
| --- | --- |
| Name (30) | `UTD Indoor Navigation` |
| Subtitle (30) | `Room-to-room directions at UTD` |
| Primary language | English (U.S.) |
| Bundle ID | `edu.utdallas.epics.indoornav` |
| SKU | `utd-indoornav` |
| Primary category | Navigation |
| Secondary category | Education |
| Content rights | No, it doesn't contain, show, or access third-party content |
| Privacy Policy URL | `https://utdallasepics.github.io/IndoorNav/privacy.html` |

If the name is taken, try `SPN Indoor Navigation` or `Comet Indoor Nav`.

### Age rating
Answer **None** or **No** to every question: no violence, mature themes, gambling, user-generated content, web
browsing, or messaging. The result is **4+**.

## App Privacy

- Do you or your third-party partners collect data from this app? **No** → the label shows **Data Not Collected**.
- Privacy Policy URL: as above.

Why "No" is accurate (C02): location, Bluetooth, motion, and barometer data are processed on the phone and never
leave it. There are no accounts, analytics, or ads, and the app makes no network requests: maps, rooms, and fonts are
bundled.

## Pricing and Availability

- Price: **Free**
- Availability: **United States** only. That's where the building is, and it avoids the EU trader-status
  declaration (Digital Services Act).

## Version 1.0

### Promotional text (170)
```
Find any room in Synergy Park North. Type where you're going and follow the line: your location stays on your phone.
```

### Description (4000)
```
UTD Indoor Navigation gets you to any room in Synergy Park North (SPN1) at The University of Texas at Dallas, with live turn-by-turn directions.

FIND YOUR ROOM
Type a room number like 1.110 or a name like "Fabrication Lab", tap Find Route, and follow the green line. Directions at the top of the screen tell you when to turn.

KNOWS WHERE YOU ARE INSIDE
GPS doesn't work well indoors, so the app listens for the Bluetooth signals the building's Wi-Fi access points already send out. It combines them with your phone's step counter and compass, so the dot keeps up as you walk.

BOTH FLOORS
Maps of floors 1 and 2, with the floor you're on detected from your phone's barometer. Switch floors any time with one tap.

YOUR LOCATION STAYS ON YOUR PHONE
Your position is worked out on your phone and never uploaded. No account, no ads, no tracking.

NO SIGNAL? NO PROBLEM
If Bluetooth is off, you can drop yourself on the map by hand and still get directions.

Built by a UTDesign EPICS student team at UT Dallas.

Works inside SPN1 only. Requires Bluetooth for automatic positioning.
```

### Keywords (100)
```
UTD,UT Dallas,indoor,map,campus,room,finder,wayfinding,directions,SPN,Synergy Park,building,floor
```
(97 characters.)

### URLs
| Field | Value |
| --- | --- |
| Support URL | `https://utdallasepics.github.io/IndoorNav/support.html` |
| Marketing URL (optional) | `https://utdallasepics.github.io/IndoorNav/` |

### Copyright
```
2026 The University of Texas at Dallas
```

### Screenshots: iPhone 6.9" display (1320 × 2868)
Upload in this order from `store/screenshots/`. App Store Connect scales them down for smaller iPhones. The app is
iPhone-only, so no iPad screenshots are needed.

1. `01-route.png`: a route with turn-by-turn directions
2. `02-search.png`: searching for a room
3. `03-legend.png`: the map legend
4. `04-level-2.png`: the second floor

They were taken on the iPhone 18 Pro Max simulator from a store build (no Diagnostics button), with the location set
by hand because simulators have no Bluetooth. Re-take them if the UI changes.

### App Review Information
| Field | Value |
| --- | --- |
| Sign-in required | No |
| Contact first/last name, phone, email | **(you)** |
| Attachment | A short screen recording of a real walk in SPN1 (recommended) |

Notes:
```
This app gives indoor directions inside one building: Synergy Park North (SPN1) at The University of Texas at Dallas. It was built by a UTDesign EPICS student team for the university.

Automatic positioning only works inside SPN1, because it uses the Bluetooth signals of that building's Wi-Fi access points. To try the app anywhere else:
1. Tap the pin button (bottom left of the map).
2. Drag the map so the marker sits anywhere inside the building, then tap Confirm Location.
3. Type a room, e.g. "Fabrication Lab" or "1.110", and tap Find Route.
The route and turn-by-turn directions then appear just as they do on site. Tap 1 or 2 at the top right to see each floor.

Permissions: Bluetooth (reading the access points' beacon signals), Location (when in use), and Motion & Fitness (barometer, to detect the floor). All of it is processed on the device. Nothing is uploaded, and there are no accounts.

The attached video shows the app in use inside the building.
```

### Build
- Export compliance: answered in Info.plist (`ITSAppUsesNonExemptEncryption` = false).
- Build with `NUXT_PUBLIC_LOCATION_DIAGNOSTICS=false NUXT_PUBLIC_LOCATION_DEBUG_LOG=false pnpm cap:sync`. A local
  `.env` can turn either flag on, and a store build must have both off.
- Release: **Manually release this version**, so it goes live when the team is ready (e.g. the Expo).

## Hosting the URLs

`docs/` holds the privacy policy, support page, and a small home page. To serve them at
`https://utdallasepics.github.io/IndoorNav/`, a repo admin turns on GitHub Pages: Settings → Pages → Deploy from a
branch → `main`, folder `/docs`. Pages is free for public repos. Pages serves `main`, so the pages go live once
`fall26` is merged there.

# Google Play listing (Android)

Package name `edu.utdallas.epics.indoornav`. Description, privacy policy URL and support URL are the same as
the App Store's above.

| Field | Value |
| --- | --- |
| App name (30) | `CometNav` |
| Short description (80) | `Room-to-room directions inside Synergy Park North at UT Dallas.` |
| Full description (4000) | The App Store description above, starting `CometNav gets you` |
| App or game / price | App, Free |
| Category | Maps & Navigation |
| Contact email | **(you)** |
| App icon (512 × 512) | `play/icon-512.png` |
| Feature graphic (1024 × 500) | `play/feature-graphic.png` |
| Phone screenshots (2–8) | `play/screenshots/`, in order (1080 × 2400, Pixel 7-size emulator) |
| Countries | United States |

## App content declarations
- Privacy policy: `https://utdallasepics.github.io/IndoorNav/privacy.html`
- Ads: **No**. App access: **all functionality available without special access**.
- Content rating questionnaire: category "All other app types", answer **No** to everything.
- Target audience: **18 and over**.
- Data safety: collects or shares user data? **No** (everything is processed on the device, C02).
- Government app: confirm with NPTS before answering. Financial features and health: **none**.

## Signing and building
1. Once, create the upload key outside the repo and keep it and its password somewhere the team won't lose them
   (Play App Signing holds the real signing key, but replacing a lost upload key takes a support request):
   ```bash
   keytool -genkeypair -v -keystore ~/indoornav-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Create `android/keystore.properties` (gitignored) with `storeFile` (absolute path), `storePassword`,
   `keyAlias=upload` and `keyPassword`.
3. Build with both debug flags off (needs JDK 21 and Android SDK 36):
   ```bash
   export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
   export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
   NUXT_PUBLIC_LOCATION_DIAGNOSTICS=false NUXT_PUBLIC_LOCATION_DEBUG_LOG=false pnpm cap:sync
   cd android && ./gradlew bundleRelease
   ```
   Upload `android/app/build/outputs/bundle/release/app-release.aab`.
4. Raise `versionCode` in `android/app/build.gradle` for every later upload.

Personal developer accounts created after November 13, 2023 must run a closed test with 12 testers for 14 days before
production. Publishing under an organization account avoids that.
