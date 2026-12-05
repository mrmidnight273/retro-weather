# Retro Weather for Android Phones — Change Log

Retro Weather for Android phones, installed on the Samsung Galaxy S25 Ultra. Package: `com.retroweather.phone`.
It follows the phone's **current location** instead of the fixed Milton, FL location the TV versions use.

- Same code as the Shield app (`shield\src`, `shield\assets`), with its own manifest (`phone\AndroidManifest.xml`).
- Build and install: `tools\build_shield.ps1 -Variant phone`. The script finds the phone's wireless-debugging port itself.
- APK: `phone\build\RetroWeather-Phone.apk`, also copied to Downloads.

| Version | Date | Status on phone |
|---|---|---|
| 1.9.0 | 2026-12-05 | Built, **not yet installed**: HI-RES RADAR and WATER VAPOR pages, same as Shield 1.9.0. Tested in the browser preview only |
| 1.8.0 | 2026-12-05 | Built, **not yet installed**: set the location by ZIP code (engineer's menu > LOCATION), same as Shield 1.8.0. Tested in the browser preview only |
| 1.7.0 | 2026-11-24 | **Installed on the phone** (not yet tried on it); the tablet wasn't reachable. Retro Radio with the FM button |
| 1.6.1 | 2026-11-24 | **Installed on the phone and the tablet**: the tropical outlook map fits inside the panel |
| 1.6.0 | 2026-11-23 | **Installed on the phone and the tablet**: clouds as a weather effect (and for snow) |
| 1.5.0 | 2026-11-18 | **Installed now on the phone and the Galaxy Tab A 10.1 tablet** (SM-T510, 192.168.1.237); the tablet lists the screen saver |
| 1.4.1 | 2026-11-16 | Installed on the phone: adds a DIM NOW switch to the engineer's menu, plus everything in 1.4.0 |
| 1.4.0 | 2026-11-16 | Built, never installed: dimmer settings, 14-day holiday countdowns with 4 new holidays, High Scores with month and day |
| 1.3.0 | 2026-11-13 | **Installed now** (tested in the browser preview; not yet looked at on the phone): app 19.3 → 12.3 MB, much less data |
| 1.2.1 | 2026-11-13 | Installed and verified on the phone: engineer's menu rows are tap to select, hold to change |
| 1.2.0 | 2026-11-12 | Installed and verified: the swipe code turns on Arcade Mode, a long press on ♪ opens the engineer's menu with no copy bar, and Back closes the menu |
| 1.1.0 | 2026-11-12 | Installed and verified: hurricane countdown in the header, upcoming TFR in the ticker, location found |
| 1.0.3 | 2026-11-09 | Installed and verified: ♪ shows Song 3: Radar Room and Song 4: The Room Behind the Radar Room |
| 1.0.2 | 2026-11-09 | Installed and verified: ♪ shows Song 1: Overnight Forecast, then Song 2: Slight Showers |
| 1.0.1 | 2026-11-09 | Installed and verified: centered layout, location found (Milton, FL), local radar centered on it |
| 1.0.0 | 2026-11-09 | Installed; picture pushed to the left on the wide screen (fixed in 1.0.1) |

---

## 1.9.0 — 2026-12-05
**Added** (same as Shield 1.9.0): **HI-RES RADAR**, the nearest radar's super-resolution picture zoomed in around you, and **WATER VAPOR**, a wide GOES moisture loop. **Fixed:** the satellite page names your area instead of the Gulf Coast.

## 1.8.0 — 2026-12-05
**Added: set the location by ZIP code** (same as Shield 1.8.0). The engineer's menu has a new first row, **LOCATION** (DEVICE, or the ZIP code in use). Hold it to open **SET LOCATION**: tap ▲ / ▼ to change each digit, then **SET**. **USE MY LOCATION** goes back to following the phone; **CANCEL** closes it. While a ZIP code is set, the phone's own location is ignored (the screen saver uses the ZIP code too).
Also as in Shield 1.8.0: the clock follows the location's time zone, hurricane content shows only within 200 miles of the Gulf or Atlantic coast (a next-season countdown replaces it elsewhere), and Regional Observations works anywhere, using nearby airports' towns.

## 1.7.0 — 2026-11-24
**Added: Retro Radio** (see RADIO-ANDROID-PLAN.md), the Roku Launcher's radio inside Retro Weather.
- **Stations:** SomaFM's stations (most listeners first), up to 6 presets saved on the device, and 12 genres from the free Radio Browser directory (MP3 and AAC stations only).
- **Plays only while Retro Weather is on screen.** It pauses when you leave and tunes back in, live, when you return. The radio and the built-in songs never play at the same time, and alerts mute the radio while they're read out.
- **Ticker:** adds "NOW ON RETRO RADIO: [station] ... NOW PLAYING: [artist - title]" (songs for SomaFM stations, checked every 20 seconds). New text joins at the end of a pass, so it doesn't jump.
- **Play/Pause** cycles All Songs, **Retro Radio** (the last station), Off, then each song.
- **Office hours:** the engineer's menu's **RADIO STOPS AT** turns the radio off for the day at a set time (OFF by default, or 2:00 PM to 11:00 PM). It also has a **RETRO RADIO** row that opens the picker.
- The page sends no Referer header, which SomaFM's streams turn away from local pages.
- **Touch:** tap the new **FM** button next to ♪ for the picker. Tap a tab, tap a station to play it, tap it again to add or remove a preset, drag up or down to scroll, and tap X CLOSE.

## 1.6.1 — 2026-11-24
**Fixed:** on the Tropical Update page, the National Hurricane Center's 7-day outlook map ran past the bottom of the panel, over its border. It's now 795x600, the map's own shape, and sits inside the border with an even margin.

## 1.6.0 — 2026-11-23
**Added: clouds behind the panels**
- A band of clouds drifts slowly across the background, like the rain, fog and lightning effects.
  - **Partly cloudy:** light white clouds.
  - **Overcast:** gray clouds.
  - **Snow:** pale gray clouds. Snow had no effect before.
  - **Rain and drizzle:** dark clouds over the rain.
  - **Thunderstorms:** the darkest clouds, with rain and lightning.
- The engineer's menu **PREVIEW WEATHER FX** now also offers PARTLY CLOUDY, CLOUDY and SNOW.

**Checked: the effects follow the weather**
- Every weather update re-runs the effects: every 10 minutes, every 2 in storm mode and every 30 at night.
- Each effect switches off when the weather changes. In the browser preview, stepping through clear, partly cloudy, overcast, fog, drizzle, rain, heavy rain, snow, showers, a thunderstorm and back to clear switched every layer correctly.

## 1.5.0 — 2026-11-18
**Added**
- **Screen saver mode** (`WeatherDream.java`). Choose Retro Weather under **Settings → Display → Screen saver**, and it shows the weather whenever the device is charging and idle.
  - It runs the same app and data, at the location the device already knows, or Milton.
  - A touch ends it, like any screen saver.
- **Also on the tablet:** this build now runs on the Samsung Galaxy Tab A 10.1 (2019) as well as the phone.

## 1.3.0 — 2026-11-13
**Faster, lighter** (same as Launcher 2.10.1; details in CHANGELOG-Launcher.md)
- **Music:** plays plain audio files instead of video copies. The phone already keeps the screen on by itself. The app is 37% smaller: 19.3 → 12.3 MB.
- **Radar and satellite:** pictures load only when their page is coming up, and only new frames download.
- **Data sources:** each one refreshes only as often as it changes. A regular refresh now makes 2 requests instead of 16. If the phone moves more than 5 miles, everything is fetched again.
- **Flight restrictions:** the FAA is asked only for nearby ones.
- **Night mode for data:** while the screen is dimmed (11 PM to 6 AM), the weather refreshes every 30 minutes and radar and satellite sit out, unless a warning is active.

## 1.2.1 — 2026-11-13
**Changed**
- **Engineer's menu on the phone:**
  - **Tap** a row to select it.
  - **Hold** it for half a second to change it; the row flashes and the phone gives a short buzz.
  - Sliding your finger cancels.
  - A hint at the top says "TAP = SELECT, HOLD = CHANGE".

**Fixed**
- Touches on a row's text didn't reach the row, which made rows hard to select.

## 1.2.0 — 2026-11-12
**Added** (same features as Launcher 2.9.1, details in CHANGELOG-Launcher.md)
- **Konami Code on the phone:** swipe up, up, down, down, left, right, left, right, then tap twice (B, A). It toggles Arcade Mode.
- **Engineer's menu:** long-press the ♪ button. Tap a row to change it; the phone's Back button closes it.
  - The alert test that the long press used to run is now in this menu.
- Text selection and the copy bar are turned off, so long presses don't bring them up.

## 1.1.0 — 2026-11-12
**Added** (same features as Launcher 2.8.1, details in CHANGELOG-Launcher.md)
- **Everywhere:** storm mode, satellite loop, flight restrictions within 40 miles of wherever you are, weather-reactive background, holiday headers, and the hurricane-season countdown.
- **Near home only:** Regional Observations and Pensacola Bay Tides. They show only within 80 miles of Pensacola Beach, like the Beach page.
- **Hourly voice:** on the phone, it speaks only when the music is on.

## 1.0.3 — 2026-11-09
**Added**
- **Song 3: Radar Room** and **Song 4: The Room Behind the Radar Room**.
- The ♪ button cycles: All songs → Off → Song 1 → 2 → 3 → 4.

## 1.0.2 — 2026-11-09
**Changed**
- Only two songs remain: **Song 1:** *Overnight Forecast (1996)*, **Song 2:** *Slight Showers (1994)*.
  The three generated jazz loops are gone.
- The ♪ button cycles: All songs → Off → Song 1 → Song 2.
- The app is about 5 MB smaller.

## 1.0.1 — 2026-11-09
**Fixed**
- On the phone's wide screen (19.5:9), the 16:9 picture sat against the left edge. It's now centered with even bars on both sides.
  The Shield gets the same fix the next time it's rebuilt; it changes nothing on a 16:9 TV.

**Verified on the phone:**
- Location permission was granted ("While using the app", precise).
- The log shows `location: Milton, FL (30.710, -87.018)`, and the header reads MILTON, FL.
- The LOCAL RADAR loop is centered on the phone's position.

## 1.0.0 — 2026-11-09
**Initial phone version**
- **Location:**
  - Uses the phone's GPS or network location only while the app is open, never in the background.
  - Checks every 10 minutes, or after moving 1 km.
  - The town name comes from Android's geocoder.
  - Forecast, alerts, air quality and marine data all follow your location.
  - The radar map re-centers on you, and the airport page uses the nearest airport's METAR.
  - If you move more than about 5 miles, everything refreshes.
- **Beach page:** shown only within 80 miles of Pensacola Beach, since its surf forecast comes from the Mobile NWS office.
- **Fallbacks:**
  - If location is denied or unavailable, it shows a notice and falls back to Milton, FL.
  - If no location arrives within 10 seconds, it starts with Milton and switches once one does.
- **Touch controls:**
  - Swipe left or right to change pages.
  - Double-tap to refresh.
  - The ♪ button cycles the music; hold it to test an alert.
- **Music:** starts **Off** on the phone, so it doesn't play in public. Tap ♪ to turn it on.
- **Display:** landscape (rotates either way), keeps the screen on while open.
- **Requirements:** Android 6.0 or later. Signed with the same local key as the Shield app.
