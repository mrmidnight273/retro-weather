# Retro Weather

A 90s-style local weather channel, with live data, chiptunes, storm mode, holiday themes, tides, satellite, a secret Arcade Mode and an engineer's menu. It runs on:

| Platform | Folder | Package | Change log |
|---|---|---|---|
| Roku TV launcher, with Retro Weather built in | `RetroWeather/` | `Launcher.zip` | [CHANGELOG-Launcher.md](CHANGELOG-Launcher.md) |
| Roku TV, standalone | `RetroWeather/` + `standalone/` | `RetroWeather.zip` | [CHANGELOG-RetroWeather.md](CHANGELOG-RetroWeather.md) |
| NVIDIA Shield (Android TV), with a screen saver | `shield/` | `com.retroweather.tv` | [CHANGELOG-Shield.md](CHANGELOG-Shield.md) |
| Android phones and tablets, with a screen saver | `phone/` + `shield/` | `com.retroweather.phone` | [CHANGELOG-Phone.md](CHANGELOG-Phone.md) |

The Shield and phone apps share one web app (`shield/assets`) and one set of Java code (`shield/src`). The phone build only swaps in `phone/AndroidManifest.xml`, and follows the device's location instead of Milton, FL. Both can be set to any US ZIP code in the engineer's menu (LOCATION).

Weather data comes from public sources such as the National Weather Service, Open-Meteo, the FAA and Iowa State's Mesonet. No API keys are needed.

## Layout

| Path | What it is |
|---|---|
| `RetroWeather/` | Roku SceneGraph app: `components/`, `source/`, `images/`, `audio/`, `video/` (music in MP4 wrappers), `sounds/` (masters) |
| `standalone/` | Files that replace or add to `RetroWeather/` for the standalone Roku package |
| `shield/` | Android TV app: `src/` (Java), `assets/` (the web app), `res/`, `retired-music/` |
| `phone/` | The phone and tablet manifest |
| `tools/build.ps1` | Builds both Roku packages and copies them to Downloads |
| `tools/build_shield.ps1` | Builds, signs and installs the Shield (`-Variant shield`) or phone (`-Variant phone`) app |
| `tools/preview_shield.js` | Browser preview of the Android web app on http://localhost:8765 |
| `tools/make_*.ps1` | Generate the art, sound effects, chiptunes and music videos |

## Build

**Roku:** `powershell -ExecutionPolicy Bypass -File tools\build.ps1`, then upload `Launcher.zip` or `RetroWeather.zip` on the TV's developer page. Roku allows one developer app at a time.

**Android:** the build needs `tools-android\` (JDK 17, build-tools 34.0.0 and android-34) and `platform-tools\` in this folder. They're downloaded separately and not in git. Signing settings live in `signing.local.ps1`, which is never committed:

```powershell
$KeystorePath = 'C:\path\to\your.keystore'
$KeystorePass = 'your-password'
```

Then:

```powershell
powershell -ExecutionPolicy Bypass -File tools\build_shield.ps1 -Variant shield -Device ip:5555
powershell -ExecutionPolicy Bypass -File tools\build_shield.ps1 -Variant phone
```

Add `-NoInstall` to only build.
