# Retro Weather for Shield — Change Log

Retro Weather ported to **Android TV** for the NVIDIA SHIELDs, both running Android 11. Package name: `com.retroweather.tv`.
- **Shield 1:** SHIELD TV Pro (2019) at 192.168.1.148, on a 4K screen.
- **Shield 2:** at 192.168.1.139, on a 1080p screen. Added 2026-11-09.

To install on Shield 2: `tools\build_shield.ps1 -Device 192.168.1.139:5555`.

The APK is `RetroWeather-Shield.apk`. It's built and installed by `tools\build_shield.ps1`,
without Android Studio.

| Version | Date | Status on Shield |
|---|---|---|
| 1.9.0 | 2026-12-05 | Built, **not yet installed**: HI-RES RADAR and WATER VAPOR pages; the satellite page names the location. Tested in the browser preview only |
| 1.8.0 | 2026-12-05 | **Installed and working on the Shield** (set to Missoula, MT): set the location by ZIP code (engineer's menu > LOCATION), with the location's time zone, hurricane pages only near the coast, and Regional Observations anywhere. Tested in the browser preview only |
| 1.7.0 | 2026-11-24 | **Installed now on both Shields**; verified on Shield 1: hold OK opens Retro Radio, stations play and the ticker names them. Includes the 1.5.x clouds and tropical map fix |
| 1.5.1 | 2026-11-24 | Built, never installed (both Shields were unreachable; included in 1.7.0): tropical map fix plus the 1.5.0 clouds |
| 1.5.0 | 2026-11-23 | Built, **not yet installed**: both Shields were off the network. Clouds as a weather effect (and for snow); see CHANGELOG-Launcher.md 2.12.1 |
| 1.4.1 | 2026-11-17 | **Installed now on both Shields** (both report 1.4.1; not yet opened on them): DIM NOW switch, plus everything in 1.4.0 |
| 1.4.0 | 2026-11-16 | Built, never installed: dimmer settings, 14-day holiday countdowns with 4 new holidays, High Scores with month and day |
| 1.3.0 | 2026-11-14 | Installed on both Shields (both report 1.3.0; not yet opened on them): app 19.3 → 12.3 MB (plain audio instead of video copies), radar and satellite load only when needed, each source refreshes only as often as it changes, nearby-only FAA restrictions, night mode for data |
| 1.2.1 | 2026-11-12 | Installed on both Shields, verified: Down pressed 5 times opens the engineer's menu (the Shield keeps its own Menu button for Shield settings) |
| 1.2.0 | 2026-11-12 | Installed on both Shields: the 1.1.0 features plus the Konami Code (↑↑↓↓←→←→ Rewind Fast-Forward), Arcade Mode, High Scores, boot screen, engineer's menu (Menu ×5), 3 AM continue countdown. Fast-Forward and Menu no longer run the alert test (it's in the menu) |
| 1.1.0 | 2026-11-12 | Built, never installed: storm mode, regional observations, tides, satellite, TFRs, hourly voice, weather backgrounds, holiday themes, hurricane countdown |
| 1.0.3 | 2026-11-09 | Installed on both Shields. Shield 2: live Milton data on screen. Shield 1: four songs (Overnight Forecast, Slight Showers, Radar Room, The Room Behind the Radar Room), with Play/Pause showing each name; also centered layout, re-centered radar |
| 1.0.2 | 2026-11-09 | Built, never installed: two songs only |
| 1.0.1 | 2026-11-06 | Installed and verified: fits the 4K screen, live data, radar loop, music playing, alert chime and voice |
| 1.0.0 | 2026-11-06 | Installed; images and music missing, screen zoomed (fixed in 1.0.1) |

---

## 1.9.0 — 2026-12-05
**Added: two new pages**, both shown everywhere and hideable in the engineer's menu. Like the other map pages, they sit out during night dimming and come back in storm mode.
- **HI-RES RADAR:** the nearest NWS radar's own super-resolution reflectivity (N0B), zoomed in to about 80 by 60 miles around the location, with counties, towns and interstates. It shows the last 70 minutes, one frame every 10 minutes. The nearest radar comes from the NWS radar station list (KEVX for Milton, KMSX for Missoula). The page is left out when no radar is within 230 miles. In storm mode it takes one of the radar turns.
- **WATER VAPOR:** the GOES water vapor channel over about 1,100 by 800 miles, centered on the location. It shows the last 4 hours, one frame every 30 minutes, day and night.

**Fixed:** the satellite page said GULF COAST FROM SPACE wherever the location was. Away from Milton it now says, for example, MISSOULA AREA FROM SPACE.

## 1.8.0 — 2026-12-05
**Added: set the location by ZIP code.** Retro Weather no longer has to show Milton, FL.
- The engineer's menu (Down ×5) has a new first row, **LOCATION**, showing the ZIP code in use. OK opens **SET LOCATION**.
- **SET LOCATION:** five big digits. Up/Down change a digit, Left/Right move between them, **OK** looks the ZIP code up and switches to it, **Rewind** goes back to Milton, FL, **Back** cancels. Remotes with number keys can type the digits.
- The ZIP code is looked up with Zippopotam.us (Open-Meteo's geocoder as a backup); a ZIP code that isn't found shows a message and changes nothing.
- The choice is saved on the Shield and kept after a restart.
- Away from Milton: METAR comes from the nearest airport (as on the phone), the radar page is called LOCAL RADAR, and Gulf water, waves and rip currents are left out along with the Beach and Tides pages (those still show within 80 miles of Pensacola Beach).
- **The location's time zone:** the clock, date, "updated" times, hourly voice, night dimming, radio stop time and the day/night satellite switch follow the location's time (from Open-Meteo), not the Shield's. At Milton on a Central-time Shield nothing changes.
- **Hurricanes only near the coast:** the Tropical Update page, the hurricane-season countdown and the tropical ticker lines show only within 200 miles of the Gulf or Atlantic coast (or Puerto Rico and the Virgin Islands). Elsewhere the header counts down to the next season instead ("WINTER BEGINS IN 17 DAYS"), and the tropical data isn't downloaded.
- **Regional Observations anywhere:** away from Milton the page lists the town itself plus up to 8 nearby towns, taken from the closest reporting airports within about 120 miles ("Missoula Intl" becomes MISSOULA). Around Milton it keeps its fixed list.

## 1.7.0 — 2026-11-24
**Added: Retro Radio** (see RADIO-ANDROID-PLAN.md), the Roku Launcher's radio inside Retro Weather.
- **Stations:** SomaFM's stations (most listeners first), up to 6 presets saved on the device, and 12 genres from the free Radio Browser directory (MP3 and AAC stations only).
- **Plays only while Retro Weather is on screen.** It pauses when you leave and tunes back in, live, when you return. The radio and the built-in songs never play at the same time, and alerts mute the radio while they're read out.
- **Ticker:** adds "NOW ON RETRO RADIO: [station] ... NOW PLAYING: [artist - title]" (songs for SomaFM stations, checked every 20 seconds). New text joins at the end of a pass, so it doesn't jump.
- **Play/Pause** cycles All Songs, **Retro Radio** (the last station), Off, then each song.
- **Office hours:** the engineer's menu's **RADIO STOPS AT** turns the radio off for the day at a set time (OFF by default, or 2:00 PM to 11:00 PM). It also has a **RETRO RADIO** row that opens the picker.
- The page sends no Referer header, which SomaFM's streams turn away from local pages.
- **Remote:** hold **OK** for about a second to open the station picker (a short press still refreshes). Left/Right switch lists, Up/Down scroll, OK plays, OK again on the playing station adds or removes a preset, Rewind/Fast-forward step through presets, Back closes.
- The engineer's menu rows shrink a little so all 16 fit.

## 1.5.1 — 2026-11-24
**Fixed:** on the Tropical Update page, the National Hurricane Center's 7-day outlook map ran past the bottom of the panel, over its border. It's now 795x600, the map's own shape, and sits inside the border with an even margin.

## 1.5.0 — 2026-11-23
**Added** (same as Launcher 2.12.1 and phone 1.6.0): clouds drift behind the panels when it's partly cloudy, overcast, snowing, raining or stormy, tinted darker as the weather gets worse. PREVIEW WEATHER FX in the engineer's menu also offers PARTLY CLOUDY, CLOUDY and SNOW.

## 1.2.1 — 2026-11-12
**Added**
- **Down pressed 5 times within 3 seconds** opens the engineer's menu. The Shield remote's Menu button opens Shield settings, so Retro Weather never received it.
  - Menu ×5 still works on remotes that pass the button through.
  - The cheat code has only two Downs, so it doesn't open the menu.

## 1.0.1 — 2026-11-06
**Fixed**
- Images and music didn't load. Windows' `aapt2` packed asset paths with backslashes
  (`images\bg.png`), so all assets now live in one flat folder.
- The screen was zoomed in. The page now uses a fixed 1920-pixel layout, and the WebView fits it to the screen.

**Verified on the Shield:**
- Header, panel, ticker and weather icons render at 4K.
- Live Milton data: Current Conditions, Almanac with moon phase.
- The Santa Rosa County radar loop works.
- Music playback runs in the app.
- The alert test (fast-forward) plays the chime and speaks with Android text-to-speech.

## 1.0.0 — 2026-11-06
**Initial port of Retro Weather 1.6 (Roku)**
- **Android shell:** one full-screen Activity (`MainActivity.java`) hosting the web app.
  - Keeps the screen on while open.
  - Fetches data itself (no browser cross-site limits, proper User-Agent).
  - Speaks alerts with Android text-to-speech.
  - Forwards remote buttons to the app.
- **Web app** (`shield/assets`):
  - same 10 pages, layout, artwork and data sources as the Roku version
  - same ticker, music cycle (5 songs, All/Off/1–5), alert chime and speech, night dimming, 10-minute refresh
  - the Part 107 advisory
- **Remote:**
  - Left/Right: pages
  - Select: refresh
  - Play/Pause: music
  - Fast-forward or Menu: alert test
  - Back: exit
- Shows on the Shield and Projectivy home screens with its own banner.
- Signed with a local key (`shield\retroweather.keystore`).

**Known issue:** assets didn't load and the screen was zoomed. Fixed in 1.0.1.

---

### Toolchain (in `tools-android\`)
| Tool | Source |
|---|---|
| OpenJDK 17.0.21 | Microsoft Build of OpenJDK |
| Build tools 34.0.0, Android 14 platform | Google Android SDK (license accepted 2026-11-06) |
| ADB 37.0.1 | Google Platform Tools (in `platform-tools\`) |
