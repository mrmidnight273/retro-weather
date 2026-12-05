// Retro Weather for Android TV: a port of the Roku version (RetroWeather/components/WeatherScreen.brs
// and WeatherTask.brs). Network requests, speech and remote buttons go through MainActivity.java
// (window.Android); in a desktop browser it falls back to fetch() and the keyboard for previewing.
'use strict';

// ---------- settings ----------

const HOME = { city: 'Milton', region: 'FL', lat: 30.6604, lon: -87.0473, zip: '32570' };
// The phone build follows the device's location; the TV build stays at HOME
const DEVICE_LOCATION = !!(window.Android && Android.usesDeviceLocation && Android.usesDeviceLocation());
// A location set by ZIP code in the engineer's menu (LOCATION), saved on this device. It replaces
// HOME on the TV and the device's location on the phone, until it's reset.
let pickedLoc = null;
try { pickedLoc = JSON.parse(store('location') || 'null'); } catch (e) { pickedLoc = null; }
if (!pickedLoc || !isFinite(pickedLoc.lat) || !isFinite(pickedLoc.lon)) pickedLoc = null;
let LOC = Object.assign({}, pickedLoc || HOME);
const METAR_IDS = ['KNSE', 'KPNS'];   // at HOME: NAS Whiting Field (Milton), then Pensacola
// The Beach & Marine page covers Pensacola Beach and Navarre; shown only within this range
const PENSACOLA_BEACH = { lat: 30.333, lon: -87.142 };
const BEACH_RANGE_MI = 80;
const BEACHES = { pcola: [30.333, -87.142], navarre: [30.376, -86.865] };
// Part 107 advisory thresholds (mph, feet, statute miles, Kp, percent, F)
const LIMITS = { gustCaution: 20, gustNoGo: 30, cloudCaution: 900, cloudNoGo: 600, visMin: 3, kpCaution: 5, precipCaution: 40, cold: 40 };
const DIM = { startHour: 23, endHour: 6, level: 0.55 };   // night dimming
const REFRESH_SECS = 600;   // check the weather every 10 minutes
const NIGHT_REFRESH_SECS = 1800;   // every 30 minutes during night dimming (unless there's a warning)
// Night = the dimming hours from the engineer's menu (default 11 PM to 6 AM; Sunset/Sunrise use today's
// times). With dimming off, the night data savings still use 11 PM to 6 AM.
function isNight(d = localTime()) {
    const on = settings.dimLevel > 0;
    const sun = (field, fallback) => data && data.daily && data.daily[field] ? minutesOf(data.daily[field][0]) : fallback;
    const start = on && settings.dimStart === 'sunset' ? sun('sunset', 23 * 60) : (on ? Number(settings.dimStart) : DIM.startHour) * 60;
    const end = on && settings.dimEnd === 'sunrise' ? sun('sunrise', 6 * 60) : (on ? Number(settings.dimEnd) : DIM.endHour) * 60;
    const now = d.getHours() * 60 + d.getMinutes();
    return start > end ? (now >= start || now < end) : (now >= start && now < end);
}
let lastNight = false;   // set in start()
const RADAR_FRAMES = 10;

// Regional observations: nearby towns, shown within BEACH_RANGE_MI of the Gulf beaches
const REGION = [
    ['MILTON', 30.6324, -87.0397], ['PACE', 30.5994, -87.1611], ['PENSACOLA', 30.4213, -87.2169],
    ['GULF BREEZE', 30.3571, -87.1639], ['PENSACOLA BEACH', 30.3330, -87.1420], ['NAVARRE', 30.4016, -86.8636],
    ['CRESTVIEW', 30.7621, -86.5705], ['FORT WALTON BEACH', 30.4058, -86.6188], ['MOBILE, AL', 30.6954, -88.0399]
];
// NOAA tide predictions for Pensacola Bay
const TIDE_STATION = { id: '8729840', name: 'PENSACOLA' };
// GOES-East satellite loop (Iowa Environmental Mesonet): 9 frames, 15 minutes apart (2 hours)
const SAT_FRAMES = 9, SAT_STEP_MIN = 15;
// FAA temporary flight restrictions within this many miles show on the Part 107 page
const TFR_RANGE_MI = 40;
// Storm mode: these NWS warnings switch the rotation to alerts and radar, checked every 2 minutes
const STORM_EVENTS = ['Tornado Warning', 'Severe Thunderstorm Warning', 'Flash Flood Warning', 'Hurricane Warning',
    'Tropical Storm Warning', 'Extreme Wind Warning', 'Storm Surge Warning', 'Tornado Emergency', 'Flash Flood Emergency'];
const STORM_REFRESH_SECS = 120;
// Hourly voice announcement: on the hour, except during night dimming (and on the phone, only with music on).
// It can be turned off in the engineer's menu.

// Secret Arcade Mode (Konami Code) and the engineer's menu settings, saved on this device
const KONAMI = ['up', 'up', 'down', 'down', 'left', 'right', 'left', 'right', 'rew', 'ff'];
const PAGE_TIMES = [0.5, 0.75, 1, 1.5, 2];
const DIM_LEVELS = [0, 0.25, 0.4, 0.55, 0.7, 0.85];
const DIM_STARTS = ['20', '21', '22', '23', '0', 'sunset'];
const DIM_ENDS = ['5', '6', '7', '8', 'sunrise'];
// "8 PM", "MIDNIGHT", "SUNSET"
function hourName(v) {
    if (v === 'sunset' || v === 'sunrise') return v.toUpperCase();
    const h = Number(v);
    return h === 0 ? 'MIDNIGHT' : ((h % 12) || 12) + (h >= 12 ? ' PM' : ' AM');
}
const settings = {
    arcade: store('arcade') === 'on',
    voice: store('voice') !== 'off',
    pageTime: PAGE_TIMES.includes(Number(store('pageTime'))) ? Number(store('pageTime')) : 1,
    hidden: new Set(store('hiddenPages').split('|').filter(Boolean)),
    // Night dimming: how dark, and when it starts and ends (an hour, or sunset / sunrise)
    dimLevel: DIM_LEVELS.includes(Number(store('dimLevel'))) && store('dimLevel') !== '' ? Number(store('dimLevel')) : DIM.level,
    dimStart: DIM_STARTS.includes(store('dimStart')) ? store('dimStart') : String(DIM.startHour),
    dimEnd: DIM_ENDS.includes(store('dimEnd')) ? store('dimEnd') : String(DIM.endHour),
    // Dim now: dim the screen right away, whatever the time (stays on until it's switched off)
    dimNow: store('dimNow') === 'on'
};
// Engineer's menu previews: not saved, gone after a restart
const preview = { storm: false, theme: '', fx: 'AUTO' };
const START_TIME = Date.now();
// Iowa Environmental Mesonet radar map, centered on the current location (US NEXRAD coverage)
function radarUrl() {
    const box = [LOC.lon - 0.75, LOC.lat - 0.55, LOC.lon + 0.75, LOC.lat + 0.55].map(v => v.toFixed(3)).join(',');
    return 'https://mesonet.agron.iastate.edu/GIS/radmap.php?width=720&height=620&bbox=' + box +
        '&layers%5B%5D=nexrad&layers%5B%5D=uscounties&layers%5B%5D=places&ts=';
}

const SONGS = [
    // Plain audio (tools/make_videos.ps1); the Roku plays video copies of the same songs
    { src: 'music1.m4a', name: 'OVERNIGHT FORECAST (1996)' },
    { src: 'music2.m4a', name: 'SLIGHT SHOWERS (1994)' },
    { src: 'music3.m4a', name: 'RADAR ROOM' },
    { src: 'music4.m4a', name: 'THE ROOM BEHIND THE RADAR ROOM' },
    { src: 'music5.m4a', name: 'PIXEL PRESSURE SYSTEM', arcade: true }   // Arcade Mode's chiptune
];
// Play/Pause cycles: all songs (taking turns) > Retro Radio > off > song 1 > ... > song 4 (5 in Arcade Mode) > ...
// (A saved choice of a removed song falls back to all songs, or off on the phone.)
function musicModes() {
    return ['all', 'radio', 'off'].concat(SONGS.map((s, i) => String(i + 1)).filter((k, i) => settings.arcade || !SONGS[i].arcade));
}

const WHITE = '#ffffff', YELLOW = '#ffe14a', CYAN = '#7fe3ff', RED = '#ff5a4a', GREEN = '#5be37d';
const DEG = '°';
const NL = '\n';

const PAGE_DEFS = {
    alert: { title: 'WEATHER ALERT', secs: 15 },
    current: { title: 'CURRENT CONDITIONS', secs: 10 },
    regional: { title: 'REGIONAL OBSERVATIONS', secs: 12 },
    hourly: { title: 'HOURLY FORECAST', secs: 10 },
    radar: { title: DEVICE_LOCATION ? 'LOCAL RADAR' : 'SANTA ROSA COUNTY RADAR', secs: 16 },
    hires: { title: 'HI-RES RADAR', secs: 16 },
    satellite: { title: 'GOES-EAST SATELLITE', secs: 14 },
    watervapor: { title: 'WATER VAPOR', secs: 14 },
    tropical: { title: 'TROPICAL UPDATE', secs: 14 },
    beach: { title: 'BEACH & MARINE', secs: 12 },
    tides: { title: 'PENSACOLA BAY TIDES', secs: 12 },
    scores: { title: 'HIGH SCORES', secs: 14 },
    zone: { title: 'LOCAL FORECAST', secs: 10 },
    extended: { title: 'EXTENDED FORECAST', secs: 10 },
    drone: { title: 'PART 107 FLIGHT CONDITIONS', secs: 15 },
    almanac: { title: 'ALMANAC', secs: 10 }
};
const ALL_PAGES = ['current', 'regional', 'hourly', 'radar', 'hires', 'satellite', 'watervapor', 'tropical', 'beach', 'tides', 'zone', 'extended', 'drone', 'almanac'];
// Pages that only make sense around Milton and the Pensacola / Navarre beaches
// (Regional Observations shows everywhere: away from here it finds its own nearby towns)
const LOCAL_PAGES = ['beach', 'tides'];

function nearHome() {
    return distanceMi(LOC.lat, LOC.lon, PENSACOLA_BEACH.lat, PENSACOLA_BEACH.lon) <= BEACH_RANGE_MI;
}

// Atlantic hurricanes: the tropical page, the hurricane-season countdown and the tropical ticker lines
// only show within HURRICANE_RANGE_MI of the Gulf or Atlantic coast (or Puerto Rico and the Virgin Islands).
// Elsewhere the header counts down to the next season of the year instead.
const HURRICANE_RANGE_MI = 200;
const ATLANTIC_COAST = [
    [25.9, -97.2], [27.8, -97.4], [28.4, -96.4], [29.3, -94.8], [29.8, -93.3], [29.5, -91.5], [29.2, -90.0], [30.4, -88.9],
    [30.4, -88.0], [30.4, -87.2], [30.2, -85.7], [29.7, -85.0], [29.1, -83.0], [27.8, -82.6], [26.1, -81.8], [24.6, -81.8],
    [25.8, -80.1], [26.7, -80.0], [28.4, -80.6], [30.3, -81.4], [32.0, -80.9], [32.8, -79.9], [33.7, -78.9], [34.2, -77.9],
    [35.2, -75.5], [36.9, -76.0], [38.3, -75.1], [39.4, -74.4], [40.6, -74.0], [41.1, -71.9], [41.7, -70.0], [42.4, -71.0],
    [43.7, -70.2], [44.4, -68.2], [44.9, -67.0], [18.5, -66.1], [18.0, -66.6], [18.3, -64.9]
];
function nearAtlantic() {
    return ATLANTIC_COAST.some(([lat, lon]) => distanceMi(LOC.lat, LOC.lon, lat, lon) <= HURRICANE_RANGE_MI);
}

// At Milton itself: the fixed METAR stations and the Santa Rosa County radar title only fit there
function atHome() {
    return distanceMi(LOC.lat, LOC.lon, HOME.lat, HOME.lon) < 5;
}

// Page rotation for the current location, without pages hidden in the engineer's menu;
// Arcade Mode adds the High Scores page. Storm mode shows mostly the alert and radar.
function baseOrder() {
    const near = nearHome();
    const all = settings.arcade ? ALL_PAGES.concat('scores') : ALL_PAGES;
    // At night (screen dimmed) the radar and satellite pages sit out, saving their downloads; storm mode brings them back
    const night = isNight();
    const hurricanes = nearAtlantic();
    const list = all.filter(k => (near || !LOCAL_PAGES.includes(k)) && (hurricanes || k !== 'tropical') && (radarSite || k !== 'hires') &&
        !settings.hidden.has(k) && !(night && MAP_PAGES.includes(k)));
    return list.length ? list : ['current'];
}

const MAP_PAGES = ['radar', 'hires', 'satellite', 'watervapor'];

// Storm mode: the close-up radar takes a turn when the nearest radar site is known
function stormOrder() {
    return ['alert', 'radar', 'current', 'alert', radarSite ? 'hires' : 'radar', 'satellite', 'alert', 'radar', 'hourly'];
}

// Desktop preview only: ?wx=95 (weather code), ?storm=1 (fake warning), ?date=2026-12-24 (holiday theme)
const TEST = window.Android ? new URLSearchParams('') : new URLSearchParams(location.search);
function today() { return TEST.get('date') ? new Date(TEST.get('date') + 'T12:00:00') : localTime(); }

// The location's own time. Open-Meteo gives the location's UTC offset with each forecast; this returns a
// Date whose getHours(), getDate() and so on read in that time zone, so a Shield left on Central time
// still shows Missoula's clock when it's set to Missoula. Before the first forecast, the device's time.
// Only for showing and comparing times of day: timestamps (Date.now(), getTime()) stay real.
function localTime(d = new Date()) {
    if (!data || data.utcOffset == null) return d;
    return new Date(d.getTime() + data.utcOffset * 1000 + d.getTimezoneOffset() * 60000);
}

// ---------- small helpers ----------

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = msg => { if (window.Android) Android.log(msg); else console.log(msg); };

function store(key, value) {
    try {
        if (value === undefined) return localStorage.getItem(key) || '';
        localStorage.setItem(key, value);
    } catch (e) { return ''; }
}

// A shadowed text label at stage coordinates, like the Roku ShadowLabel
function label(parent, x, y, size, color, width, align) {
    const d = document.createElement('div');
    d.className = 'abs sh';
    d.style.left = x + 'px';
    d.style.top = y + 'px';
    d.style.fontSize = size + 'px';
    d.style.color = color;
    d.style.setProperty('--o', (Math.floor(size / 16) + 2) + 'px');
    if (width) { d.style.width = width + 'px'; d.classList.add('clip'); }
    if (align) d.style.textAlign = align;
    parent.appendChild(d);
    return d;
}

function wrap(d, height, maxLines) {
    d.classList.add('wrap');
    d.style.height = height + 'px';
    if (maxLines) { d.classList.add('lines'); d.style.webkitLineClamp = maxLines; }
    return d;
}

function image(parent, x, y, w, h) {
    const i = document.createElement('img');
    i.className = 'abs';
    Object.assign(i.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    parent.appendChild(i);
    return i;
}

function box(parent, x, y, w, h, color) {
    const b = document.createElement('div');
    b.className = 'abs';
    Object.assign(b.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', background: color });
    parent.appendChild(b);
    return b;
}

function page() {
    const g = document.createElement('div');
    g.className = 'page';
    $('pages').appendChild(g);
    return g;
}

// ---------- network (through MainActivity when on the TV) ----------

let fetchSeq = 0;
const pending = {};

window.onFetch = (id, code, body) => {
    const resolve = pending[id];
    delete pending[id];
    if (resolve) resolve({ code, body });
};

function httpGet(url) {
    return new Promise(resolve => {
        if (window.Android) {
            const id = 'f' + (++fetchSeq);
            pending[id] = resolve;
            Android.fetch(id, url);
        } else {
            // Desktop preview (tools/preview_shield.js) fetches through its local proxy
            const viaProxy = location.hostname === 'localhost' ? '/proxy?url=' + encodeURIComponent(url) : url;
            fetch(viaProxy).then(r => r.text().then(t => resolve({ code: r.status, body: t })))
                .catch(() => resolve({ code: 0, body: '' }));
        }
    });
}

// Up to 3 tries; failures are logged (adb logcat -s RetroWeather)
async function get(url) {
    for (let attempt = 1; attempt <= 3; attempt++) {
        const r = await httpGet(url);
        if (r.code === 200) return r.body;
        log(`try ${attempt} ${url} -> ${r.code}`);
        await sleep(2000);
    }
    return '';
}

async function getJson(url) {
    try {
        const t = await get(url);
        return t ? JSON.parse(t) : null;
    } catch (e) { return null; }
}

// ---------- data ----------

async function fetchAll(force) {
    let om = `https://api.open-meteo.com/v1/forecast?latitude=${LOC.lat}&longitude=${LOC.lon}`;
    om += '&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,is_day,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,wind_speed_120m,wind_direction_120m,pressure_msl,visibility,uv_index';
    om += '&hourly=temperature_2m,weather_code,precipitation_probability,is_day&forecast_hours=12';
    om += '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,uv_index_max';
    om += '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto&forecast_days=6';

    // Extras are optional: if one fails, its page shows "--" instead. Each is fetched only as often as
    // it really changes (SOURCE_EVERY); a skipped one comes back undefined and the last copy is kept.
    const near = nearHome();
    const extras = {
        metar: getMetar, kp: getKp, aqi: getAqi, marine: near ? getMarine : null, surf: near ? getSurf : null, tropical: nearAtlantic() ? getTropical : null, tfrs: getTfrs,
        regional: getRegional, tides: near ? getTides : null, history: settings.arcade ? getHistory : null
    };
    const keys = Object.keys(extras).filter(k => extras[k] && (force || sourceDue(k)));
    const [data, alerts, site, ...vals] = await Promise.all([getJson(om), getAlerts(), nearestRadar()].concat(keys.map(k => extras[k]())));
    radarSite = site;
    const got = {};
    keys.forEach((k, i) => { got[k] = vals[i]; });
    if (got.marine && !Object.keys(got.marine).length) got.marine = null;
    // For the engineer's menu: which sources answered, and when
    const now = new Date();
    const checked = Object.assign({ weather: data && data.current, alerts }, got);
    for (const k of Object.keys(checked)) {
        const prev = srcStatus[k] || {};
        srcStatus[k] = { ok: checked[k] != null, at: checked[k] != null ? now : prev.at };
        // A source that failed is tried again next time
        if (checked[k] != null) lastFetch[k] = { at: now.getTime(), day: now.toDateString(), lat: LOC.lat, lon: LOC.lon };
    }
    if (!data || !data.current || !data.daily) throw new Error('WEATHER SERVICE UNAVAILABLE');
    return Object.assign({ loc: Object.assign({}, LOC), utcOffset: data.utc_offset_seconds, current: data.current, daily: data.daily, hourly: data.hourly, alerts }, got);
}

// How often each extra source is fetched, in minutes ('day' = once a day). Current conditions,
// forecast and alerts are fetched every time (10 minutes, or 2 in storm mode).
const SOURCE_EVERY = { metar: 10, regional: 20, kp: 30, aqi: 30, marine: 30, tropical: 30, surf: 60, tfrs: 60, tides: 'day', history: 'day' };
const lastFetch = {};

function sourceDue(key) {
    const f = lastFetch[key];
    if (!f) return true;
    if (distanceMi(f.lat, f.lon, LOC.lat, LOC.lon) > 5) return true;   // the phone moved
    if (stormMode && (key === 'metar' || key === 'tfrs')) return Date.now() - f.at >= 10 * 60000;
    const every = SOURCE_EVERY[key];
    if (every === 'day') return f.day !== new Date().toDateString();
    return Date.now() - f.at >= every * 60000 - 30000;   // a little slack so a 10-minute source isn't skipped by seconds
}

const srcStatus = {};
let historyCache = null;   // { day: 'YYYY-MM-DD', loc, scores }

// The year's records so far, from Open-Meteo's historical archive (fetched once a day)
async function getHistory() {
    const n = localTime();
    const day = n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
    if (historyCache && historyCache.day === day && distanceMi(historyCache.lat, historyCache.lon, LOC.lat, LOC.lon) < 5) return historyCache.scores;
    const yest = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
    const end = yest.getFullYear() + '-' + pad2(yest.getMonth() + 1) + '-' + pad2(yest.getDate());
    const j = await getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${LOC.lat}&longitude=${LOC.lon}&start_date=${n.getFullYear()}-01-01&end_date=${end}` +
        '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto');
    if (!j || !j.daily || !j.daily.time) return historyCache ? historyCache.scores : null;
    const d = j.daily;
    const top = (key, highest) => d.time.map((t, i) => ({ t, v: d[key][i] })).filter(x => x.v != null)
        .sort((a, b) => highest ? b.v - a.v : a.v - b.v).slice(0, 5);
    const scores = {
        year: n.getFullYear(),
        hot: top('temperature_2m_max', true), cold: top('temperature_2m_min', false),
        wet: top('precipitation_sum', true), wind: top('wind_gusts_10m_max', true)
    };
    historyCache = { day, lat: LOC.lat, lon: LOC.lon, scores };
    return scores;
}

// Current conditions in the nearby towns, one Open-Meteo request for all of them.
// Around Milton: the fixed REGION list. Elsewhere: this town plus the nearest METAR airports' towns.
async function getRegional() {
    const towns = nearHome() ? REGION : await nearbyTowns();
    if (!towns || !towns.length) return null;
    const lat = towns.map(c => c[1]).join(','), lon = towns.map(c => c[2]).join(',');
    const j = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`);
    // One place comes back as an object, several as a list
    const list = Array.isArray(j) ? j : j ? [j] : [];
    if (list.length !== towns.length) return null;
    return towns.map((c, i) => Object.assign({ name: c[0] }, list[i].current || {}));
}

// Up to 9 towns: this one, then the towns of the closest reporting airports within about 120 miles,
// at least 12 miles apart. Airport names lose their "Intl", "Rgnl" and so on ("Missoula Intl, MT, US"
// becomes MISSOULA). Kept until the location changes.
let townsCache = null;
async function nearbyTowns() {
    if (townsCache && distanceMi(townsCache.lat, townsCache.lon, LOC.lat, LOC.lon) < 5) return townsCache.towns;
    const towns = [[LOC.city.toUpperCase(), LOC.lat, LOC.lon]];
    const box = [LOC.lat - 1.7, LOC.lon - 2.2, LOC.lat + 1.7, LOC.lon + 2.2].map(v => v.toFixed(2)).join(',');
    const j = await getJson(`https://aviationweather.gov/api/data/metar?bbox=${box}&format=json`);
    if (!Array.isArray(j)) return towns;   // try the airports again next time
    const d = s => distanceMi(LOC.lat, LOC.lon, s.lat, s.lon);
    const stations = j.filter(s => s.lat != null && s.lon != null && d(s) <= 120).sort((a, b) => d(a) - d(b));
    for (const s of stations) {
        if (towns.length >= REGION.length) break;
        const name = townName(s);
        if (!name || towns.some(t => t[0] === name || distanceMi(t[1], t[2], s.lat, s.lon) < 12)) continue;
        towns.push([name, s.lat, s.lon]);
    }
    townsCache = { lat: LOC.lat, lon: LOC.lon, towns };
    return towns;
}

const AIRPORT_WORDS = /\b(INTL|INTERNATIONAL|RGNL|REGIONAL|MUNI|MUNICIPAL|ARPT|AIRPORT|AIRPARK|AIR PARK|FLD|FIELD|CO|CNTY|COUNTY|MEML|MEMORIAL|NAS|AFB|ARMY|AAF|HELIPORT|EXEC|EXECUTIVE|INDUSTRIAL|AIRFIELD)\b\.?/g;
function townName(s) {
    let n = String(s.name || '').split(',')[0].split('/')[0].toUpperCase();
    n = n.replace(AIRPORT_WORDS, '').replace(/\s+/g, ' ').trim();
    return n || String(s.icaoId || '');
}

// High and low tides for two days, and the hourly water level for today (feet above MLLW)
async function getTides() {
    const n = new Date();
    const day = n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate());
    const base = `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=RetroWeather&datum=MLLW&station=${TIDE_STATION.id}&time_zone=lst_ldt&units=english&format=json&begin_date=${day}`;
    const [hilo, hourly] = await Promise.all([getJson(base + '&range=96&interval=hilo'), getJson(base + '&range=24&interval=h')]);
    if (!hilo || !hilo.predictions || !hourly || !hourly.predictions) return null;
    return {
        events: hilo.predictions.map(p => ({ t: p.t, v: parseFloat(p.v), type: p.type })),
        levels: hourly.predictions.map(p => parseFloat(p.v))
    };
}

// FAA temporary flight restrictions near here: shapes from the TFR map service, dates from each NOTAM
async function getTfrs() {
    // Only restrictions near here (a bounding box, about 55 miles each way), not the whole country
    const bbox = [LOC.lon - 0.95, LOC.lat - 0.8, LOC.lon + 0.95, LOC.lat + 0.8].map(v => v.toFixed(3)).join(',') + ',EPSG:4326';
    const j = await getJson('https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&outputFormat=application/json&bbox=' + bbox);
    if (!j || !Array.isArray(j.features)) return null;
    const near = [];
    for (const f of j.features) {
        const p = f.properties || {};
        const d = shapeDistanceMi(f.geometry, LOC.lat, LOC.lon);
        if (d == null || d > TFR_RANGE_MI) continue;
        const id = String(p.NOTAM_KEY || '').split('-')[0];   // e.g. 6/7075
        // "SANTA ROSA ISLAND, FL, Monday, November 16, ..." -> "SANTA ROSA ISLAND, FL"
        const place = String(p.TITLE || '').split(',').slice(0, 2).join(',').toUpperCase().trim();
        near.push({ id, place, type: String(p.LEGAL || '').toUpperCase(), dist: d, center: shapeCenter(f.geometry) });
    }
    // Effective and expiry times (UTC) from each nearby NOTAM; at most 6 lookups
    await Promise.all(near.slice(0, 6).map(async t => {
        const xml = await get('https://tfr.faa.gov/download/detail_' + t.id.replace('/', '_') + '.xml');
        const eff = xml.match(/<dateEffective>([^<]+)</), exp = xml.match(/<dateExpire>([^<]+)</);
        t.start = eff ? Date.parse(eff[1] + 'Z') : null;
        t.end = exp ? Date.parse(exp[1] + 'Z') : null;
    }));
    const now = Date.now();
    // Drop ones already over; soonest first
    return near.filter(t => !t.end || t.end > now).sort((a, b) => (a.start || 0) - (b.start || 0));
}

// Miles from a point to a TFR shape (0 when inside it)
function shapeDistanceMi(geom, lat, lon) {
    if (!geom || !geom.coordinates) return null;
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
    let best = null;
    for (const poly of polys) {
        const ring = poly[0] || [];
        let inside = false;
        for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
            const [xi, yi] = ring[i], [xk, yk] = ring[k];
            if ((yi > lat) !== (yk > lat) && lon < (xk - xi) * (lat - yi) / (yk - yi) + xi) inside = !inside;
            const d = distanceMi(lat, lon, yi, xi);
            if (best == null || d < best) best = d;
        }
        if (inside) return 0;
    }
    return best;
}

function shapeCenter(geom) {
    const ring = (geom.type === 'MultiPolygon' ? geom.coordinates[0][0] : geom.coordinates[0]) || [];
    let la = 0, lo = 0;
    ring.forEach(([x, y]) => { lo += x; la += y; });
    return ring.length ? { lat: la / ring.length, lon: lo / ring.length } : null;
}

// Active National Weather Service alerts for this exact point (the API takes at most 4 decimals)
async function getAlerts() {
    const j = await getJson(`https://api.weather.gov/alerts/active?point=${LOC.lat.toFixed(4)},${LOC.lon.toFixed(4)}`);
    if (!j) return null;
    return (j.features || []).map(f => f.properties || {}).map(p => ({
        id: p.id || '', event: p.event || '', severity: p.severity || '', headline: p.headline || '',
        desc: p.description || '', expires: p.ends || p.expires || ''
    }));
}

// Latest METAR from the nearest reporting airport
async function getMetar() {
    if (DEVICE_LOCATION || !atHome()) {
        // Every station within roughly 50 miles, then the closest one
        const box = [LOC.lat - 0.7, LOC.lon - 0.9, LOC.lat + 0.7, LOC.lon + 0.9].map(v => v.toFixed(2)).join(',');
        const near = await getJson(`https://aviationweather.gov/api/data/metar?bbox=${box}&format=json`);
        if (!Array.isArray(near) || !near.length) return null;
        const d = s => distanceMi(LOC.lat, LOC.lon, s.lat, s.lon);
        return near.filter(s => s.lat != null && s.lon != null).sort((a, b) => d(a) - d(b))[0] || null;
    }
    const j = await getJson(`https://aviationweather.gov/api/data/metar?ids=${METAR_IDS.join(',')}&format=json`);
    if (!Array.isArray(j) || !j.length) return null;
    for (const id of METAR_IDS) {
        const s = j.find(x => x.icaoId === id);
        if (s) return s;
    }
    return j[0];
}

// Planetary K-index from NOAA SWPC (geomagnetic activity, affects GPS)
async function getKp() {
    const j = await getJson('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
    if (!Array.isArray(j) || !j.length) return null;
    const row = j[j.length - 1];
    if (Array.isArray(row)) return Number(row[1]);
    return row.Kp;
}

// US AQI from Open-Meteo (pollen data there covers Europe only)
async function getAqi() {
    const j = await getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${LOC.lat}&longitude=${LOC.lon}&current=us_aqi&timezone=auto`);
    return j && j.current ? j.current.us_aqi : null;
}

// Waves and water temperature at the two nearest Gulf beaches
async function getMarine() {
    const out = {};
    await Promise.all(Object.keys(BEACHES).map(async key => {
        const [lat, lon] = BEACHES[key];
        const j = await getJson(`https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&current=wave_height,wave_period,sea_surface_temperature&length_unit=imperial&temperature_unit=fahrenheit&timezone=auto`);
        if (j) out[key] = j.current;
    }));
    return out;
}

// NWS Mobile surf zone forecast for the Escambia / Santa Rosa / Okaloosa beaches
async function getSurf() {
    const list = await getJson('https://api.weather.gov/products/types/SRF/locations/MOB');
    const graph = list && list['@graph'];
    if (!graph || !graph.length) return null;
    const newest = graph[0];
    // Off season or stale: only use a forecast from the last 36 hours
    if (Date.now() - Date.parse(newest.issuanceTime) > 36 * 3600 * 1000) return { stale: true };
    const prod = await getJson('https://api.weather.gov/products/' + newest.id);
    const text = (prod && prod.productText) || '';
    const start = text.toUpperCase().indexOf('SANTA ROSA COASTAL');
    if (start < 0) return null;
    let finish = text.indexOf('$$', start);
    if (finish < 0) finish = text.length;
    const seg = text.substring(start, finish);
    return {
        stale: false,
        period: srfField(seg, /\n\.([A-Z ]+)\.\.\./),
        rip: srfField(seg, /Rip Current Risk\*?\.+\s*([A-Za-z ]+)/i),
        surf: srfField(seg, /Surf Height\.+\s*([^\n]+)/i),
        tidePcola: srfField(seg, /Pensacola Pass\.+\s*([^\n]+)/i),
        tideNavarre: srfField(seg, /Navarre Beach\.+\s*([^\n]+)/i)
    };
}

function srfField(text, re) {
    const m = text.match(re);
    if (!m) return '';
    let v = m[1].trim().toUpperCase();
    if (v.endsWith('.')) v = v.slice(0, -1);
    return v.replace(/ FEET \(MLLW\)/g, ' FT');
}

// Active Atlantic storms and the National Hurricane Center 7-day outlook
async function getTropical() {
    const out = { storms: [], outlook: [], noneExpected: false };
    const j = await getJson('https://www.nhc.noaa.gov/CurrentStorms.json');
    if (j && j.activeStorms) out.storms = j.activeStorms.filter(s => (s.id || '').toLowerCase().startsWith('al'));
    const rss = await get('https://www.nhc.noaa.gov/xml/TWOAT.xml');
    const a = rss.indexOf('<![CDATA[');
    const b = rss.indexOf(']]>', a + 1);
    if (a >= 0 && b > a) {
        const body = rss.substring(a + 9, b).replace(/<br\s*\/?>/gi, '\n');
        if (/formation is not expected/i.test(body)) out.noneExpected = true;
        let current = null;
        for (const raw of body.split('\n')) {
            const line = raw.trim();
            if (line.endsWith(':') && line.length < 70 && !line.startsWith('For the')) {
                current = { area: line.slice(0, -1).toUpperCase(), two: '', seven: '' };
                out.outlook.push(current);
            } else if (current) {
                const c48 = line.match(/through 48 hours\.\.\.([a-z]+)\.\.\.(.+) percent/i);
                const c7 = line.match(/through 7 days\.\.\.([a-z]+)\.\.\.(.+) percent/i);
                if (c48) current.two = (c48[1] + ' ' + c48[2] + '%').toUpperCase();
                if (c7) current.seven = (c7[1] + ' ' + c7[2] + '%').toUpperCase();
            }
        }
    }
    return out;
}

// ---------- page layouts (same coordinates as the Roku version) ----------

const ui = {};
const groups = {};

function buildAlert() {
    const g = page();
    ui.alEvent = label(g, 40, 0, 80, RED, 1600, 'center');
    ui.alHead = wrap(label(g, 60, 110, 40, YELLOW, 1560), 110, 2);
    ui.alDesc = wrap(label(g, 60, 235, 34, WHITE, 1560), 290, 7);
    ui.alExp = label(g, 60, 545, 36, CYAN, 1560);
    return g;
}

function buildCurrent() {
    const g = page();
    ui.curIcon = image(g, 90, 10, 320, 320);
    ui.curTemp = label(g, 440, -20, 200, WHITE);
    ui.curCond = label(g, 450, 230, 52, YELLOW, 600);
    ui.curFeels = label(g, 450, 300, 40, CYAN, 600);
    ui.curUpdated = label(g, 90, 420, 34, CYAN, 900);
    const names = ['HUMIDITY', 'DEWPOINT', 'PRESSURE', 'WIND', 'VISIBILITY', 'AIR QUALITY'];
    ui.curVals = names.map((n, i) => {
        label(g, 1040, 12 + i * 80, 40, CYAN, 320).textContent = n;
        return label(g, 1370, 10 + i * 80, 44, WHITE, 300);
    });
    return g;
}

// Classic "regional observations" list: town, sky, temperature, conditions, wind
function buildRegional() {
    const g = page();
    ui.reg = REGION.map((c, i) => {
        const y = i * 68;
        return {
            name: label(g, 60, y, 40, YELLOW, 560),
            icon: image(g, 650, y - 6, 62, 62),
            temp: label(g, 740, y, 44, WHITE, 180, 'right'),
            cond: label(g, 980, y, 40, WHITE, 420),
            wind: label(g, 1400, y, 40, CYAN, 260)
        };
    });
    return g;
}

// Looping satellite pictures, laid out like the radar page
function buildSatellite() {
    const g = page();
    box(g, 22, -8, 736, 636, '#000');
    ui.satStatus = label(g, 30, 290, 40, WHITE, 720, 'center');
    ui.satFrames = [];
    for (let i = 0; i < SAT_FRAMES; i++) {
        const f = image(g, 30, 0, 720, 620);
        f.style.visibility = 'hidden';
        ui.satFrames.push(f);
    }
    box(g, 30 + 360 - 12, 310 - 3, 24, 6, YELLOW);
    box(g, 30 + 360 - 3, 310 - 12, 6, 24, YELLOW);
    ui.satHead = label(g, 800, 10, 46, YELLOW, 840);
    ui.satKind = label(g, 800, 75, 38, WHITE, 840);
    ui.satFrameLbl = label(g, 800, 130, 38, WHITE, 840);
    ui.satText = wrap(label(g, 800, 210, 34, CYAN, 840), 300);
    label(g, 800, 570, 26, CYAN, 840).textContent = 'IMAGES: NOAA GOES-19 VIA IOWA ENVIRONMENTAL MESONET';
    return g;
}

// Next high and low tides, and today's water level curve
function buildTides() {
    const g = page();
    label(g, 60, 0, 46, YELLOW, 700).textContent = 'NEXT TIDES';
    ui.tideRows = [0, 1, 2, 3].map(i => {
        const y = 80 + i * 78;
        return { kind: label(g, 60, y, 42, WHITE, 180), time: label(g, 240, y, 42, WHITE, 330), ht: label(g, 570, y, 42, CYAN, 200, 'right') };
    });
    ui.tideNow = label(g, 60, 420, 40, WHITE, 720);
    label(g, 60, 575, 26, CYAN, 760).textContent = 'NOAA STATION ' + TIDE_STATION.id + ' ' + TIDE_STATION.name + ' - FEET ABOVE MLLW';
    box(g, 840, 0, 780, 520, 'rgba(0,0,30,.55)');
    label(g, 840, 8, 32, YELLOW, 780, 'center').textContent = 'TODAY';
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'abs');
    Object.assign(svg.style, { left: '860px', top: '60px', width: '740px', height: '400px', overflow: 'visible' });
    svg.setAttribute('viewBox', '0 0 740 400');
    ui.tideArea = document.createElementNS(ns, 'path');
    ui.tideArea.setAttribute('fill', 'rgba(60,140,255,.45)');
    ui.tideLine = document.createElementNS(ns, 'polyline');
    ui.tideLine.setAttribute('fill', 'none');
    ui.tideLine.setAttribute('stroke', CYAN);
    ui.tideLine.setAttribute('stroke-width', '5');
    ui.tideNowLine = document.createElementNS(ns, 'line');
    ui.tideNowLine.setAttribute('stroke', YELLOW);
    ui.tideNowLine.setAttribute('stroke-width', '4');
    ui.tideNowLine.setAttribute('y1', '0');
    ui.tideNowLine.setAttribute('y2', '400');
    svg.append(ui.tideArea, ui.tideLine, ui.tideNowLine);
    g.appendChild(svg);
    ['12A', '6A', '12P', '6P', '12A'].forEach((t, i) => { label(g, 860 + i * 185 - 50, 470, 28, CYAN, 100, 'center').textContent = t; });
    return g;
}

// Arcade-style high-score tables for the year's weather records
function buildScores() {
    const g = page();
    ui.scoreHead = label(g, 0, -4, 44, YELLOW, 1680, 'center');
    const boxes = [['hot', 'HOTTEST', RED], ['cold', 'COLDEST', CYAN], ['wet', 'WETTEST', GREEN], ['wind', 'WINDIEST', WHITE]];
    ui.scores = {};
    boxes.forEach(([key, name, color], b) => {
        const x = 60 + (b % 2) * 820, y = 70 + Math.floor(b / 2) * 285;
        box(g, x, y, 740, 265, 'rgba(0,0,0,.45)');
        label(g, x, y + 8, 38, color, 740, 'center').textContent = name;
        ui.scores[key] = [0, 1, 2, 3, 4].map(i => ({
            rank: label(g, x + 60, y + 56 + i * 41, 34, i === 0 ? YELLOW : WHITE, 120),
            who: label(g, x + 210, y + 56 + i * 41, 34, i === 0 ? YELLOW : WHITE, 200),
            score: label(g, x + 420, y + 56 + i * 41, 34, i === 0 ? YELLOW : CYAN, 260, 'right')
        }));
    });
    return g;
}

function renderScores(r) {
    const s = r.history;
    ui.scoreHead.textContent = 'WEATHER CHAMPIONS OF ' + (s ? s.year : localTime().getFullYear());
    const fmt = { hot: v => fmtNum(v) + DEG, cold: v => fmtNum(v) + DEG, wet: v => v.toFixed(2) + ' IN', wind: v => fmtNum(v) + ' MPH' };
    for (const key of Object.keys(ui.scores)) {
        const list = s ? s[key] : [];
        ui.scores[key].forEach((row, i) => {
            const e = list[i];
            row.rank.textContent = ['1ST', '2ND', '3RD', '4TH', '5TH'][i];
            // The month is the "player's initials"
            // Month and day, e.g. "AUG 18"
            row.who.textContent = e ? new Date(e.t + 'T12:00:00').toLocaleDateString('en-US', { month: 'short' }).toUpperCase() + ' ' + Number(e.t.substr(8, 2)) : '---';
            row.score.textContent = e ? fmt[key](e.v) : (s ? '---' : 'NO DATA');
        });
    }
}

function buildHourly() {
    const g = page();
    ui.hr = [];
    for (let i = 0; i < 12; i++) {
        const x = 25 + (i % 6) * 275, y = Math.floor(i / 6) * 315;
        ui.hr.push({
            time: label(g, x, y, 40, YELLOW, 260, 'center'),
            icon: image(g, x + 75, y + 52, 110, 110),
            temp: label(g, x, y + 168, 54, WHITE, 260, 'center'),
            rain: label(g, x, y + 238, 34, CYAN, 260, 'center')
        });
    }
    return g;
}

function buildRadar() {
    const g = page();
    box(g, 22, -8, 736, 636, '#000');
    ui.radarStatus = label(g, 30, 290, 40, WHITE, 720, 'center');
    ui.radarStatus.textContent = 'LOADING RADAR...';
    ui.radarFrames = [];
    for (let i = 0; i < RADAR_FRAMES; i++) {
        const f = image(g, 30, 0, 720, 620);
        f.style.visibility = 'hidden';
        ui.radarFrames.push(f);
    }
    // Location marker: the map is centered on the current location
    box(g, 30 + 360 - 14, 310 - 3, 28, 6, YELLOW);
    box(g, 30 + 360 - 3, 310 - 14, 6, 28, YELLOW);
    ui.radarMarker = label(g, 30 + 360 + 18, 310 - 20, 30, YELLOW);
    label(g, 800, 10, 46, YELLOW, 840).textContent = 'NEXRAD DOPPLER RADAR';
    ui.radarFrameLbl = label(g, 800, 75, 38, WHITE, 840);
    wrap(label(g, 800, 150, 34, CYAN, 840), 300).textContent =
        'LAST 45 MINUTES, LOOPING.' + NL + NL + 'GREEN = LIGHT RAIN' + NL + 'YELLOW = MODERATE RAIN' + NL + 'RED = HEAVY RAIN / STORMS' + NL + 'PINK / PURPLE = HAIL';
    ui.radarRain = label(g, 800, 470, 40, WHITE, 840);
    label(g, 800, 570, 26, CYAN, 840).textContent = 'MAP: IOWA ENVIRONMENTAL MESONET';
    return g;
}

function buildTropical() {
    const g = page();
    // NHC's 7-day outlook map is 900x679: shown at 795x600 (same shape) so it sits inside the panel's border
    box(g, 16, 0, 803, 608, '#000');
    ui.tropMap = image(g, 20, 4, 795, 600);
    label(g, 900, 0, 46, YELLOW, 760).textContent = 'ATLANTIC BASIN';
    ui.tropStorms = wrap(label(g, 900, 70, 36, WHITE, 760), 290, 7);
    ui.tropOutlook = wrap(label(g, 900, 380, 32, CYAN, 760), 190, 5);
    ui.tropSeason = label(g, 900, 590, 28, YELLOW, 760);
    return g;
}

function buildBeach() {
    const g = page();
    label(g, 600, 0, 44, YELLOW, 500, 'center').textContent = 'PENSACOLA BEACH';
    label(g, 1120, 0, 44, YELLOW, 500, 'center').textContent = 'NAVARRE BEACH';
    const names = ['WAVES', 'WATER TEMP', 'RIP CURRENT RISK', 'SURF (NWS)', 'UV INDEX', 'NEXT TIDE'];
    ui.beachVals = names.map((n, i) => {
        const y = 90 + i * 78;
        label(g, 60, y, 40, CYAN, 540).textContent = n;
        return [label(g, 600, y, 40, WHITE, 500, 'center'), label(g, 1120, y, 40, WHITE, 500, 'center')];
    });
    // Rip current, surf and UV come from one NWS forecast covering both beaches
    ui.beachShared = [2, 3, 4].map(i => label(g, 600, 90 + i * 78, 40, WHITE, 1020, 'center'));
    ui.beachNote = label(g, 60, 575, 28, CYAN, 1560);
    return g;
}

function buildZone() {
    const g = page();
    ui.zoneText = [0, 1, 2].map(i => wrap(label(g, 100, 10 + i * 195, 46, WHITE, 1480), 180));
    return g;
}

function buildExtended() {
    const g = page();
    ui.ext = [];
    for (let i = 0; i < 5; i++) {
        const x = 30 + i * 326;
        ui.ext.push({
            day: label(g, x, 0, 52, YELLOW, 310, 'center'),
            icon: image(g, x + 75, 75, 160, 160),
            desc: wrap(label(g, x, 255, 34, WHITE, 310, 'center'), 90),
            hi: label(g, x, 360, 64, WHITE, 310, 'center'),
            lo: label(g, x, 450, 44, CYAN, 310, 'center')
        });
    }
    return g;
}

function buildDrone() {
    const g = page();
    box(g, 32, 2, 536, 186, '#000');
    ui.dBox = box(g, 40, 10, 520, 170, '#1e9e3a');
    label(g, 40, 20, 34, WHITE, 520, 'center').textContent = 'FLIGHT STATUS';
    ui.dVerdict = label(g, 40, 62, 90, WHITE, 520, 'center');
    ui.dReasons = wrap(label(g, 40, 210, 32, WHITE, 560), 300, 8);
    const names = ['FLIGHT CATEGORY', 'CEILING', 'LOWEST CLOUDS', 'VISIBILITY', 'SURFACE WIND', 'WIND AT 400 FT', 'KP INDEX (GPS)', 'CIVIL TWILIGHT', 'TFRS (' + TFR_RANGE_MI + ' MI)'];
    ui.dVals = names.map((n, i) => {
        label(g, 640, 6 + i * 56, 36, CYAN, 400).textContent = n;
        return label(g, 1040, 6 + i * 56, 36, WHITE, 620);
    });
    ui.dMetar = label(g, 40, 520, 30, CYAN, 1600);
    label(g, 40, 572, 28, YELLOW, 1600).textContent = 'ADVISORY ONLY. CHECK B4UFLY / LAANC BEFORE EVERY FLIGHT.';
    return g;
}

function buildAlmanac() {
    const g = page();
    ui.almHead = [label(g, 540, 10, 50, YELLOW, 500, 'center'), label(g, 1060, 10, 50, YELLOW, 500, 'center')];
    const names = ['SUNRISE', 'SUNSET', 'DAYLIGHT', 'HIGH / LOW', 'PRECIP CHANCE', 'MOON'];
    ui.almVals = names.map((n, i) => {
        const y = 100 + i * 84;
        label(g, 120, y, 46, CYAN, 440).textContent = n;
        const size = n === 'MOON' ? 38 : 46;
        return [label(g, 540, y, size, WHITE, 500, 'center'), label(g, 1060, y, size, WHITE, 500, 'center')];
    });
    return g;
}

// ---------- rendering ----------

let data = null;
let alertActive = false;
let stormMode = false;
let order = ALL_PAGES;
let pageIdx = 0;

function render(r) {
    $('location').textContent = (r.loc.city + ', ' + r.loc.region).toUpperCase();
    renderAlerts(r);
    renderCurrent(r);
    renderRegional(r);
    renderHourly(r);
    renderZone(r);
    renderExtended(r);
    renderAlmanac(r);
    renderTropical(r);
    renderBeach(r);
    renderTides(r);
    renderScores(r);
    const droneLevel = renderDrone(r);
    radarText();
    // Radar and satellite pictures load only when their page is coming up (see showPage)
    setEffects(r.current);
    applyTheme();
    renderTicker(r, droneLevel);
}

function renderAlerts(r) {
    // Storm mode preview (engineer's menu, or ?storm=1 in the desktop preview)
    if (r.alerts) r.alerts = r.alerts.filter(a => a.id !== 'preview');
    if ((preview.storm || TEST.get('storm')) && r.alerts) {
        r.alerts.unshift({ id: 'preview', event: 'Severe Thunderstorm Warning', severity: 'Severe',
            headline: 'Severe Thunderstorm Warning issued for Santa Rosa County (storm mode preview)',
            desc: 'This is a preview of storm mode from the engineer\'s menu. No warning is in effect.', expires: new Date(Date.now() + 3600000).toISOString() });
    }
    const alerts = r.alerts;
    alertActive = !!(alerts && alerts.length);
    // Storm mode: a dangerous-weather warning is in effect here
    const storm = alertActive ? alerts.filter(a => STORM_EVENTS.includes(a.event)) : [];
    stormMode = storm.length > 0;
    // Short names so the header badge fits
    const SHORT = { 'Severe Thunderstorm Warning': 'SVR T-STORM WARNING', 'Tropical Storm Warning': 'TROP STORM WARNING', 'Flash Flood Emergency': 'FLASH FLOOD EMERG.' };
    $('badgeText').textContent = stormMode ? (SHORT[storm[0].event] || storm[0].event.toUpperCase()) : 'WEATHER ALERT';
    $('badgeText').style.fontSize = stormMode ? '40px' : '48px';
    $('badgeText').style.top = stormMode ? '15px' : '10px';
    if (stormMode) {
        // Lead with the warning itself
        alerts.sort((a, b) => STORM_EVENTS.includes(b.event) - STORM_EVENTS.includes(a.event));
    }
    if (alertActive) {
        const a = alerts[0];
        ui.alEvent.textContent = a.event.toUpperCase();
        ui.alHead.textContent = a.headline.toUpperCase();
        ui.alDesc.textContent = a.desc.replace(/\s+/g, ' ').toUpperCase();
        const untilText = a.expires.length >= 16 ? clock12(a.expires) : '--';
        const others = alerts.slice(1).map(x => x.event.toUpperCase());
        ui.alExp.textContent = 'UNTIL ' + untilText + (others.length ? ' ... ALSO IN EFFECT: ' + others.join(', ') : '');
        order = stormMode ? stormOrder() : ['alert'].concat(baseOrder());
        $('tickerBg').src = 'ticker_red.png';
    } else {
        order = baseOrder();
        $('tickerBg').src = 'ticker.png';
        $('alertBadge').style.display = 'none';
    }
    announceNewAlerts(alerts);
}

function renderCurrent(r) {
    const c = r.current;
    ui.curIcon.src = iconFor(c.weather_code, c.is_day !== 0);
    ui.curTemp.textContent = fmtNum(c.temperature_2m) + DEG;
    ui.curCond.textContent = describe(c.weather_code);
    ui.curFeels.textContent = 'FEELS LIKE ' + fmtNum(c.apparent_temperature) + DEG;
    const vals = [fmtNum(c.relative_humidity_2m) + '%', fmtNum(c.dew_point_2m) + DEG, pressureStr(c.pressure_msl),
        windStr(c.wind_speed_10m, c.wind_direction_10m), visStr(c.visibility), aqiStr(r.aqi)];
    vals.forEach((v, i) => { ui.curVals[i].textContent = v; });
    ui.curUpdated.textContent = 'LAST UPDATED ' + timeNow();
}

function renderRegional(r) {
    const list = r.regional;
    ui.reg.forEach((row, i) => {
        const c = list && list[i];
        row.name.textContent = c ? c.name : nearHome() ? REGION[i][0] : '';
        if (c && c.temperature_2m != null) {
            row.icon.src = iconFor(c.weather_code, c.is_day !== 0);
            row.icon.style.visibility = '';
            row.temp.textContent = fmtNum(c.temperature_2m) + DEG;
            row.cond.textContent = describe(c.weather_code);
            row.wind.textContent = windStr(c.wind_speed_10m, c.wind_direction_10m);
        } else {
            // Away from Milton there may be fewer than 9 towns: leave the extra rows empty
            const empty = !nearHome() && i > 0;
            if (!c && !nearHome()) row.name.textContent = i ? '' : LOC.city.toUpperCase();
            row.icon.style.visibility = 'hidden';
            row.temp.textContent = empty ? '' : '--';
            row.cond.textContent = '';
            row.wind.textContent = '';
        }
    });
}

function renderTides(r) {
    const t = r.tides;
    const now = Date.now();
    if (!t) {
        ui.tideRows.forEach((row, i) => { row.kind.textContent = i ? '' : 'TIDE DATA UNAVAILABLE'; row.time.textContent = ''; row.ht.textContent = ''; });
        ui.tideNow.textContent = '';
        ui.tideLine.setAttribute('points', '');
        ui.tideArea.setAttribute('d', '');
        return;
    }
    // Times arrive as local "2026-11-12 11:23"
    const when = s => new Date(s.replace(' ', 'T') + ':00');
    const next = t.events.filter(e => when(e.t).getTime() > now).slice(0, 4);
    ui.tideRows.forEach((row, i) => {
        const e = next[i];
        row.kind.textContent = e ? (e.type === 'H' ? 'HIGH' : 'LOW') : '';
        row.kind.style.color = e && e.type === 'H' ? YELLOW : CYAN;
        row.time.textContent = e ? clock12(e.t.replace(' ', 'T')) + ' ' + dayName(e.t.substr(0, 10)) : '';
        row.ht.textContent = e ? feet(e.v) : '';
    });
    // Rising or falling right now, from the hourly levels
    const n = localTime();
    const hr = n.getHours() + n.getMinutes() / 60;
    const k = Math.min(t.levels.length - 2, Math.floor(hr));
    const level = t.levels[k] + (t.levels[k + 1] - t.levels[k]) * (hr - k);
    ui.tideNow.textContent = 'NOW: ' + feet(level) + ' AND ' + (t.levels[k + 1] >= t.levels[k] ? 'RISING' : 'FALLING');
    // Curve for today, scaled to fit
    const lo = Math.min(...t.levels) - 0.2, hi = Math.max(...t.levels) + 0.2;
    const xy = (v, i) => [(i / 24 * 740).toFixed(1), (400 - (v - lo) / (hi - lo) * 400).toFixed(1)];
    const pts = t.levels.slice(0, 25).map((v, i) => xy(v, i).join(','));
    ui.tideLine.setAttribute('points', pts.join(' '));
    ui.tideArea.setAttribute('d', 'M0,400 L' + pts.join(' L') + ' L' + xy(0, t.levels.slice(0, 25).length - 1)[0] + ',400 Z');
    const x = (hr / 24 * 740).toFixed(1);
    ui.tideNowLine.setAttribute('x1', x);
    ui.tideNowLine.setAttribute('x2', x);
}

// Water level to one decimal, without "-0.0"
function feet(v) { const s = v.toFixed(1); return (s === '-0.0' ? '0.0' : s) + ' FT'; }

function renderHourly(r) {
    const h = r.hourly;
    ui.hr.forEach((cell, i) => {
        if (h && h.time && i < h.time.length) {
            cell.time.textContent = hourLabel(h.time[i]);
            cell.icon.src = iconFor(h.weather_code[i], !h.is_day || h.is_day[i] !== 0);
            cell.icon.style.visibility = '';
            cell.temp.textContent = fmtNum(h.temperature_2m[i]) + DEG;
            cell.rain.textContent = 'RAIN ' + pctStr(h.precipitation_probability, i);
        } else {
            cell.time.textContent = '--';
            cell.icon.style.visibility = 'hidden';
            cell.temp.textContent = '';
            cell.rain.textContent = '';
        }
    });
}

function renderZone(r) {
    const c = r.current, d = r.daily;
    // Written like an old NWS zone forecast
    ui.zoneText[0].textContent = 'TODAY...' + describe(d.weather_code[0]) + '. HIGH ' + fmtNum(d.temperature_2m_max[0]) + '.' + precipPhrase(d.precipitation_probability_max, 0);
    ui.zoneText[1].textContent = 'TONIGHT...LOW AROUND ' + fmtNum(d.temperature_2m_min[1]) + '. WINDS ' + windStr(c.wind_speed_10m, c.wind_direction_10m) + '.';
    ui.zoneText[2].textContent = 'TOMORROW...' + describe(d.weather_code[1]) + '. HIGH ' + fmtNum(d.temperature_2m_max[1]) + '.' + precipPhrase(d.precipitation_probability_max, 1);
}

function renderExtended(r) {
    const d = r.daily;
    // Extended forecast starts tomorrow
    ui.ext.forEach((e, i) => {
        const k = i + 1;
        e.day.textContent = dayName(d.time[k]);
        e.icon.src = iconFor(d.weather_code[k], true);
        e.desc.textContent = describe(d.weather_code[k]);
        e.hi.textContent = fmtNum(d.temperature_2m_max[k]) + DEG;
        e.lo.textContent = 'LO ' + fmtNum(d.temperature_2m_min[k]) + DEG;
    });
}

function renderAlmanac(r) {
    const d = r.daily;
    ui.almHead[0].textContent = 'TODAY';
    ui.almHead[1].textContent = dayName(d.time[1]);
    for (let j = 0; j < 2; j++) {
        const rise = d.sunrise[j], sets = d.sunset[j];
        const mins = minutesOf(sets) - minutesOf(rise);
        ui.almVals[0][j].textContent = clock12(rise);
        ui.almVals[1][j].textContent = clock12(sets);
        ui.almVals[2][j].textContent = Math.floor(mins / 60) + 'H ' + (mins % 60) + 'M';
        ui.almVals[3][j].textContent = fmtNum(d.temperature_2m_max[j]) + DEG + ' / ' + fmtNum(d.temperature_2m_min[j]) + DEG;
        ui.almVals[4][j].textContent = pctStr(d.precipitation_probability_max, j);
        ui.almVals[5][j].textContent = moonStr(d.time[j]);
    }
}

function renderTropical(r) {
    // Refresh the outlook map along with the rest of the data
    ui.tropMap.src = 'https://www.nhc.noaa.gov/xgtwo/two_atl_7d0.png?t=' + Math.floor(Date.now() / 600000);
    const t = r.tropical;
    if (!t) {
        ui.tropStorms.textContent = 'TROPICAL DATA UNAVAILABLE';
        ui.tropOutlook.textContent = '';
    } else {
        ui.tropStorms.textContent = t.storms.length
            ? t.storms.map(s => stormLine(s, r.loc)).join(NL)
            : 'NO ACTIVE TROPICAL SYSTEMS IN THE ATLANTIC.';
        if (t.outlook.length) {
            ui.tropOutlook.textContent = 'OUTLOOK' + NL + t.outlook.map(o => o.area + ': 2-DAY ' + o.two + ', 7-DAY ' + o.seven).join(NL);
        } else if (t.noneExpected) {
            ui.tropOutlook.textContent = 'OUTLOOK' + NL + 'NO FORMATION EXPECTED IN THE NEXT 7 DAYS.';
        } else {
            ui.tropOutlook.textContent = '';
        }
    }
    ui.tropSeason.textContent = seasonStr();
}

// "HURRICANE ALEX - 105 MPH / 320 MI SSE, MOVING NNW 12 MPH"
function stormLine(s, loc) {
    const kinds = { HU: 'HURRICANE', TS: 'TROPICAL STORM', TD: 'TROPICAL DEPRESSION', STS: 'SUBTROPICAL STORM', SD: 'SUBTROPICAL DEPRESSION', PTC: 'POTENTIAL TROPICAL CYCLONE', PC: 'POST-TROPICAL CYCLONE' };
    const cls = String(s.classification || '').toUpperCase();
    let line = (kinds[cls] || cls) + ' ' + String(s.name || '').toUpperCase();
    const kt = Number(s.intensity);
    if (!isNaN(kt)) line += ' - ' + fmtNum(kt * 1.15078) + ' MPH';
    if (s.latitudeNumeric != null && s.longitudeNumeric != null) {
        line += ' / ' + fmtNum(distanceMi(loc.lat, loc.lon, s.latitudeNumeric, s.longitudeNumeric)) + ' MI ' +
            compass(bearingDeg(loc.lat, loc.lon, s.latitudeNumeric, s.longitudeNumeric));
    }
    if (s.movementDir != null && s.movementSpeed != null) line += ', MOVING ' + compass(s.movementDir) + ' ' + fmtNum(s.movementSpeed) + ' MPH';
    return line;
}

function seasonStr() {
    const now = localTime();
    const mo = now.getMonth() + 1;
    if (mo >= 6 && mo <= 11) {
        const ends = new Date(now.getFullYear(), 10, 30, 23, 59, 59);
        return 'HURRICANE SEASON ENDS NOV 30 - ' + Math.floor((ends - now) / 86400000) + ' DAYS LEFT';
    }
    return 'OFF SEASON - HURRICANE SEASON STARTS JUNE 1 (' + daysToSeason(now) + ' DAYS)';
}

function daysToSeason(now) {
    const y = now.getMonth() >= 5 ? now.getFullYear() + 1 : now.getFullYear();
    return Math.ceil((new Date(y, 5, 1) - now) / 86400000);
}

// Short two-line banner for the middle of the header
function seasonBanner() {
    const now = localTime();
    const mo = now.getMonth() + 1;
    if (mo === 11 && now.getDate() === 30) return ['GAME OVER', 'THANKS FOR PLAYING'];   // last day of the season
    if (mo >= 6 && mo <= 11) {
        const left = Math.floor((new Date(now.getFullYear(), 10, 30, 23, 59, 59) - now) / 86400000);
        return ['HURRICANE SEASON', left === 0 ? 'LAST DAY' : left + (left === 1 ? ' DAY LEFT' : ' DAYS LEFT')];
    }
    return ['HURRICANE SEASON', 'STARTS IN ' + daysToSeason(now) + ' DAYS'];
}

// Away from the coast: the next season of the year (equinoxes and solstices, to the day)
const YEAR_SEASONS = [[2, 20, 'SPRING'], [5, 21, 'SUMMER'], [8, 22, 'FALL'], [11, 21, 'WINTER']];
function nextYearSeason(now) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    for (let y = now.getFullYear(); ; y++) {
        for (const [m, d, name] of YEAR_SEASONS) {
            const start = new Date(y, m, d);
            if (start >= day) return { name, start, days: Math.round((start - day) / 86400000) };
        }
    }
}

function yearSeasonStr() {
    const s = nextYearSeason(localTime());
    if (s.days === 0) return 'TODAY IS THE FIRST DAY OF ' + s.name;
    return s.name + ' BEGINS ' + s.start.toLocaleDateString('en-US', { month: 'short' }).toUpperCase() + ' ' + s.start.getDate() +
        ' (' + s.days + (s.days === 1 ? ' DAY)' : ' DAYS)');
}

function yearSeasonBanner() {
    const s = nextYearSeason(localTime());
    if (s.days === 0) return ['FIRST DAY', 'OF ' + s.name];
    return [s.name + ' BEGINS', s.days === 1 ? 'TOMORROW' : 'IN ' + s.days + ' DAYS'];
}

function renderBeach(r) {
    const mar = r.marine || {};
    ['pcola', 'navarre'].forEach((key, j) => {
        const c = mar[key];
        if (c) {
            let waves = fmtNum(c.wave_height) + ' FT';
            if (c.wave_period != null) waves += ' / ' + fmtNum(c.wave_period) + ' SEC';
            ui.beachVals[0][j].textContent = waves;
            ui.beachVals[1][j].textContent = fmtNum(c.sea_surface_temperature) + DEG;
        } else {
            ui.beachVals[0][j].textContent = '--';
            ui.beachVals[1][j].textContent = '--';
        }
        ui.beachVals[5][j].textContent = '--';
    });
    const s = r.surf;
    let rip = '--', surf = '--';
    if (!s) {
        ui.beachNote.textContent = 'NWS SURF ZONE FORECAST UNAVAILABLE';
    } else if (s.stale) {
        rip = surf = 'NOT ISSUED';
        ui.beachNote.textContent = 'NWS SURF ZONE FORECAST NOT ISSUED RECENTLY (OFF SEASON)';
    } else {
        if (s.rip) rip = s.rip;
        if (s.surf) surf = s.surf;
        if (s.tidePcola) ui.beachVals[5][0].textContent = s.tidePcola;
        if (s.tideNavarre) ui.beachVals[5][1].textContent = s.tideNavarre;
        ui.beachNote.textContent = 'NWS MOBILE SURF ZONE FORECAST FOR ' + s.period + ' ... TIDES: PENSACOLA PASS / NAVARRE BEACH';
    }
    ui.beachShared[0].textContent = rip;
    ui.beachShared[0].style.color = /HIGH/.test(rip) ? RED : /MODERATE/.test(rip) ? YELLOW : /LOW/.test(rip) ? GREEN : WHITE;
    ui.beachShared[1].textContent = surf;
    const peak = r.daily.uv_index_max ? r.daily.uv_index_max[0] : null;
    ui.beachShared[2].textContent = fmtNum(r.current.uv_index) + ' NOW / ' + fmtNum(peak) + ' PEAK' + (peak != null ? ' (' + uvLevel(peak) + ')' : '');
}

// Part 107 go / caution / no-go advisory. Returns 0, 1 or 2.
function renderDrone(r) {
    const c = r.current, d = r.daily, h = r.hourly, mt = r.metar;
    let level = 0;
    const reasons = [];
    const flag = (lvl, why) => { level = Math.max(level, lvl); reasons.push(why); };

    // Flight category and raw METAR
    let station = '', cat = '--';
    if (mt) {
        station = mt.icaoId || '';
        cat = mt.fltCat || '--';
        if (cat === 'IFR' || cat === 'LIFR') flag(1, cat + ' CONDITIONS AT ' + station);
        ui.dMetar.textContent = mt.rawOb || '';
    } else {
        ui.dMetar.textContent = 'METAR UNAVAILABLE';
    }
    const catText = station ? cat + ' (' + station + ')' : cat;

    // Clouds: Part 107 requires 500 ft below clouds
    let ceilText = '--', lowText = '--';
    if (mt) {
        ceilText = 'NONE';
        lowText = 'CLEAR';
        let ceil = null, low = null;
        for (const cl of mt.clouds || []) {
            if (cl.base == null) continue;
            const cov = cl.cover || '';
            if (low == null) { low = cl.base; lowText = cov + ' ' + cl.base + ' FT'; }
            if (ceil == null && ['BKN', 'OVC', 'OVX'].includes(cov)) { ceil = cl.base; ceilText = cov + ' ' + cl.base + ' FT'; }
        }
        if (low != null) {
            if (low < LIMITS.cloudNoGo) flag(2, 'CLOUDS AT ' + low + ' FT - CANNOT KEEP 500 FT CLEARANCE');
            else if (low < LIMITS.cloudCaution) flag(1, 'CLOUDS AT ' + low + ' FT - STAY BELOW ' + (low - 500) + ' FT');
        }
    }

    // Visibility: Part 107 minimum is 3 statute miles
    let vis = mt ? metarVis(mt.visib) : null;
    if (vis == null && c.visibility != null) vis = c.visibility / 1609.34;
    let visText = '--';
    if (vis != null) {
        visText = vis >= 10 ? '10+ SM' : fmtNum(vis) + ' SM';
        if (vis < LIMITS.visMin) flag(2, 'VISIBILITY UNDER 3 SM (PART 107 MINIMUM)');
    }

    // Wind at the surface and at 400 ft
    const worst = Math.max(0, ...[c.wind_speed_10m, c.wind_gusts_10m, c.wind_speed_120m].filter(v => v != null));
    if (worst >= LIMITS.gustNoGo) flag(2, 'WIND / GUSTS ' + fmtNum(worst) + ' MPH');
    else if (worst >= LIMITS.gustCaution) flag(1, 'GUSTY - WIND UP TO ' + fmtNum(worst) + ' MPH');
    let sfc = windStr(c.wind_speed_10m, c.wind_direction_10m);
    if (c.wind_gusts_10m != null && c.wind_speed_10m != null && Math.round(c.wind_gusts_10m) > Math.round(c.wind_speed_10m) + 2) sfc += ' G' + fmtNum(c.wind_gusts_10m);

    // Precipitation now and soon
    const code = c.weather_code;
    if (code != null) {
        if (code >= 95) flag(2, 'THUNDERSTORMS IN THE AREA');
        else if (code >= 51) flag(2, 'PRECIPITATION FALLING');
    }
    const soon = h && h.precipitation_probability ? h.precipitation_probability.slice(0, 3).filter(v => v != null) : [];
    if (soon.length && Math.max(...soon) >= LIMITS.precipCaution) flag(1, 'RAIN CHANCE ' + fmtNum(Math.max(...soon)) + '% NEXT 3 HRS');

    // Severe weather alerts
    for (const a of r.alerts || []) {
        if (a.severity === 'Severe' || a.severity === 'Extreme') flag(2, a.event.toUpperCase() + ' IN EFFECT');
    }

    // Geomagnetic activity can degrade GPS
    let kpText = '--';
    if (r.kp != null && !isNaN(r.kp)) {
        kpText = r.kp.toFixed(1);
        if (r.kp >= LIMITS.kpCaution) { kpText += ' (STORM)'; flag(1, 'KP ' + r.kp.toFixed(1) + ' - GPS MAY BE DEGRADED'); }
        else kpText += r.kp >= 4 ? ' (ACTIVE)' : ' (QUIET)';
    }

    // Temporary flight restrictions: active here = no-go, active nearby = caution
    const tfr = tfrSummary(r);
    if (tfr.activeHere) flag(2, 'TFR IN EFFECT HERE: ' + tfr.activeHere.place);
    else if (tfr.activeNear) flag(1, 'TFR ACTIVE ' + fmtNum(tfr.activeNear.dist) + ' MI ' + tfrDir(tfr.activeNear, r.loc) + ': ' + tfr.activeNear.place);

    // Cold batteries
    if (c.temperature_2m != null && c.temperature_2m < LIMITS.cold) flag(1, 'COLD - REDUCED BATTERY LIFE');

    // Civil twilight; night ops need anti-collision lighting
    const off = twilightOffset(r.loc.lat, d.time[0]);
    const dawn = minutesOf(d.sunrise[0]) - off, dusk = minutesOf(d.sunset[0]) + off;
    const twText = to12(Math.floor(dawn / 60), dawn % 60) + ' - ' + to12(Math.floor(dusk / 60), dusk % 60);
    const now = localTime();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (nowMin < dawn || nowMin > dusk) flag(1, 'NIGHT - ANTI-COLLISION LIGHTS REQUIRED');

    [catText, ceilText, lowText, visText, sfc, windStr(c.wind_speed_120m, c.wind_direction_120m), kpText, twText, tfr.text]
        .forEach((v, i) => { ui.dVals[i].textContent = v; });
    ui.dVals[8].style.color = tfr.activeHere ? RED : (tfr.activeNear || tfr.soon) ? YELLOW : WHITE;

    ui.dVerdict.textContent = ['GO', 'CAUTION', 'NO-GO'][level];
    ui.dBox.style.background = ['#1e9e3a', '#c99400', '#c81e1e'][level];
    ui.dReasons.textContent = reasons.length ? '- ' + reasons.join(NL + '- ') : 'ALL CHECKS WITHIN LIMITS';
    return level;
}

// Nearby TFRs: the one in effect here, the nearest active one, and the next upcoming one (within 7 days)
function tfrSummary(r) {
    const out = { activeHere: null, activeNear: null, soon: null, text: '--' };
    if (!r.tfrs) return out;
    const now = Date.now();
    for (const t of r.tfrs) {
        const active = (!t.start || t.start <= now) && (!t.end || t.end > now);
        if (active && t.dist === 0 && !out.activeHere) out.activeHere = t;
        else if (active && (!out.activeNear || t.dist < out.activeNear.dist)) out.activeNear = t;
        else if (!active && t.start && t.start - now < 7 * 86400000 && !out.soon) out.soon = t;
    }
    const shown = out.activeHere || out.activeNear || out.soon;
    if (!shown) out.text = 'NONE';
    else if (shown === out.activeHere) out.text = 'IN EFFECT HERE' + (shown.end ? ' TO ' + dayRange(shown.end) : '');
    else if (shown === out.activeNear) out.text = 'ACTIVE ' + fmtNum(shown.dist) + ' MI ' + tfrDir(shown, r.loc) + (shown.end ? ' TO ' + dayRange(shown.end) : '');
    else out.text = shown.place.split(',')[0] + ' ' + dayRange(shown.start, shown.end);
    return out;
}

// "NOV 16", "NOV 16-20" or "NOV 30-DEC 2"
function dayRange(a, b) {
    const mon = d => d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
    const s = new Date(a);
    let t = mon(s) + ' ' + s.getDate();
    if (b) {
        const e = new Date(b);
        if (e.toDateString() !== s.toDateString()) t += '-' + (mon(e) === mon(s) ? '' : mon(e) + ' ') + e.getDate();
    }
    return t;
}

function tfrUntil(t) { return t.end ? ' UNTIL ' + shortDate(t.end) : ''; }
function tfrDir(t, loc) { return t.center ? compass(bearingDeg(loc.lat, loc.lon, t.center.lat, t.center.lon)) : ''; }
function shortDate(ms) {
    const d = localTime(new Date(ms));
    return d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase() + ' ' + d.getDate() + ' ' + to12(d.getHours(), d.getMinutes());
}

function renderTicker(r, droneLevel) {
    const c = r.current, d = r.daily;
    let t = settings.arcade ? 'INSERT COIN ... ' : '';
    if (alertActive) {
        t += '*** ' + r.alerts.map(a => a.event.toUpperCase()).join(' / ') + ' IN EFFECT *** ' + r.alerts[0].headline.toUpperCase() + ' ... ';
    }
    t += 'CURRENTLY IN ' + r.loc.city.toUpperCase() + ': ' + fmtNum(c.temperature_2m) + DEG + 'F AND ' + describe(c.weather_code);
    t += ' ... TODAY\'S HIGH ' + fmtNum(d.temperature_2m_max[0]) + DEG + ' ... TONIGHT\'S LOW ' + fmtNum(d.temperature_2m_min[1]) + DEG;
    t += ' ... HUMIDITY ' + fmtNum(c.relative_humidity_2m) + '% ... WIND ' + windStr(c.wind_speed_10m, c.wind_direction_10m);
    t += ' ... DRONE FLIGHT STATUS: ' + ['GO', 'CAUTION', 'NO-GO'][droneLevel];
    const tfr = tfrSummary(r);
    if (tfr.activeHere) t += ' ... NO-FLY: TFR IN EFFECT HERE (' + tfr.activeHere.place + ')';
    else if (tfr.activeNear) t += ' ... TFR ACTIVE ' + fmtNum(tfr.activeNear.dist) + ' MI ' + tfrDir(tfr.activeNear, r.loc) + ': ' + tfr.activeNear.place;
    if (tfr.soon) t += ' ... UPCOMING TFR: ' + tfr.soon.place + ' ' + shortDate(tfr.soon.start) + tfrUntil(tfr.soon).replace(' UNTIL ', ' - ');
    if (r.tides) {
        const nx = r.tides.events.find(e => new Date(e.t.replace(' ', 'T') + ':00').getTime() > Date.now());
        if (nx) t += ' ... NEXT ' + (nx.type === 'H' ? 'HIGH' : 'LOW') + ' TIDE ' + clock12(nx.t.replace(' ', 'T'));
    }
    const hol = holiday(today());
    if (hol && hol.greeting) t += ' ... ' + hol.greeting;
    t += ' ... ' + (nearAtlantic() ? seasonStr() : yearSeasonStr());
    t += ' ... AIR QUALITY ' + aqiStr(r.aqi);
    if (r.marine && r.marine.pcola) t += ' ... GULF WATER ' + fmtNum(r.marine.pcola.sea_surface_temperature) + DEG;
    if (r.surf && !r.surf.stale && r.surf.rip) t += ' ... RIP CURRENT RISK ' + r.surf.rip;
    if (nearAtlantic() && r.tropical && r.tropical.storms.length) t += ' ... ' + r.tropical.storms.length + ' ACTIVE ATLANTIC TROPICAL SYSTEM(S)';
    t += ' ... UPDATED ' + timeNow() + (DEVICE_LOCATION
        ? ' ... SWIPE TO CHANGE PAGES, DOUBLE-TAP TO REFRESH, TAP ♪ FOR MUSIC, FM FOR RETRO RADIO ...'
        : ' ... LEFT/RIGHT CHANGE PAGES, OK REFRESHES, HOLD OK FOR RETRO RADIO, PLAY/PAUSE FOR MUSIC ...');
    tickerBase = t;
    setTicker(withRadio(t));
}

// ---------- radar ----------

let radarStep = 0;
let radarTimer = null;

// Timestamps (UTC, YYYYMMDDHHMM) of the frames a loop should show: `count` frames, `stepMin` apart,
// ending `delayMin` ago
function frameTimes(count, stepMin, delayMin) {
    let last = Math.floor(Date.now() / 1000) - delayMin * 60;
    last -= last % (stepMin * 60);
    const out = [];
    for (let i = count - 1; i >= 0; i--) {
        const t = new Date((last - i * stepMin * 60) * 1000);
        out.push(t.getUTCFullYear() + pad2(t.getUTCMonth() + 1) + pad2(t.getUTCDate()) + pad2(t.getUTCHours()) + pad2(t.getUTCMinutes()));
    }
    return out;
}

// Points a loop's images at the wanted frames, downloading only the ones it doesn't already have:
// a frame that is still wanted keeps its image, and only the new ones are fetched.
// Returns the images in time order. `status` shows LOADING / UNAVAILABLE until the newest one arrives.
function syncFrames(frames, wanted, urlFor, status, what) {
    const have = new Map(frames.map(f => [f.dataset.key, f]));
    const spare = frames.filter(f => !wanted.includes(f.dataset.key));
    const out = wanted.map(k => {
        let f = have.get(k);
        if (!f) { f = spare.shift(); f.dataset.key = k; f.dataset.ok = ''; f.src = urlFor(k); }
        return f;
    });
    const newest = out[out.length - 1];
    const done = () => { newest.dataset.ok = '1'; status.style.display = 'none'; };
    if (newest.dataset.ok === '1' || (newest.complete && newest.naturalWidth)) {
        done();
    } else {
        status.textContent = 'LOADING ' + what + '...';
        status.style.display = '';
        newest.onload = done;
        newest.onerror = () => { status.textContent = what + ' UNAVAILABLE'; status.style.display = ''; };
    }
    return out;
}

// Radar frames every 5 minutes, ending about 10 minutes ago (data delay). Called just before the
// radar page comes up, never in the background.
function ensureRadar() {
    ui.radarMarker.textContent = LOC.city.toUpperCase();
    const place = LOC.lat.toFixed(2) + ',' + LOC.lon.toFixed(2) + '|';
    const wanted = frameTimes(RADAR_FRAMES, 5, 10).map(ts => place + ts);
    ui.radarFrames = syncFrames(ui.radarFrames, wanted, k => radarUrl() + k.split('|')[1], ui.radarStatus, 'RADAR');
}

function radarText() {
    const soon = data && data.hourly && data.hourly.precipitation_probability
        ? data.hourly.precipitation_probability.slice(0, 3).filter(v => v != null) : [];
    ui.radarRain.textContent = 'RAIN CHANCE NEXT 3 HRS: ' + (soon.length ? fmtNum(Math.max(...soon)) + '%' : '--');
}

function showRadarFrame(idx) {
    ui.radarFrames.forEach((f, i) => { f.style.visibility = i === idx ? 'visible' : 'hidden'; });
    ui.radarFrameLbl.textContent = idx === RADAR_FRAMES - 1 ? 'LATEST IMAGE' : ((RADAR_FRAMES - 1 - idx) * 5) + ' MINUTES EARLIER';
}

function onRadarTick() {
    // Play the loop, then hold on the latest frame for a moment
    radarStep = (radarStep + 1) % (RADAR_FRAMES + 4);
    showRadarFrame(Math.min(radarStep, RADAR_FRAMES - 1));
}

// ---------- satellite ----------

let satStep = 0;
let satTimer = null;

// Visible pictures by day, infrared at night (visible goes dark after sunset)
function satProduct() {
    const d = data && data.daily;
    if (!d) return 'IR';
    const now = localTime();
    const mins = now.getHours() * 60 + now.getMinutes();
    return mins > minutesOf(d.sunrise[0]) + 30 && mins < minutesOf(d.sunset[0]) - 30 ? 'VIS' : 'IR';
}

function satUrl(product, ts) {
    // A wider view than the radar, about 500 by 370 miles, centered on the location
    const box = [LOC.lon - 3.6, LOC.lat - 2.65, LOC.lon + 3.6, LOC.lat + 2.65].map(v => v.toFixed(2)).join(',');
    return 'https://mesonet.agron.iastate.edu/GIS/radmap.php?width=720&height=620&bbox=' + box +
        '&layers%5B%5D=goes&goes_product=' + product + '&layers%5B%5D=places&ts=' + ts;
}

// Satellite frames every 15 minutes, ending about 20 minutes ago (processing delay). Called just before
// the satellite page comes up; only frames it doesn't already have are downloaded.
function ensureSatellite() {
    const product = satProduct();
    ui.satHead.textContent = nearHome() ? 'GULF COAST FROM SPACE' : LOC.city.toUpperCase() + ' AREA FROM SPACE';
    ui.satKind.textContent = product === 'VIS' ? 'VISIBLE (DAYTIME)' : 'INFRARED (NIGHT)';
    ui.satText.textContent = (product === 'VIS'
        ? 'SUNLIGHT ON THE CLOUDS, AS SEEN FROM 22,000 MILES UP.'
        : 'CLOUD-TOP TEMPERATURES. BRIGHTER = COLDER, HIGHER CLOUDS AND STRONGER STORMS.') +
        NL + NL + 'LAST ' + ((SAT_FRAMES - 1) * SAT_STEP_MIN / 60) + ' HOURS, LOOPING.';
    const place = LOC.lat.toFixed(2) + ',' + LOC.lon.toFixed(2) + '|' + product + '|';
    const wanted = frameTimes(SAT_FRAMES, SAT_STEP_MIN, 20).map(ts => place + ts);
    ui.satFrames = syncFrames(ui.satFrames, wanted, k => satUrl(product, k.split('|')[2]), ui.satStatus, 'SATELLITE');
}

function showSatFrame(idx) {
    ui.satFrames.forEach((f, i) => { f.style.visibility = i === idx ? 'visible' : 'hidden'; });
    const ago = (SAT_FRAMES - 1 - idx) * SAT_STEP_MIN;
    const hrs = Math.floor(ago / 60), mins = ago % 60;
    ui.satFrameLbl.textContent = ago === 0 ? 'LATEST IMAGE'
        : (hrs ? hrs + ' HR ' : '') + (mins ? mins + ' MIN ' : '') + 'EARLIER';
}

function onSatTick() {
    satStep = (satStep + 1) % (SAT_FRAMES + 3);
    showSatFrame(Math.min(satStep, SAT_FRAMES - 1));
}

// ---------- hi-res radar and water vapor ----------

// Nearest NWS Doppler radar (WSR-88D), from the NWS radar station list (fetched once per run).
// The Iowa Environmental Mesonet names its single-site images by the 3-letter id: KMSX -> MSX.
let radarSite = null;   // { id: 'MSX', name: 'KMSX', dist, dir }
let radarStations = null, radarSiteFor = null;
async function nearestRadar() {
    if (radarSiteFor && distanceMi(radarSiteFor.lat, radarSiteFor.lon, LOC.lat, LOC.lon) < 5) return radarSiteFor.site;
    if (!radarStations) {
        const j = await getJson('https://api.weather.gov/radar/stations?stationType=WSR-88D');
        const list = ((j && j.features) || []).map(f => ({
            name: String((f.properties && f.properties.id) || ''),
            lon: f.geometry && f.geometry.coordinates && f.geometry.coordinates[0],
            lat: f.geometry && f.geometry.coordinates && f.geometry.coordinates[1]
        })).filter(s => s.name.length === 4 && isFinite(s.lat) && isFinite(s.lon));
        if (!list.length) return radarSite;   // try again next refresh; keep any site we had
        radarStations = list;
    }
    const d = s => distanceMi(LOC.lat, LOC.lon, s.lat, s.lon);
    const best = radarStations.slice().sort((a, b) => d(a) - d(b))[0];
    // Past about 230 miles a single radar can't see the location's weather
    const site = best && d(best) <= 230 ? {
        id: best.name.slice(1), name: best.name, dist: d(best),
        dir: compass(bearingDeg(LOC.lat, LOC.lon, best.lat, best.lon))
    } : null;
    radarSiteFor = { lat: LOC.lat, lon: LOC.lon, site };
    return site;
}

// A looping map page like the radar page: frames, a loading/unavailable line, and a crosshair on the location
function buildLoopPage(count, heading) {
    const g = page();
    box(g, 22, -8, 736, 636, '#000');
    const lp = { g, count, frames: [], step: 0, timer: null };
    lp.status = label(g, 30, 290, 40, WHITE, 720, 'center');
    for (let i = 0; i < count; i++) {
        const f = image(g, 30, 0, 720, 620);
        f.style.visibility = 'hidden';
        lp.frames.push(f);
    }
    box(g, 30 + 360 - 14, 310 - 3, 28, 6, YELLOW);
    box(g, 30 + 360 - 3, 310 - 14, 6, 28, YELLOW);
    lp.marker = label(g, 30 + 360 + 18, 310 - 20, 30, YELLOW);
    lp.head = label(g, 800, 10, 46, YELLOW, 840);
    lp.head.textContent = heading;
    lp.frameLbl = label(g, 800, 75, 38, WHITE, 840);
    lp.text = wrap(label(g, 800, 150, 34, CYAN, 840), 400);
    lp.credit = label(g, 800, 570, 26, CYAN, 840);
    lp.show = idx => {
        lp.frames.forEach((f, i) => { f.style.visibility = i === idx ? 'visible' : 'hidden'; });
        const ago = (count - 1 - idx) * lp.stepMin, hrs = Math.floor(ago / 60), mins = ago % 60;
        lp.frameLbl.textContent = ago === 0 ? 'LATEST IMAGE' : (hrs ? hrs + ' HR ' : '') + (mins ? mins + ' MIN ' : '') + 'EARLIER';
    };
    // Play the loop, then hold on the latest frame for a moment
    lp.tick = () => { lp.step = (lp.step + 1) % (count + lp.hold); lp.show(Math.min(lp.step, count - 1)); };
    return lp;
}

const LOOPS = {};

// HI-RES RADAR: the nearest radar's own super-resolution reflectivity (N0B), zoomed in to about
// 80 by 60 miles around the location. The regional radar page is a mosaic at lower resolution.
const HIRES_FRAMES = 8, HIRES_STEP_MIN = 10;
function buildHires() {
    const lp = buildLoopPage(HIRES_FRAMES, 'CLOSE-UP DOPPLER RADAR');
    Object.assign(lp, { stepMin: HIRES_STEP_MIN, hold: 4, ms: 650 });
    lp.credit.textContent = 'NWS NEXRAD SUPER-RES VIA IOWA ENVIRONMENTAL MESONET';
    lp.ensure = ensureHires;
    LOOPS.hires = lp;
    return lp.g;
}

function hiresUrl(ts) {
    const box = [LOC.lon - 0.75, LOC.lat - 0.47, LOC.lon + 0.75, LOC.lat + 0.47].map(v => v.toFixed(3)).join(',');
    return 'https://mesonet.agron.iastate.edu/GIS/radmap.php?width=720&height=620&bbox=' + box +
        '&layers%5B%5D=ridge&ridge_radar=' + radarSite.id + '&ridge_product=N0B' +
        '&layers%5B%5D=uscounties&layers%5B%5D=places&layers%5B%5D=interstates&ts=' + ts;
}

// Frames every 10 minutes, ending 12 to 22 minutes ago: the map service takes the first scan in the
// 10 minutes after each time asked for, so asking that far back means the scan is already there.
function ensureHires() {
    const lp = LOOPS.hires;
    if (!radarSite) { lp.status.textContent = 'NO RADAR SITE NEARBY'; lp.status.style.display = ''; return; }
    lp.marker.textContent = LOC.city.toUpperCase();
    lp.text.textContent = 'RADAR ' + radarSite.name + ', ' + fmtNum(radarSite.dist) + ' MI ' + radarSite.dir + '.' + NL +
        'LAST ' + ((HIRES_FRAMES - 1) * HIRES_STEP_MIN) + ' MINUTES, LOOPING.' + NL + NL +
        'FULL DETAIL FROM THE NEAREST RADAR, SHARP ENOUGH TO PICK OUT STORM CELLS, HOOKS AND BOW ECHOES.';
    const place = LOC.lat.toFixed(2) + ',' + LOC.lon.toFixed(2) + '|' + radarSite.id + '|';
    const wanted = frameTimes(HIRES_FRAMES, HIRES_STEP_MIN, 12).map(ts => place + ts);
    lp.frames = syncFrames(lp.frames, wanted, k => hiresUrl(k.split('|')[2]), lp.status, 'RADAR');
}

// WATER VAPOR: GOES moisture channel over a wide area (about 1,100 by 800 miles), every 30 minutes
// for the last 4 hours. Shows the jet stream, storm systems and dry air that the visible and infrared
// pictures miss, day or night.
const WV_FRAMES = 9, WV_STEP_MIN = 30;
function buildWaterVapor() {
    const lp = buildLoopPage(WV_FRAMES, 'MOISTURE FROM SPACE');
    Object.assign(lp, { stepMin: WV_STEP_MIN, hold: 3, ms: 700 });
    lp.credit.textContent = 'IMAGES: NOAA GOES VIA IOWA ENVIRONMENTAL MESONET';
    lp.text.textContent = 'MOISTURE HIGH IN THE ATMOSPHERE, DAY AND NIGHT.' + NL + NL +
        'BRIGHT = MOIST AIR AND HIGH CLOUDS' + NL + 'DARK = DRY, SINKING AIR' + NL + NL +
        'WATCH THE SWIRLS FOR STORM SYSTEMS AND THE JET STREAM.' + NL + 'LAST ' + ((WV_FRAMES - 1) * WV_STEP_MIN / 60) + ' HOURS, LOOPING.';
    lp.ensure = ensureWaterVapor;
    LOOPS.watervapor = lp;
    return lp.g;
}

function wvUrl(ts) {
    const box = [LOC.lon - 10, LOC.lat - 6.2, LOC.lon + 10, LOC.lat + 6.2].map(v => v.toFixed(2)).join(',');
    return 'https://mesonet.agron.iastate.edu/GIS/radmap.php?width=720&height=620&bbox=' + box +
        '&layers%5B%5D=goes&goes_product=WV&layers%5B%5D=places&ts=' + ts;
}

function ensureWaterVapor() {
    const lp = LOOPS.watervapor;
    lp.marker.textContent = LOC.city.toUpperCase();
    const place = LOC.lat.toFixed(2) + ',' + LOC.lon.toFixed(2) + '|';
    const wanted = frameTimes(WV_FRAMES, WV_STEP_MIN, 20).map(ts => place + ts);
    lp.frames = syncFrames(lp.frames, wanted, k => wvUrl(k.split('|')[1]), lp.status, 'WATER VAPOR');
}

// ---------- weather-reactive background ----------

let flashTimer = null;

// Clouds, rain, fog or lightning behind the panels, matching the current conditions
function setEffects(c) {
    // Engineer's menu preview, or ?wx= in the desktop preview, overrides the real conditions
    const FX_CODES = { 'PARTLY CLOUDY': 2, CLOUDY: 3, RAIN: 63, 'HEAVY RAIN': 65, FOG: 45, SNOW: 73, LIGHTNING: 95, NONE: 0 };
    const code = preview.fx !== 'AUTO' ? FX_CODES[preview.fx]
        : TEST.get('wx') ? Number(TEST.get('wx')) : c ? c.weather_code : null;
    const rain = code != null && ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95);
    const heavy = code === 65 || code === 82 || code >= 95;
    const fog = code === 45 || code === 48;
    const storm = code != null && code >= 95;
    const snow = code != null && ((code >= 71 && code <= 77) || code === 85 || code === 86);
    // Clouds: light for partly cloudy, gray for overcast and snow, dark under rain, darkest in a storm
    const sky = storm ? { o: 0.95, b: 0.42 } : rain ? { o: 0.9, b: 0.6 } : snow ? { o: 0.85, b: 0.85 } : code === 3 ? { o: 0.85, b: 0.78 } : code === 2 ? { o: 0.5, b: 1 } : null;
    const cl = $('fxCloud');
    cl.style.display = sky ? '' : 'none';
    if (sky) { cl.style.opacity = sky.o; cl.style.filter = sky.b < 1 ? 'brightness(' + sky.b + ')' : ''; }
    $('fxRain').style.display = rain ? '' : 'none';
    $('fxRain').style.animationDuration = heavy ? '0.55s' : '0.9s';
    $('fxRain').style.opacity = heavy ? 0.9 : 0.6;
    $('fxFog').style.display = fog ? '' : 'none';
    clearTimeout(flashTimer);
    if (storm) scheduleFlash();
}

// A double flicker every 6-20 seconds
function scheduleFlash() {
    flashTimer = setTimeout(() => {
        const f = $('fxFlash');
        f.animate([{ opacity: 0 }, { opacity: 0.32 }, { opacity: 0.05 }, { opacity: 0.22 }, { opacity: 0 }], { duration: 520, easing: 'linear' });
        scheduleFlash();
    }, 6000 + Math.random() * 14000);
}

// ---------- seasonal themes ----------

// Holidays: header art (tools/make_effects.ps1), title color, name, and what the banner and ticker say on
// the day itself. Each one's look starts 14 days before and runs through the day.
const HOLIDAYS = {
    newyear: { title: '#ffd700', name: 'NEW YEAR\'S DAY', day: ['HAPPY', 'NEW YEAR!'], greeting: 'HAPPY NEW YEAR!' },
    mardigras: { title: '#ffd700', name: 'MARDI GRAS', day: ['HAPPY', 'MARDI GRAS!'], greeting: 'HAPPY MARDI GRAS! LAISSEZ LES BONS TEMPS ROULER!' },
    valentine: { title: '#ffe0ec', name: 'VALENTINE\'S DAY', day: ['HAPPY', 'VALENTINE\'S DAY!'], greeting: 'HAPPY VALENTINE\'S DAY!' },
    stpat: { title: '#d8ffd0', name: 'ST. PATRICK\'S DAY', day: ['HAPPY', 'ST. PATRICK\'S DAY!'], greeting: 'HAPPY ST. PATRICK\'S DAY!' },
    easter: { title: '#fff6c8', name: 'EASTER', day: ['HAPPY', 'EASTER!'], greeting: 'HAPPY EASTER!' },
    memorial: { title: '#ffffff', name: 'MEMORIAL DAY', day: ['MEMORIAL DAY', 'WE REMEMBER'], greeting: 'MEMORIAL DAY - HONORING THOSE WHO GAVE THEIR LIVES IN SERVICE' },
    july4: { title: '#ffffff', name: 'INDEPENDENCE DAY', day: ['HAPPY', '4TH OF JULY!'], greeting: 'HAPPY 4TH OF JULY!' },
    labor: { title: '#ffe2a8', name: 'LABOR DAY', day: ['HAPPY', 'LABOR DAY!'], greeting: 'HAPPY LABOR DAY!' },
    halloween: { title: '#ffb000', name: 'HALLOWEEN', day: ['HAPPY', 'HALLOWEEN!'], greeting: 'HAPPY HALLOWEEN!' },
    veterans: { title: '#ffe9a0', name: 'VETERANS DAY', day: ['VETERANS DAY', 'THANK YOU, VETERANS'], greeting: 'VETERANS DAY - THANK YOU TO ALL WHO SERVED' },
    thanks: { title: '#ffe2a8', name: 'THANKSGIVING', day: ['HAPPY', 'THANKSGIVING!'], greeting: 'HAPPY THANKSGIVING!' },
    xmas: { title: '#ffffff', name: 'CHRISTMAS', day: ['MERRY', 'CHRISTMAS!'], greeting: 'MERRY CHRISTMAS!' }
};
const HOLIDAY_WINDOW_DAYS = 14;
// Kept for the engineer's menu preview list
const THEMES = Object.fromEntries(Object.keys(HOLIDAYS).map(k => [k, HOLIDAYS[k].title]));

// Day number for a calendar date (UTC-based, so daylight saving can't shift a count)
function dayNo(y, m, d) { return Math.round(Date.UTC(y, m, d) / 86400000); }

// Every holiday in year y, as day numbers
function holidayDates(y) {
    const easter = easterDate(y);
    const e = dayNo(y, easter.getMonth(), easter.getDate());
    const nthWeekday = (month, weekday, n) => { const first = new Date(y, month, 1).getDay(); return 1 + (weekday - first + 7) % 7 + (n - 1) * 7; };
    const lastMonday = month => { const last = new Date(y, month + 1, 0); return last.getDate() - (last.getDay() + 6) % 7; };
    return {
        newyear: dayNo(y, 0, 1), mardigras: e - 47, valentine: dayNo(y, 1, 14), stpat: dayNo(y, 2, 17), easter: e,
        memorial: dayNo(y, 4, lastMonday(4)), july4: dayNo(y, 6, 4), labor: dayNo(y, 8, nthWeekday(8, 1, 1)),
        halloween: dayNo(y, 9, 31), veterans: dayNo(y, 10, 11), thanks: dayNo(y, 10, nthWeekday(10, 4, 4)), xmas: dayNo(y, 11, 25)
    };
}

// The holiday whose 14-day window today falls in (the nearest one when two overlap), or null.
// Returns its look, how many days are left, the two banner lines and a ticker line.
function holiday(d) {
    let key = preview.theme, days = 0;
    if (!key) {
        const today = dayNo(d.getFullYear(), d.getMonth(), d.getDate());
        let best = null;
        for (const y of [d.getFullYear(), d.getFullYear() + 1]) {
            const dates = holidayDates(y);
            for (const k of Object.keys(dates)) {
                const left = dates[k] - today;
                if (left >= 0 && left <= HOLIDAY_WINDOW_DAYS && (best === null || left < best)) { best = left; key = k; }
            }
        }
        if (!key) return null;
        days = best;
    }
    const h = HOLIDAYS[key];
    return {
        theme: key, title: h.title, days,
        banner: days === 0 ? h.day : [h.name, days === 1 ? 'TOMORROW' : 'IN ' + days + ' DAYS'],
        greeting: days === 0 ? h.greeting : (days === 1 ? h.name + ' IS TOMORROW' : days + ' DAYS UNTIL ' + h.name)
    };
}

// Western Easter (Anonymous Gregorian algorithm)
function easterDate(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
}

function dateWords(d) { return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase(); }

// Header art: storm mode wins, then the holiday, then the normal header
function applyTheme() {
    const hol = holiday(today());
    // Storm mode first, then a holiday, then Arcade Mode's cabinet header
    const src = stormMode ? 'header_storm.png' : hol ? 'header_' + hol.theme + '.png' : settings.arcade ? 'header_arcade.png' : 'header.png';
    if (!$('header').src.endsWith(src)) $('header').src = src;
    $('title').style.color = stormMode ? '#ffffff' : hol ? hol.title : '#fff4b0';
    // Arcade Mode: pixel logo instead of the title text, CRT scanlines over everything
    $('title').style.display = settings.arcade ? 'none' : '';
    $('logo').style.display = settings.arcade ? '' : 'none';
    $('crt').style.display = settings.arcade ? '' : 'none';
    updateBanner();
}

// The middle of the header: the hurricane-season countdown, taking turns every 10 seconds with the
// holiday countdown while one is coming up. The alert badge takes the same spot during alerts.
function updateBanner() {
    const hol = holiday(today());
    const showHoliday = hol && Math.floor(Date.now() / 10000) % 2 === 0;
    const [a, b] = showHoliday ? hol.banner : nearAtlantic() ? seasonBanner() : yearSeasonBanner();
    $('season1').textContent = a;
    $('season2').textContent = b;
    $('season').style.display = alertActive ? 'none' : '';
}

// ---------- hourly voice ----------

let lastVoiceHour = -1;

// "It's 7 o'clock in Milton. 51 degrees and clear."
function hourlyVoice(n) {
    const h = n.getHours();
    if (!settings.voice || !data || n.getMinutes() !== 0 || h === lastVoiceHour) return;
    lastVoiceHour = h;
    if (isNight(n)) return;   // quiet during the dimming hours
    if (DEVICE_LOCATION && musicMode === 'off') return;   // the phone stays silent unless music is on
    speakTime(n);
}

function speakTime(n) {
    const h = n.getHours();
    const c = data.current;
    let s = 'It\'s ' + ((h % 12) || 12) + ' o\'clock in ' + data.loc.city + '. ' + fmtNum(c.temperature_2m) + ' degrees and ' + spoken(describe(c.weather_code)) + '.';
    if (stormMode) s += ' A ' + data.alerts[0].event + ' is in effect.';
    announce(s, false);
}

function spoken(cond) { return cond.toLowerCase().replace('t\'storms', 'thunderstorms').replace('w/', 'with'); }

// ---------- formatting helpers ----------

function fmtNum(n) { return n == null || isNaN(n) ? '--' : String(Math.round(n)); }
function pad2(n) { return String(n).padStart(2, '0'); }
function pctStr(arr, i) { return !arr || arr[i] == null ? '--' : fmtNum(arr[i]) + '%'; }

function precipPhrase(arr, i) {
    const p = arr ? arr[i] : null;
    return p == null || p < 20 ? '' : ' CHANCE OF PRECIPITATION ' + fmtNum(p) + ' PERCENT.';
}

function pressureStr(hpa) {
    if (hpa == null) return '--';
    const v = Math.round(hpa * 2.953);
    return Math.floor(v / 100) + '.' + pad2(v % 100) + ' IN';
}

function visStr(meters) {
    if (meters == null) return '--';
    const miles = meters / 1609.34;
    if (miles >= 10) return '10+ MI';
    if (miles < 1) return '< 1 MI';
    return Math.round(miles) + ' MI';
}

// METAR visibility arrives as a number or a string like "10+"
function metarVis(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'string') return v.includes('+') ? 10 : parseFloat(v);
    return v;
}

function windStr(speed, deg) {
    if (speed == null) return '--';
    const s = Math.round(speed);
    if (s < 1) return 'CALM';
    if (deg == null) return s + ' MPH';
    return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.floor((deg + 22.5) / 45) % 8] + ' ' + s + ' MPH';
}

const CONDITIONS = {
    0: 'CLEAR', 1: 'MOSTLY CLEAR', 2: 'PARTLY CLOUDY', 3: 'CLOUDY', 45: 'FOG', 48: 'FREEZING FOG',
    51: 'LIGHT DRIZZLE', 53: 'DRIZZLE', 55: 'HEAVY DRIZZLE', 56: 'FREEZING DRIZZLE', 57: 'FREEZING DRIZZLE',
    61: 'LIGHT RAIN', 63: 'RAIN', 65: 'HEAVY RAIN', 66: 'FREEZING RAIN', 67: 'FREEZING RAIN',
    71: 'LIGHT SNOW', 73: 'SNOW', 75: 'HEAVY SNOW', 77: 'SNOW GRAINS', 80: 'RAIN SHOWERS', 81: 'RAIN SHOWERS', 82: 'HEAVY SHOWERS',
    85: 'SNOW SHOWERS', 86: 'SNOW SHOWERS', 95: 'T\'STORMS', 96: 'T\'STORMS W/ HAIL', 99: 'T\'STORMS W/ HAIL'
};
function describe(code) { return code == null ? 'UNKNOWN' : CONDITIONS[code] || 'UNKNOWN'; }

function iconFor(code, isDay) {
    let name = 'cloudy';
    if (code != null) {
        if (code <= 1) name = isDay ? 'sun' : 'moon';
        else if (code === 2) name = isDay ? 'partly' : 'partly_night';
        else if (code === 3) name = 'cloudy';
        else if (code === 45 || code === 48) name = 'fog';
        else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) name = 'rain';
        else if ((code >= 71 && code <= 77) || code === 85 || code === 86) name = 'snow';
        else if (code >= 95) name = 'thunder';
    }
    return (settings.arcade ? 'px_' : 'wx_') + name + '.png';   // pixel-art icons in Arcade Mode
}

function aqiStr(v) {
    if (v == null) return '--';
    const n = fmtNum(v);
    if (v <= 50) return n + ' GOOD';
    if (v <= 100) return n + ' MODERATE';
    if (v <= 150) return n + ' SENSITIVE';
    if (v <= 200) return n + ' UNHEALTHY';
    if (v <= 300) return n + ' V.UNHEALTHY';
    return n + ' HAZARDOUS';
}

function uvLevel(v) {
    if (v < 3) return 'LOW';
    if (v < 6) return 'MODERATE';
    if (v < 8) return 'HIGH';
    if (v < 11) return 'VERY HIGH';
    return 'EXTREME';
}

function dayName(dateStr) {
    return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
}
function minutesOf(iso) { return parseInt(iso.substr(11, 2), 10) * 60 + parseInt(iso.substr(14, 2), 10); }
function to12(h, mins) { return ((h % 12) || 12) + ':' + pad2(mins) + ' ' + (h >= 12 ? 'PM' : 'AM'); }
function clock12(iso) { return to12(parseInt(iso.substr(11, 2), 10), parseInt(iso.substr(14, 2), 10)); }
function hourLabel(iso) { const h = parseInt(iso.substr(11, 2), 10); return ((h % 12) || 12) + ' ' + (h >= 12 ? 'PM' : 'AM'); }
function timeNow() { const n = localTime(); return to12(n.getHours(), n.getMinutes()); }

// Moon phase at the given date, e.g. "WAXING GIBBOUS 72%"
function moonStr(dateStr) {
    const synodic = 29.530588853;
    // Reference new moon: 2000-01-06 18:14 UTC
    const days = (Date.parse(dateStr + 'T18:00:00Z') / 1000 - 947182440) / 86400;
    const age = days - Math.floor(days / synodic) * synodic;
    const lit = Math.round((1 - Math.cos(2 * Math.PI * age / synodic)) / 2 * 100);
    const names = ['NEW MOON', 'WAXING CRESCENT', 'FIRST QUARTER', 'WAXING GIBBOUS', 'FULL MOON', 'WANING GIBBOUS', 'LAST QUARTER', 'WANING CRESCENT', 'NEW MOON'];
    return names[Math.round(age / synodic * 8)] + ' ' + lit + '%';
}

// Minutes between sunrise/sunset and civil twilight (sun 6 degrees below horizon)
function twilightOffset(latDeg, dateStr) {
    const start = new Date(dateStr.substr(0, 4) + '-01-01T00:00:00');
    const doy = Math.round((new Date(dateStr + 'T00:00:00') - start) / 86400000) + 1;
    const rad = Math.PI / 180;
    const dec = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * rad;
    const lat = latDeg * rad;
    const hourAngle = alt => {
        const x = (Math.sin(alt) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec));
        return Math.acos(Math.max(-1, Math.min(1, x)));
    };
    return Math.round((hourAngle(-6 * rad) - hourAngle(-0.833 * rad)) / rad * 4);
}

function distanceMi(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
    const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
    return (Math.atan2(y, x) / rad + 360) % 360;
}

function compass(deg) {
    if (deg == null) return '';
    return ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.floor((deg + 11.25) / 22.5) % 16];
}

// ---------- clock, pages, ticker ----------

function tickClock() {
    const n = localTime();
    const h = n.getHours();
    $('clock').textContent = ((h % 12) || 12) + ':' + pad2(n.getMinutes()) + ':' + pad2(n.getSeconds()) + ' ' + (h >= 12 ? 'PM' : 'AM');
    $('date').textContent = n.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase() + ' ' +
        n.toLocaleDateString('en-US', { month: 'short' }).toUpperCase() + ' ' + n.getDate();
    // Flash the header badge while an alert is active
    if (alertActive) $('alertBadge').style.display = $('alertBadge').style.display === 'none' ? '' : 'none';
    // Night dimming
    $('dimmer').style.opacity = settings.dimLevel > 0 && (settings.dimNow || isNight(n)) ? settings.dimLevel : 0;
    // The header banner takes turns between the hurricane and holiday countdowns
    if (n.getSeconds() % 10 === 0) updateBanner();
    if (n.getSeconds() === 0) {
        applyTheme();   // holidays and the countdown change at midnight
        hourlyVoice(n);
        // Night starts or ends: radar and satellite leave or rejoin the rotation
        if (isNight(n) !== lastNight) { lastNight = isNight(n); if (data) reorder(); }
    }
    // 3:00 AM: "CONTINUE? 10... 9..." in the corner, then it goes away
    const cont = h === 3 && n.getMinutes() === 0 && n.getSeconds() <= 10;
    $('continue').style.display = cont ? '' : 'none';
    if (cont) $('continueNum').textContent = String(10 - n.getSeconds());
}

let pageTimer = null;

function showPage(i) {
    const key = order[i];
    Object.keys(groups).forEach(k => { groups[k].style.display = k === key ? 'block' : 'none'; });
    $('pageTitle').textContent = key === 'radar' && !atHome() ? 'LOCAL RADAR' : PAGE_DEFS[key].title;
    pageIdx = i;
    clearTimeout(pageTimer);
    pageTimer = setTimeout(() => showPage((pageIdx + 1) % order.length), PAGE_DEFS[key].secs * settings.pageTime * 1000);
    clearInterval(radarTimer);
    clearInterval(satTimer);
    // Load radar / satellite pictures for this page, and for the next page so they're ready in time
    const next = order[(i + 1) % order.length];
    if (key === 'radar' || next === 'radar') ensureRadar();
    if (key === 'satellite' || next === 'satellite') ensureSatellite();
    for (const k of Object.keys(LOOPS)) {
        const lp = LOOPS[k];
        clearInterval(lp.timer);
        if (key === k || next === k) lp.ensure();
        if (key === k) { lp.step = 0; lp.show(0); lp.timer = setInterval(() => lp.tick(), lp.ms); }
    }
    if (key === 'radar') {
        radarStep = 0;
        showRadarFrame(0);
        radarTimer = setInterval(onRadarTick, 600);
    } else if (key === 'satellite') {
        satStep = 0;
        showSatFrame(0);
        satTimer = setInterval(onSatTick, 700);
    }
}

let tickerAnim = null;
// Retro Radio's line joins the weather ticker (tickerBase) at the end of a pass (updateRadioLine)
let tickerBase = null, tickerShown = '', tickerNext = null, tickerSwap = null;

function setTicker(text) {
    tickerShown = text;
    tickerNext = null;
    clearTimeout(tickerSwap);
    tickerSwap = null;
    const t = $('ticker');
    t.textContent = text + ' '.repeat(10);
    const w = t.offsetWidth;
    if (tickerAnim) tickerAnim.cancel();
    tickerAnim = t.animate([{ transform: 'translateX(1920px)' }, { transform: `translateX(${-w}px)` }],
        { duration: (1920 + w) / 200 * 1000, iterations: Infinity, easing: 'linear' });
}

let toastTimer = null;

function showToast(text) {
    $('toastText').textContent = text;
    $('toast').style.display = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').style.display = 'none'; }, 3000);
}

// ---------- music ----------

const audio = new Audio();
const chime = new Audio('chime.wav');
const powerup = new Audio('powerup.wav');
// The phone starts with music off; the TV starts with all songs
let musicMode = store('musicMode') || (DEVICE_LOCATION ? 'off' : 'all');
if (!musicModes().includes(musicMode)) musicMode = DEVICE_LOCATION ? 'off' : 'all';
let songIdx = 0;
let appPaused = false;

function playSong(i, loop) {
    songIdx = i;
    audio.src = SONGS[i].src;
    audio.loop = loop;
    audio.play().catch(e => log('music: ' + e));
}

// "All songs" plays the songs available right now in turn (the chiptune only in Arcade Mode)
function nextSongIdx(i) {
    for (let k = 1; k <= SONGS.length; k++) {
        const j = (i + k) % SONGS.length;
        if (settings.arcade || !SONGS[j].arcade) return j;
    }
    return 0;
}

function applyMusicMode(announce) {
    const mode = musicMode;
    audio.pause();
    // The radio and the songs never play at the same time
    if (mode === 'radio') { radioStart(radioStation); return; }
    radioStopAudio();
    if (mode === 'off') {
        if (announce) showToast('MUSIC OFF');
        return;
    }
    if (mode === 'all') {
        // Each song plays, then the next one takes over
        playSong(0, false);
        if (announce) showToast('MUSIC: ALL SONGS');
    } else {
        const k = Number(mode) - 1;
        playSong(k, true);
        if (announce) showToast('SONG ' + mode + ': ' + SONGS[k].name);
    }
}

audio.addEventListener('ended', () => {
    if (musicMode !== 'all') return;
    const next = nextSongIdx(songIdx);
    playSong(next, false);
    showToast('NOW PLAYING: ' + SONGS[next].name);
});

function toggleMusic() {
    const list = musicModes();
    musicMode = list[(list.indexOf(musicMode) + 1) % list.length];
    store('musicMode', musicMode);
    applyMusicMode(true);
}

window.onAppPause = () => { appPaused = true; audio.pause(); radio.pause(); };
window.onAppResume = () => {
    if (!appPaused) return;
    appPaused = false;
    // A live stream picks up where the station is now, not where it was paused
    if (musicMode === 'radio') radioStart(radioStation);
    else if (musicMode !== 'off') audio.play().catch(() => {});
};

// ---------- Retro Radio ----------
// The Roku Launcher's Retro Radio: SomaFM's stations, 6 presets, and the free Radio Browser directory
// by genre. It's one of the Play/Pause music choices, plays only while Retro Weather is on screen,
// and the ticker names the station and song. Hold OK (Shield) or tap FM (phone) for the picker.

const radio = new Audio();
const RADIO_GENRES = ['JAZZ', 'LOUNGE', 'CLASSICAL', 'AMBIENT', 'CHILLOUT', 'BLUES', 'ROCK', '80S', 'OLDIES', 'COUNTRY', 'SOUL', 'NEWS'];
const RADIO_TABS = ['SOMAFM', 'PRESETS', 'GENRES'];
// Office hours: the radio stops for the day at this time (OFF at home by default)
const RADIO_STOPS = ['OFF', '2:00 PM', '2:30 PM', '3:00 PM', '3:30 PM', '4:00 PM', '4:30 PM', '5:00 PM', '5:30 PM',
    '6:00 PM', '7:00 PM', '8:00 PM', '9:00 PM', '10:00 PM', '11:00 PM'];
const RADIO_ROWS = 10;   // stations on screen at once
const RADIO_MAX_PRESETS = 6;
const FIRST_STATION = 'groovesalad';

function loadJson(key, fallback) {
    try { return JSON.parse(store(key)) || fallback; } catch (e) { return fallback; }
}

let radioStation = loadJson('radioLast', null);   // {id, name, genre, note, pls (SomaFM) or url (directory)}
let radioPresets = loadJson('radioPresets', []);
let radioStopAt = RADIO_STOPS.includes(store('radioStop')) ? store('radioStop') : 'OFF';
let radioState = 'off';   // off, starting, playing, error
let radioSong = '';
let radioPlayId = 0;   // bumped on every start/stop, so a slow lookup for an old station is ignored
let songTimer = null;
let somaList = null, genreList = [], genreName = '';
let radioOpen = false, radioTab = 0, radioSel = 0, radioFirst = 0, radioMsg = '';

function oneLine(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > 64 ? s.slice(0, 61) + '...' : s;
}

// SomaFM's stations, most listeners first; each plays from its MP3 playlist
async function loadSoma() {
    if (somaList) return somaList;
    const j = await getJson('https://somafm.com/channels.json');
    if (!j || !j.channels) return null;
    somaList = j.channels.map(c => {
        const pl = (c.playlists || []).find(q => q.format === 'mp3');
        return pl && {
            id: c.id, name: String(c.title).toUpperCase(), genre: String(c.genre || '').replace(/\|/g, ', ').toUpperCase(),
            listeners: Number(c.listeners) || 0, note: oneLine(c.description).toUpperCase(), pls: pl.url
        };
    }).filter(Boolean).sort((a, b) => b.listeners - a.listeners);
    return somaList;
}

// The 40 most-played Radio Browser stations for a genre, MP3 and AAC only (HLS isn't sure to play here)
async function loadGenre(tag) {
    const j = await getJson('https://de1.api.radio-browser.info/json/stations/search?tag=' + encodeURIComponent(tag.toLowerCase()) +
        '&limit=80&hidebroken=true&order=clickcount&reverse=true');
    if (!Array.isArray(j)) return null;
    const out = [];
    for (const s of j) {
        const codec = String(s.codec || '').toUpperCase(), u = String(s.url_resolved || '');
        if (!u || s.hls === 1 || /\.m3u8(\?|$)/i.test(u) || !(codec === 'MP3' || codec.startsWith('AAC'))) continue;
        out.push({
            id: 'rb:' + s.stationuuid, name: oneLine(s.name).toUpperCase(), genre: tag,
            note: ((s.countrycode || '') + '  ' + codec + (s.bitrate ? ' ' + s.bitrate + ' KBPS' : '')).trim(), url: u
        });
        if (out.length >= 40) break;
    }
    return out;
}

// Plays a station (or, with none yet, SomaFM's Groove Salad)
async function radioStart(st) {
    const id = ++radioPlayId;
    audio.pause();
    radioState = 'starting';
    radioSong = '';
    clearInterval(songTimer);
    songTimer = null;
    if (!st) {
        const list = await loadSoma();
        if (id !== radioPlayId) return;
        st = list && (list.find(s => s.id === FIRST_STATION) || list[0]);
        if (!st) { radioFailed('COULDN\'T REACH SOMAFM'); return; }
    }
    radioStation = st;
    store('radioLast', JSON.stringify(st));
    updateRadioLine();
    renderRadio();
    let url = st.url;
    if (!url && st.pls) {
        const m = /^File1=(.+)$/mi.exec(await get(st.pls));
        url = m ? m[1].trim() : '';
    }
    if (id !== radioPlayId) return;   // another station was picked meanwhile
    if (!url) { radioFailed('COULDN\'T PLAY THIS STATION'); return; }
    radio.src = url;
    radio.play().catch(e => { if (id === radioPlayId && e.name !== 'AbortError') { log('radio: ' + e); radioFailed('COULDN\'T PLAY THIS STATION'); } });
    showToast('RETRO RADIO: ' + st.name);
    fetchRadioSong();
    songTimer = setInterval(fetchRadioSong, 20000);
}

function radioStopAudio() {
    radioPlayId++;
    if (radioState === 'off') return;
    radioState = 'off';
    radioSong = '';
    clearInterval(songTimer);
    songTimer = null;
    radio.pause();
    radio.removeAttribute('src');
    radio.load();
    updateRadioLine();
    renderRadio();
}

function radioFailed(msg) {
    radioState = 'error';
    clearInterval(songTimer);
    songTimer = null;
    showToast(msg);
    updateRadioLine();
    renderRadio();
}

radio.addEventListener('playing', () => { if (radioState === 'starting') { radioState = 'playing'; renderRadio(); } });
radio.addEventListener('error', () => {
    if (radioState === 'off' || !radio.getAttribute('src')) return;
    log('radio error: ' + (radio.error ? radio.error.code : '?'));
    radioFailed('COULDN\'T PLAY THIS STATION');
});

// What song is on, for SomaFM stations (the directory's stations don't say)
async function fetchRadioSong() {
    const st = radioStation;
    if (musicMode !== 'radio' || appPaused || !st || st.id.startsWith('rb:')) return;
    const r = await httpGet('https://somafm.com/songs/' + st.id + '.json');
    if (r.code !== 200 || radioStation !== st || musicMode !== 'radio') return;
    try {
        const s = JSON.parse(r.body).songs[0];
        const song = s && s.artist ? (s.artist + ' - ' + s.title).toUpperCase() : '';
        if (song !== radioSong) { radioSong = song; updateRadioLine(); renderRadio(); }
    } catch (e) { /* no song info this time */ }
}

// "NOW ON RETRO RADIO: GROOVE SALAD ... NOW PLAYING: ARTIST - TITLE", or '' when the radio is off
function radioLine() {
    if (musicMode !== 'radio' || !radioStation || radioState === 'off' || radioState === 'error') return '';
    return 'NOW ON RETRO RADIO: ' + radioStation.name + (radioSong ? ' ... NOW PLAYING: ' + radioSong : '');
}

function withRadio(t) {
    const line = radioLine();
    return line ? t.replace(/ \.\.\.$/, '') + ' ... ' + line + ' ...' : t;
}

// The station or song changed: the new text joins the ticker when this pass ends, so it doesn't jump.
// Not while a status message ("PLEASE STAND BY", "UPDATE FAILED") is scrolling.
function updateRadioLine() {
    if (tickerBase === null || !tickerShown.startsWith(tickerBase)) return;
    const next = withRadio(tickerBase);
    tickerNext = next === tickerShown ? null : next;
    if (!tickerNext || tickerSwap || !tickerAnim) return;
    const dur = tickerAnim.effect.getTiming().duration;
    const left = dur - ((tickerAnim.currentTime || 0) % dur);
    tickerSwap = setTimeout(() => {
        tickerSwap = null;
        const t = tickerNext;
        tickerNext = null;
        if (t && t !== tickerShown) setTicker(t);
    }, left);
}

// Picks a station from the picker or the presets, turning the radio on if it was off
function chooseStation(st) {
    if (musicMode !== 'radio') { musicMode = 'radio'; store('musicMode', 'radio'); }
    radioStart(st);
}

function togglePreset(st) {
    const i = radioPresets.findIndex(p => p.id === st.id);
    if (i >= 0) {
        radioPresets.splice(i, 1);
        showToast('REMOVED FROM PRESETS: ' + st.name);
    } else if (radioPresets.length >= RADIO_MAX_PRESETS) {
        showToast('PRESETS ARE FULL: REMOVE ONE FIRST');
        return;
    } else {
        radioPresets.push(st);
        showToast('ADDED TO PRESETS: ' + st.name);
    }
    store('radioPresets', JSON.stringify(radioPresets));
}

// Rewind/Fast-forward: the previous or next preset
function stepPreset(dir) {
    if (!radioPresets.length) { showToast(DEVICE_LOCATION ? 'NO PRESETS YET: TAP FM FOR RETRO RADIO' : 'NO PRESETS YET: HOLD OK FOR RETRO RADIO'); return; }
    const n = radioPresets.length;
    let i = radioStation ? radioPresets.findIndex(p => p.id === radioStation.id) : -1;
    i = i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n;
    chooseStation(radioPresets[i]);
}

// Office hours: in the half hour after the stop time the radio turns off for the day
// (only that half hour, so turning it back on later in the evening still works)
function checkRadioStop() {
    if (musicMode !== 'radio' || radioStopAt === 'OFF') return;
    const [hm, ap] = radioStopAt.split(' ');
    const [h, mins] = hm.split(':').map(Number);
    const stop = (h % 12 + (ap === 'PM' ? 12 : 0)) * 60 + mins;
    const d = localTime(), now = d.getHours() * 60 + d.getMinutes();
    if (now < stop || now >= stop + 30) return;
    musicMode = 'off';
    store('musicMode', 'off');
    applyMusicMode(false);
    showToast('RETRO RADIO STOPPED FOR THE DAY AT ' + radioStopAt);
}
setInterval(checkRadioStop, 30000);

// ---------- Retro Radio picker ----------

function radioItems() {
    if (radioTab === 0) return somaList || [];
    if (radioTab === 1) return radioPresets;
    if (!genreName) return RADIO_GENRES.map(g => ({ id: 'genre', name: g, note: 'FROM THE FREE RADIO BROWSER DIRECTORY' }));
    return genreList;
}

function openRadio() {
    if (engOpen) closeEng();
    radioOpen = true;
    if (window.Android && Android.setMenuOpen) Android.setMenuOpen(true);
    $('radio').style.display = '';
    radioTab = 0;
    radioMsg = somaList ? '' : 'TUNING IN TO SOMAFM...';
    selectPlaying();
    renderRadio();
    if (!somaList) {
        loadSoma().then(list => {
            radioMsg = list ? '' : 'COULDN\'T REACH SOMAFM';
            if (radioTab === 0) selectPlaying();
            renderRadio();
        });
    }
}

function closeRadio() {
    radioOpen = false;
    if (window.Android && Android.setMenuOpen) Android.setMenuOpen(false);
    $('radio').style.display = 'none';
}

// Starts the list on the station that's playing
function selectPlaying() {
    const items = radioItems();
    const i = radioStation ? items.findIndex(s => s.id === radioStation.id) : -1;
    radioSel = Math.max(0, i);
    radioFirst = Math.max(0, radioSel - Math.floor(RADIO_ROWS / 2));
}

function radioScroll(by) {
    const n = radioItems().length;
    radioSel = Math.max(0, Math.min(n - 1, radioSel + by));
    if (radioSel < radioFirst) radioFirst = radioSel;
    if (radioSel >= radioFirst + RADIO_ROWS) radioFirst = radioSel - RADIO_ROWS + 1;
    renderRadio();
}

function radioSetTab(t) {
    radioTab = (t + RADIO_TABS.length) % RADIO_TABS.length;
    radioMsg = radioTab === 1 && !radioPresets.length ? (DEVICE_LOCATION ? 'NO PRESETS YET: TAP THE STATION THAT\'S PLAYING TO ADD IT' : 'NO PRESETS YET: PRESS OK ON THE STATION THAT\'S PLAYING TO ADD IT') : '';
    selectPlaying();
    renderRadio();
}

// OK (or a tap) on a list row
function radioChoose(it) {
    if (!it) return;
    if (it.id === 'genre') {
        const tag = it.name;
        genreName = tag;
        genreList = [];
        radioMsg = 'LOADING ' + tag + ' STATIONS...';
        radioSel = 0;
        radioFirst = 0;
        renderRadio();
        loadGenre(tag).then(list => {
            if (genreName !== tag) return;
            genreList = list || [];
            radioMsg = !list ? 'COULDN\'T REACH THE STATION DIRECTORY' : list.length ? '' : 'NO PLAYABLE STATIONS FOR ' + tag;
            renderRadio();
        });
        return;
    }
    // OK again on the station that's playing adds it to the presets, or takes it off
    if (musicMode === 'radio' && radioStation && radioStation.id === it.id && radioState !== 'error') {
        togglePreset(it);
        if (radioTab === 1) radioScroll(0); else renderRadio();
        return;
    }
    chooseStation(it);
}

function radioKey(name) {
    if (name === 'back' || name === 'menu') {
        if (radioTab === 2 && genreName) { genreName = ''; radioMsg = ''; selectPlaying(); renderRadio(); }
        else closeRadio();
    } else if (name === 'up') radioScroll(-1);
    else if (name === 'down') radioScroll(1);
    else if (name === 'left') radioSetTab(radioTab - 1);
    else if (name === 'right') radioSetTab(radioTab + 1);
    else if (name === 'ok') radioChoose(radioItems()[radioSel]);
    else if (name === 'play') { toggleRadio(); renderRadio(); }
    else if (name === 'rew' || name === 'ff') stepPreset(name === 'ff' ? 1 : -1);
}

// Play/Pause inside the picker: the radio off, or back on with the last station
function toggleRadio() {
    if (musicMode === 'radio') { musicMode = 'off'; store('musicMode', 'off'); applyMusicMode(true); }
    else chooseStation(radioStation);
}

function renderRadio() {
    if (!radioOpen) return;
    const e = $('radio');
    e.textContent = '';
    const tap = (el, act) => { el.dataset.act = act; el.style.pointerEvents = 'auto'; return el; };
    label(e, 0, 14, 48, YELLOW, 1680, 'center').textContent = 'RETRO RADIO';
    if (DEVICE_LOCATION) tap(label(e, 1460, 18, 36, WHITE, 190, 'right'), 'close').textContent = 'X CLOSE';
    RADIO_TABS.forEach((t, i) => {
        const x = 390 + i * 310, sel = i === radioTab;
        if (sel) box(e, x, 118, 280, 5, YELLOW);
        tap(label(e, x, 76, 36, sel ? YELLOW : CYAN, 280, 'center'), 'tab' + i).textContent = t;
    });
    const items = radioItems();
    if (items.length) {
        const last = Math.min(items.length, radioFirst + RADIO_ROWS);
        const where = radioTab === 2 && genreName ? genreName + '  ' : '';
        label(e, 1180, 84, 24, CYAN, 460, 'right').textContent = where + (radioFirst + 1) + '-' + last + ' OF ' + items.length;
    }
    for (let r = 0; r < RADIO_ROWS; r++) {
        const i = radioFirst + r, it = items[i];
        if (!it) break;
        const y = 138 + r * 44, sel = i === radioSel;
        const on = musicMode === 'radio' && radioStation && radioStation.id === it.id;
        tap(box(e, 20, y, 1640, 44, sel ? YELLOW : 'transparent'), 'row' + i);
        const nm = tap(label(e, 40, y + 4, 32, sel ? '#101030' : on ? YELLOW : WHITE, 820), 'row' + i);
        nm.classList.remove('sh');
        nm.textContent = (on ? '♪ ' : '') + it.name;
        const nt = tap(label(e, 880, y + 9, 24, sel ? '#101030' : CYAN, 760, 'right'), 'row' + i);
        nt.classList.remove('sh');
        nt.textContent = it.genre && it.id !== 'genre' && radioTab !== 2 ? it.genre : it.note || '';
    }
    if (radioMsg) label(e, 0, items.length ? 600 : 330, 36, items.length ? CYAN : WHITE, 1680, 'center').textContent = radioMsg;

    // Now playing
    const np = box(e, 20, 586, 1640, 140, 'rgba(5,10,48,.92)');
    np.style.border = '3px solid ' + YELLOW;
    const st = radioStation;
    const on = musicMode === 'radio';
    const state = !on || !st ? 'RADIO OFF' : radioState === 'starting' ? 'TUNING IN: ' + st.name : radioState === 'error' ? 'COULDN\'T PLAY: ' + st.name : 'NOW PLAYING: ' + st.name;
    label(e, 44, 596, 36, on && radioState !== 'error' ? YELLOW : radioState === 'error' && on ? RED : WHITE, 1590).textContent = state;
    const preset = on && st ? radioPresets.findIndex(p => p.id === st.id) : -1;
    const detail = !on || !st ? (st ? 'LAST STATION: ' + st.name : 'PICK A STATION TO START') :
        radioSong ? radioSong : st.note || st.genre || '';
    label(e, 44, 642, 30, WHITE, 1590).textContent = detail + (preset >= 0 ? '    (PRESET ' + (preset + 1) + ')' : '');
    label(e, 44, 684, 22, CYAN, 1590).textContent = DEVICE_LOCATION
        ? 'TAP A STATION TO PLAY - TAP IT AGAIN: ADD/REMOVE PRESET - SWIPE UP/DOWN: SCROLL - X: CLOSE'
        : 'OK PLAYS - OK AGAIN: ADD/REMOVE PRESET - LEFT/RIGHT: LISTS - PLAY/PAUSE: RADIO ON/OFF - REW/FF: PRESETS - BACK: CLOSE';
}

// Phone: taps on tabs, rows and X; swipe up/down scrolls the list
function setupRadioTouch() {
    const e = $('radio');
    let start = null;
    e.addEventListener('touchstart', ev => {
        const t = ev.changedTouches[0];
        start = { x: t.clientX, y: t.clientY, scale: e.getBoundingClientRect().width / 1680 };
    }, { passive: true });
    e.addEventListener('touchend', ev => {
        ev.stopPropagation();
        ev.preventDefault();
        if (!start) return;
        const t = ev.changedTouches[0];
        const dy = (t.clientY - start.y) / start.scale, dx = (t.clientX - start.x) / start.scale;
        start = null;
        if (Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx)) {
            // Drag up to see further down the list
            const rows = Math.round(-dy / 44);
            const n = radioItems().length;
            radioFirst = Math.max(0, Math.min(Math.max(0, n - RADIO_ROWS), radioFirst + rows));
            radioSel = Math.max(radioFirst, Math.min(radioFirst + RADIO_ROWS - 1, radioSel));
            renderRadio();
            return;
        }
        if (Math.abs(dx) > 15 || Math.abs(dy) > 15) return;
        const el = ev.target.closest && ev.target.closest('[data-act]');
        const act = el ? el.dataset.act : '';
        if (act === 'close') closeRadio();
        else if (act.startsWith('tab')) radioSetTab(Number(act.slice(3)));
        else if (act.startsWith('row')) {
            radioSel = Number(act.slice(3));
            radioChoose(radioItems()[radioSel]);
            renderRadio();
        }
    });
}

// ---------- alert chime and speech ----------

let unmuteTimer = null;

// Chime and read aloud any alert not announced before (remembered between launches)
function announceNewAlerts(alerts) {
    if (!alerts) return;
    alerts = alerts.filter(a => a.id !== 'preview');
    const seen = new Set(store('seenAlerts').split('|').filter(Boolean));
    const fresh = alerts.filter(a => !seen.has(a.id));
    // Only alerts still active are kept, so the list never grows
    store('seenAlerts', alerts.map(a => a.id).join('|'));
    if (!fresh.length) return;
    let speech = 'National Weather Service alert. ' + fresh[0].headline + '.';
    if (fresh.length > 1) speech += ' Also in effect: ' + fresh.slice(1).map(a => a.event).join(', ') + '.';
    announce(speech);
}

function announce(speech, withChime = true) {
    log('announcing: ' + speech);
    audio.muted = true;
    radio.muted = true;
    if (withChime) {
        chime.currentTime = 0;
        chime.play().catch(() => {});
    }
    // Let the chime finish, then speak; the music comes back when speech ends (or after 40 s regardless)
    setTimeout(() => { if (window.Android) Android.speak(speech); else window.onSpeechDone(); }, withChime ? 2200 : 400);
    clearTimeout(unmuteTimer);
    unmuteTimer = setTimeout(() => { audio.muted = false; radio.muted = false; }, 40000);
}

window.onSpeechDone = () => {
    clearTimeout(unmuteTimer);
    audio.muted = false;
    radio.muted = false;
};

// ---------- data refresh ----------

let refreshTimer = null;
let nextRefreshAt = null;
let fetching = false;
let refetchWanted = false;   // the location changed while a refresh was running

// force = fetch every source now (OK button, double-tap, engineer's menu)
async function refresh(force) {
    if (fetching) { refetchWanted = true; return; }
    fetching = true;
    clearTimeout(refreshTimer);
    try {
        const r = await fetchAll(force === true);
        const firstLoad = !data;
        const hadAlert = alertActive, hadStorm = stormMode;
        const moved = data ? distanceMi(data.loc.lat, data.loc.lon, r.loc.lat, r.loc.lon) > 5 : false;
        // Keep the last good extras if this refresh couldn't get them (same place only)
        if (data && !moved) for (const key of ['metar', 'kp', 'aqi', 'marine', 'surf', 'tropical', 'regional', 'tides', 'tfrs', 'history']) if (r[key] == null && data[key] != null) r[key] = data[key];
        data = r;
        render(r);
        $('status').style.display = 'none';
        $('pages').style.display = 'block';
        if (firstLoad || moved || hadAlert !== alertActive || hadStorm !== stormMode) showPage(0);
        // Storm mode checks every 2 minutes; at night (screen dimmed) every 30
        const wait = (stormMode ? STORM_REFRESH_SECS : isNight() ? NIGHT_REFRESH_SECS : REFRESH_SECS) * 1000;
        refreshTimer = setTimeout(refresh, wait);
        nextRefreshAt = new Date(Date.now() + wait);
    } catch (e) {
        log('refresh failed: ' + e.message);
        if (!data) $('status').textContent = e.message + ' - RETRYING...';
        setTicker('WEATHER UPDATE FAILED: ' + e.message + ' ... WILL TRY AGAIN SHORTLY');
        refreshTimer = setTimeout(refresh, (data ? 120 : 30) * 1000);
    }
    fetching = false;
    if (refetchWanted) { refetchWanted = false; refresh(); }
}

// ---------- device location (phone) ----------

const STATES = {
    Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT',
    Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL',
    Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD',
    Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT',
    Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
    'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA',
    'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT',
    Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
    'Puerto Rico': 'PR'
};

let haveDeviceLocation = false;
let deviceLoc = null;   // the phone's last reported location, kept while a ZIP code is set

// From MainActivity: the phone's position and town name; refetch when it really moved
window.onLocation = loc => {
    deviceLoc = {
        lat: loc.lat, lon: loc.lon,
        city: loc.city || 'YOUR LOCATION',
        region: STATES[loc.region] || loc.region || ''
    };
    if (pickedLoc) return;   // a ZIP code set in the engineer's menu wins over the device
    const first = !haveDeviceLocation;
    const moved = distanceMi(LOC.lat, LOC.lon, loc.lat, loc.lon);
    haveDeviceLocation = true;
    LOC = Object.assign({}, deviceLoc);
    log(`location: ${LOC.city}, ${LOC.region} (${LOC.lat.toFixed(3)}, ${LOC.lon.toFixed(3)})`);
    if (first || moved > 3) refresh();
};

// Location permission refused or unavailable: show the home forecast instead
window.onLocationDenied = () => {
    if (haveDeviceLocation || pickedLoc) return;
    showToast('LOCATION OFF - SHOWING ' + HOME.city.toUpperCase() + ', ' + HOME.region);
    if (!data) refresh();
};

// ---------- touch (phone) ----------

function setupTouch() {
    document.addEventListener('contextmenu', e => e.preventDefault());
    // Music button on the ticker bar; a long press runs the alert test
    const btn = document.createElement('div');
    btn.className = 'abs sh';
    Object.assign(btn.style, {
        left: '1806px', top: '982px', width: '96px', height: '86px', lineHeight: '86px', textAlign: 'center',
        fontSize: '58px', color: YELLOW, background: 'rgba(5,10,48,.92)', border: '4px solid ' + YELLOW, borderRadius: '14px'
    });
    btn.textContent = '♪';
    $('stage').appendChild(btn);
    const fm = btn.cloneNode();
    fm.style.left = '1696px';
    fm.style.fontSize = '44px';
    fm.textContent = 'FM';
    $('stage').appendChild(fm);
    fm.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    fm.addEventListener('touchend', e => { e.stopPropagation(); e.preventDefault(); if (!engOpen) openRadio(); });
    setupRadioTouch();
    let pressTimer = null, longPress = false;
    btn.addEventListener('touchstart', e => {
        e.stopPropagation();
        longPress = false;
        // A long press opens the engineer's menu (its tests include the alert test)
        pressTimer = setTimeout(() => { longPress = true; window.onRemote('eng'); }, 700);
    }, { passive: true });
    btn.addEventListener('touchend', e => {
        e.stopPropagation();
        e.preventDefault();
        clearTimeout(pressTimer);
        if (!longPress) window.onRemote('play');
    });

    // Swipe left/right changes pages; double-tap refreshes
    let start = null, lastTap = 0;
    document.addEventListener('touchstart', e => {
        const t = e.changedTouches[0];
        start = { x: t.clientX, y: t.clientY };
    }, { passive: true });
    document.addEventListener('touchend', e => {
        if (!start) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - start.x, dy = t.clientY - start.y;
        start = null;
        if (engOpen || radioOpen) return;   // the menu's rows and the radio picker handle their own taps
        if (bootShowing()) { endBoot(); return; }
        // Konami Code on the phone: swipe up, up, down, down, left, right, left, right, then tap twice
        if (Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx)) { konamiStep(dy < 0 ? 'up' : 'down'); return; }
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
            if (konamiStep(dx < 0 ? 'left' : 'right')) return;
            window.onRemote(dx < 0 ? 'right' : 'left');
        } else if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && codePos >= 8) {
            konamiStep(KONAMI[codePos]);   // the two taps are B and A
        } else if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
            const now = Date.now();
            if (now - lastTap < 350) { lastTap = 0; window.onRemote('ok'); } else lastTap = now;
        }
    });
}

// ---------- Konami Code and Arcade Mode ----------

let codePos = 0, codeAt = 0;

// Feeds one button press to the code; returns true if the press belongs to the code
// (so Left/Right inside the code don't flip pages). Up and Down have no other job.
function konamiStep(name) {
    const now = Date.now();
    if (now - codeAt > 4000) codePos = 0;
    codeAt = now;
    if (name === KONAMI[codePos]) {
        codePos++;
        if (codePos === KONAMI.length) { codePos = 0; onCheat(); return true; }
        return name === 'up' || name === 'down' || codePos > 4;
    }
    // A wrong press starts over (an extra Up still counts as the start)
    codePos = name === 'up' ? (codePos === 2 ? 2 : 1) : 0;
    return name === 'up' || name === 'down';
}

function onCheat() {
    if (!settings.arcade) {
        setArcade(true);
        showToast('CHEAT ACTIVATED - 30 LIVES ADDED');
    } else {
        setArcade(false);
        showToast('CHEATER! LIVES ALREADY MAXED - ARCADE OFF');
    }
}

function setArcade(on) {
    settings.arcade = on;
    store('arcade', on ? 'on' : 'off');
    powerup.currentTime = 0;
    powerup.play().catch(() => {});
    // The chiptune is only in the music cycle in Arcade Mode
    if (!musicModes().includes(musicMode)) { musicMode = 'all'; store('musicMode', musicMode); applyMusicMode(false); }
    applyTheme();
    // Refetch so the High Scores page has data, and redraw with the new icons and ticker
    if (data) refresh();
}

// Fake system boot when the app starts in Arcade Mode; any button skips it
let bootTimers = [];

function runBoot() {
    const lines = ['RETRO WEATHER SYSTEMS © 1986', 'BIOS 1.1 - ARCADE MODE ENABLED', '',
        'MEMORY TEST... 640K OK', 'CHECKING DOPPLER RADAR... OK', 'LINKING TO GOES-EAST... OK', 'LOADING HIGH SCORES... OK'];
    const boot = $('boot');
    boot.style.display = '';
    $('bootText').textContent = '';
    lines.forEach((l, i) => bootTimers.push(setTimeout(() => { $('bootText').textContent += l + NL; }, 300 + i * 550)));
    const t = 300 + lines.length * 550 + 300;
    bootTimers.push(setTimeout(() => { $('bootStart').style.display = ''; $('bootStart').classList.add('blink'); }, t));
    bootTimers.push(setTimeout(endBoot, t + 2600));
}

function endBoot() {
    bootTimers.forEach(clearTimeout);
    bootTimers = [];
    $('boot').style.display = 'none';
}

const bootShowing = () => $('boot').style.display !== 'none';

// ---------- engineer's menu ----------

let engOpen = false, engCol = 0, engRow = 0, menuPresses = [];
const FX_CHOICES = ['AUTO', 'PARTLY CLOUDY', 'CLOUDY', 'RAIN', 'HEAVY RAIN', 'FOG', 'SNOW', 'LIGHTNING', 'NONE'];
const SOURCES = [['weather', 'WEATHER'], ['alerts', 'NWS ALERTS'], ['metar', 'METAR'], ['kp', 'KP INDEX'], ['aqi', 'AIR QUALITY'], ['marine', 'MARINE'],
    ['surf', 'SURF ZONE'], ['tropical', 'TROPICAL'], ['regional', 'REGIONAL'], ['tides', 'TIDES'], ['tfrs', 'FAA TFRS'], ['history', 'HIGH SCORES']];

function engItems() {
    const cycle = (list, v) => list[(list.indexOf(v) + 1) % list.length];
    const left = [
        { label: 'LOCATION', value: () => pickedLoc ? 'ZIP ' + pickedLoc.zip : DEVICE_LOCATION ? 'DEVICE' : 'ZIP ' + HOME.zip, act: () => openZip() },
        { label: 'HOURLY VOICE', value: () => settings.voice ? 'ON' : 'OFF', act: () => { settings.voice = !settings.voice; store('voice', settings.voice ? 'on' : 'off'); } },
        { label: 'PAGE TIME', value: () => settings.pageTime + 'X', act: () => { settings.pageTime = cycle(PAGE_TIMES, settings.pageTime); store('pageTime', String(settings.pageTime)); } },
        {
            label: 'DIM NOW', value: () => settings.dimNow ? 'ON' : 'OFF', act: () => {
                settings.dimNow = !settings.dimNow;
                // Switching it on with the level at OFF would do nothing, so start at 55%
                if (settings.dimNow && !settings.dimLevel) { settings.dimLevel = DIM.level; store('dimLevel', String(DIM.level)); }
                store('dimNow', settings.dimNow ? 'on' : 'off');
                dimChanged();
            }
        },
        { label: 'NIGHT DIMMING', value: () => settings.dimLevel ? Math.round(settings.dimLevel * 100) + '%' : 'OFF', act: () => { settings.dimLevel = cycle(DIM_LEVELS, settings.dimLevel); store('dimLevel', String(settings.dimLevel)); dimChanged(); } },
        { label: 'DIM STARTS', value: () => hourName(settings.dimStart), act: () => { settings.dimStart = cycle(DIM_STARTS, settings.dimStart); store('dimStart', settings.dimStart); dimChanged(); } },
        { label: 'DIM ENDS', value: () => hourName(settings.dimEnd), act: () => { settings.dimEnd = cycle(DIM_ENDS, settings.dimEnd); store('dimEnd', settings.dimEnd); dimChanged(); } },
        { label: 'ARCADE MODE', value: () => settings.arcade ? 'ON' : 'OFF', act: () => setArcade(!settings.arcade) },
        { label: 'PREVIEW STORM MODE', value: () => preview.storm ? 'ON' : 'OFF', act: () => { preview.storm = !preview.storm; if (data) render(data); showPage(0); } },
        { label: 'PREVIEW HOLIDAY', value: () => (preview.theme || 'OFF').toUpperCase(), act: () => { preview.theme = cycle([''].concat(Object.keys(THEMES)), preview.theme); applyTheme(); } },
        { label: 'PREVIEW WEATHER FX', value: () => preview.fx, act: () => { preview.fx = cycle(FX_CHOICES, preview.fx); setEffects(data && data.current); } },
        { label: 'TEST HOURLY VOICE', value: () => '', act: () => { if (data) speakTime(localTime()); } },
        { label: 'TEST ALERT CHIME', value: () => '', act: () => announce('This is a test of the Retro Weather alert system. This is only a test.') },
        { label: 'REFRESH DATA NOW', value: () => '', act: () => refresh(true) },
        { label: 'RETRO RADIO', value: () => musicMode === 'radio' && radioStation ? radioStation.name : 'OFF', act: () => { closeEng(); openRadio(); } },
        { label: 'RADIO STOPS AT', value: () => radioStopAt, act: () => { radioStopAt = cycle(RADIO_STOPS, radioStopAt); store('radioStop', radioStopAt); } },
        { label: 'CLOSE MENU', value: () => '', act: () => closeEng() }
    ];
    const right = ALL_PAGES.concat('scores').map(k => ({
        label: PAGE_DEFS[k].title, value: () => settings.hidden.has(k) ? 'HIDDEN' : 'SHOWN',
        act: () => {
            if (settings.hidden.has(k)) settings.hidden.delete(k); else settings.hidden.add(k);
            store('hiddenPages', [...settings.hidden].join('|'));
            reorder();
        }
    }));
    return [left, right];
}

// New dimming settings take effect right away (the dimmer, and night's radar/satellite break)
function dimChanged() {
    lastNight = isNight();
    tickClock();
    if (data) reorder();
}

// Rebuild the rotation after pages are hidden or shown
function reorder() {
    order = stormMode ? stormOrder() : alertActive ? ['alert'].concat(baseOrder()) : baseOrder();
    if (pageIdx >= order.length) pageIdx = 0;
}

function openEng() {
    engOpen = true;
    engCol = 0;
    engRow = 0;
    if (window.Android && Android.setMenuOpen) Android.setMenuOpen(true);
    $('eng').style.display = '';
    renderEng();
}

function closeEng() {
    engOpen = false;
    if (window.Android && Android.setMenuOpen) Android.setMenuOpen(false);
    $('eng').style.display = 'none';
    if (data) showPage(Math.min(pageIdx, order.length - 1));
}

function renderEng() {
    if (zipOpen) { renderZip(); return; }
    const e = $('eng');
    e.textContent = '';
    label(e, 0, 14, 44, YELLOW, 1680, 'center').textContent = 'ENGINEERING MENU - AUTHORIZED PERSONNEL ONLY';
    // Data sources: OK or failed, and when each last answered
    SOURCES.forEach(([key, name], i) => {
        const s = srcStatus[key];
        const x = 40 + (i % 4) * 405, y = 76 + Math.floor(i / 4) * 34;
        label(e, x, y, 24, CYAN, 200).textContent = name;
        const v = label(e, x + 200, y, 24, !s ? WHITE : s.ok ? GREEN : RED, 200);
        const at = s && s.at ? localTime(s.at) : null;
        v.textContent = !s ? 'OFF' : (s.ok ? 'OK ' : 'FAIL ') + (at ? to12(at.getHours(), at.getMinutes()) : '');
    });
    const up = Math.floor((Date.now() - START_TIME) / 60000);
    const ver = window.Android && Android.version ? Android.version() : 'PREVIEW';
    label(e, 40, 186, 26, WHITE, 1600).textContent = 'VERSION ' + ver + '    UPTIME ' + Math.floor(up / 60) + 'H ' + (up % 60) + 'M    NEXT REFRESH ' +
        (nextRefreshAt ? to12(localTime(nextRefreshAt).getHours(), localTime(nextRefreshAt).getMinutes()) : '--') +
        (DEVICE_LOCATION ? '    TAP = SELECT, HOLD = CHANGE, BACK = CLOSE' : '    BACK = CLOSE');
    const cols = engItems();
    // Rows shrink a little when a column is long, so all of them fit above the panel's bottom edge
    const step = Math.min(33, Math.floor(464 / Math.max(cols[0].length, cols[1].length)));
    cols.forEach((items, c) => {
        label(e, 40 + c * 820, 228, 28, YELLOW, 780).textContent = c ? 'PAGES IN THE ROTATION' : 'SETTINGS AND TESTS';
        items.forEach((it, r) => {
            const y = 266 + r * step, x = 40 + c * 820;
            const sel = c === engCol && r === engRow;
            const row = box(e, x - 10, y - 1, 790, step, sel ? YELLOW : 'transparent');
            if (sel) row.dataset.sel = '1';
            const name = label(e, x, y, 26, sel ? '#101030' : WHITE, 560);
            name.classList.remove('sh');
            name.textContent = it.label;
            const val = label(e, x + 560, y, 26, sel ? '#101030' : CYAN, 210, 'right');
            val.classList.remove('sh');
            val.textContent = it.value();
            // Phone: tap a row to select it, hold it to change it. The text lets touches through to the row.
            row.style.pointerEvents = 'auto';
            name.style.pointerEvents = 'none';
            val.style.pointerEvents = 'none';
            engTouch(row, c, r, it);
        });
    });
}

// Touch on a menu row: a tap selects it; holding for half a second changes it (with a quick flash).
// Moving your finger more than a little cancels, so a stray swipe doesn't change anything.
let engHold = null;
function engTouch(row, c, r, it) {
    let start = null, held = false;
    row.addEventListener('touchstart', e => {
        const t = e.changedTouches[0];
        start = { x: t.clientX, y: t.clientY };
        held = false;
        clearTimeout(engHold);
        engHold = setTimeout(() => {
            held = true;
            engCol = c;
            engRow = r;
            it.act();
            if (navigator.vibrate) navigator.vibrate(30);
            if (engOpen) {
                renderEng();
                flashSelected();
            }
        }, 500);
    }, { passive: true });
    row.addEventListener('touchmove', e => {
        const t = e.changedTouches[0];
        if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 15) { clearTimeout(engHold); start = null; }
    }, { passive: true });
    row.addEventListener('touchend', e => {
        e.preventDefault();
        clearTimeout(engHold);
        if (!start || held) return;
        start = null;
        engCol = c;
        engRow = r;
        renderEng();
    });
}

// Briefly flash the selected row white to show a long press took effect
function flashSelected() {
    const sel = $('eng').querySelector('[data-sel]');
    if (sel) sel.animate([{ background: '#ffffff' }, { background: YELLOW }], { duration: 350 });
}

function engKey(name) {
    if (zipOpen) { zipKey(name); return; }
    const cols = engItems();
    if (name === 'back' || name === 'menu') { closeEng(); return; }
    if (name === 'up') engRow = (engRow + cols[engCol].length - 1) % cols[engCol].length;
    else if (name === 'down') engRow = (engRow + 1) % cols[engCol].length;
    else if (name === 'left' || name === 'right') { engCol = 1 - engCol; engRow = Math.min(engRow, cols[engCol].length - 1); }
    else if (name === 'ok') cols[engCol][engRow].act();
    if (engOpen) renderEng();
}

// ---------- set location (engineer's menu > LOCATION) ----------
// A US ZIP code, entered a digit at a time: Up/Down change the digit, Left/Right move, OK looks it up and
// saves it, Rewind goes back to Milton (or, on the phone, the device's location), Back cancels.
// On the phone, tap the arrows and buttons. Number keys, on remotes that have them, type digits.

let zipOpen = false, zipDigits = [], zipPos = 0, zipMsg = '', zipMsgColor = WHITE, zipBusy = false;

function openZip() {
    zipOpen = true;
    zipDigits = ((pickedLoc && pickedLoc.zip) || HOME.zip).split('');
    zipPos = 0;
    zipMsg = '';
    zipBusy = false;
    renderEng();
}

function closeZip() {
    zipOpen = false;
    renderEng();
}

const placeName = l => (l.city + (l.region ? ', ' + l.region : '')).toUpperCase();
const resetName = () => DEVICE_LOCATION ? 'MY LOCATION' : placeName(HOME);

function renderZip() {
    const e = $('eng');
    e.textContent = '';
    const tap = (el, act) => {
        el.style.pointerEvents = 'auto';
        el.addEventListener('touchend', ev => { ev.preventDefault(); ev.stopPropagation(); zipKey(act); });
        el.addEventListener('click', () => zipKey(act));
        return el;
    };
    label(e, 0, 14, 44, YELLOW, 1680, 'center').textContent = 'SET LOCATION';
    label(e, 0, 78, 30, WHITE, 1680, 'center').textContent = 'NOW SHOWING ' + placeName(LOC) +
        (pickedLoc ? ' (ZIP ' + pickedLoc.zip + ')' : DEVICE_LOCATION && haveDeviceLocation ? ' (YOUR LOCATION)' : ' (HOME)');
    label(e, 0, 128, 30, CYAN, 1680, 'center').textContent = 'ENTER A US ZIP CODE';
    const w = 150, gap = 36, x0 = (1680 - (5 * w + 4 * gap)) / 2, y = 270;
    zipDigits.forEach((d, i) => {
        const x = x0 + i * (w + gap), sel = i === zipPos;
        tap(label(e, x, y - 82, 60, sel ? YELLOW : CYAN, w, 'center'), 'up' + i).textContent = '▲';
        tap(box(e, x, y, w, 180, sel ? YELLOW : '#101a5a'), 'sel' + i);
        const n = label(e, x, y + 12, 140, sel ? '#101030' : WHITE, w, 'center');
        n.classList.remove('sh');
        n.style.pointerEvents = 'none';
        n.textContent = d;
        tap(label(e, x, y + 190, 60, sel ? YELLOW : CYAN, w, 'center'), 'down' + i).textContent = '▼';
    });
    label(e, 0, 556, 32, zipMsgColor, 1680, 'center').textContent = zipMsg;
    // Buttons: tap targets on the phone, a reminder of the remote's keys on the TV
    const btns = [['ok', DEVICE_LOCATION ? 'SET' : 'OK = SET'], ['rew', (DEVICE_LOCATION ? '' : 'REWIND = ') + 'USE ' + resetName()],
        ['back', DEVICE_LOCATION ? 'CANCEL' : 'BACK = CANCEL']];
    const bw = 500, bx = (1680 - (3 * bw + 2 * 30)) / 2;
    btns.forEach(([act, text], i) => {
        const x = bx + i * (bw + 30);
        const b = tap(box(e, x, 618, bw, 64, '#101a5a'), act);
        b.style.border = '3px solid ' + CYAN;
        b.style.boxSizing = 'border-box';
        const t = label(e, x, 632, 30, WHITE, bw, 'center');
        t.style.pointerEvents = 'none';
        t.textContent = text;
    });
    if (!DEVICE_LOCATION) label(e, 0, 694, 24, CYAN, 1680, 'center').textContent = 'UP/DOWN CHANGE A DIGIT, LEFT/RIGHT MOVE';
}

function zipKey(name) {
    if (zipBusy) return;   // wait for the lookup
    const m = /^(up|down|sel)(\d)$/.exec(name);
    if (m) { zipPos = Number(m[2]); name = m[1] === 'sel' ? '' : m[1]; }
    if (name === 'back' || name === 'menu') { closeZip(); return; }
    if (name === 'up' || name === 'down') zipDigits[zipPos] = String((Number(zipDigits[zipPos]) + (name === 'up' ? 1 : 9)) % 10);
    else if (name === 'left') zipPos = (zipPos + 4) % 5;
    else if (name === 'right') zipPos = (zipPos + 1) % 5;
    else if (/^\d$/.test(name)) { zipDigits[zipPos] = name; zipPos = Math.min(zipPos + 1, 4); }
    else if (name === 'ok') { setZip(zipDigits.join('')); return; }
    else if (name === 'rew') { resetLocation(); return; }
    zipMsg = '';
    renderEng();
}

// ZIP code to town and coordinates: Zippopotam.us, then Open-Meteo's geocoder as a backup
async function lookupZip(zip) {
    const z = await getJson('https://api.zippopotam.us/us/' + zip);
    const p = z && z.places && z.places[0];
    if (p && isFinite(parseFloat(p.latitude)) && isFinite(parseFloat(p.longitude))) {
        return { zip, city: p['place name'] || zip, region: p['state abbreviation'] || '', lat: parseFloat(p.latitude), lon: parseFloat(p.longitude) };
    }
    const g = await getJson('https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&format=json&countryCode=US&name=' + zip);
    const list = (g && g.results) || [];
    const r = list.find(x => (x.postcodes || []).includes(zip)) || list[0];
    if (!r) return null;
    return { zip, city: r.name || zip, region: STATES[r.admin1] || r.admin1 || '', lat: r.latitude, lon: r.longitude };
}

async function setZip(zip) {
    zipBusy = true;
    zipMsg = 'LOOKING UP ZIP ' + zip + '...';
    zipMsgColor = WHITE;
    renderEng();
    const loc = await lookupZip(zip).catch(() => null);
    zipBusy = false;
    if (!zipOpen) return;
    if (!loc) {
        zipMsg = 'ZIP ' + zip + ' NOT FOUND - CHECK IT, OR THE CONNECTION';
        zipMsgColor = RED;
        renderEng();
        return;
    }
    pickedLoc = loc;
    store('location', JSON.stringify(loc));
    moveTo(Object.assign({}, loc), 'LOCATION SET: ' + placeName(loc));
}

// Back to Milton on the TV, or the device's location on the phone
function resetLocation() {
    pickedLoc = null;
    store('location', '');
    const back = DEVICE_LOCATION && deviceLoc ? deviceLoc : HOME;
    haveDeviceLocation = back === deviceLoc;
    moveTo(Object.assign({}, back), 'LOCATION SET: ' + (back === deviceLoc ? 'MY LOCATION' : placeName(HOME)));
}

function moveTo(loc, msg) {
    LOC = loc;
    log(`location set: ${LOC.city}, ${LOC.region} (${LOC.lat.toFixed(3)}, ${LOC.lon.toFixed(3)})`);
    zipOpen = false;
    closeEng();
    showToast(msg);
    setTicker('NEW LOCATION ... CONTACTING WEATHER SERVICE ... PLEASE STAND BY');
    refresh(true);
}

// Down pressed 5 times within 3 seconds opens the menu; returns true when it did
let downPresses = [];
function downPress() {
    const now = Date.now();
    downPresses = downPresses.filter(t => now - t < 3000).concat(now);
    if (downPresses.length < 5) return false;
    downPresses = [];
    codePos = 0;
    openEng();
    return true;
}

// Menu (Shield) pressed 5 times within 3 seconds opens the menu
function menuPress() {
    const now = Date.now();
    menuPresses = menuPresses.filter(t => now - t < 3000).concat(now);
    if (menuPresses.length >= 5) { menuPresses = []; openEng(); }
}

// ---------- remote ----------

window.onRemote = name => {
    // The engineer's menu and the boot screen take every button while they're up
    if (engOpen) { engKey(name); return; }
    if (radioOpen) { radioKey(name); return; }
    if (bootShowing()) { endBoot(); return; }
    // Down 5 times quickly also opens the menu (the Shield often keeps its Menu button for itself).
    // The cheat code only has two Downs, so it never trips this.
    if (name === 'down' && downPress()) return;
    if (konamiStep(name)) return;
    if (name === 'menu') { menuPress(); return; }
    if (name === 'eng') { openEng(); return; }
    if (name === 'radio') { openRadio(); return; }
    if (name === 'play') { toggleMusic(); return; }
    if (name === 'rew' || name === 'ff') { stepPreset(name === 'ff' ? 1 : -1); return; }
    if (name === 'test') {
        showToast('ALERT SYSTEM TEST');
        announce('This is a test of the Retro Weather alert system. This is only a test.');
        return;
    }
    if (name === 'ok') {
        setTicker('REFRESHING FORECAST ... PLEASE STAND BY');
        refresh(true);
        return;
    }
    if (data && (name === 'left' || name === 'right')) {
        const n = order.length;
        showPage(name === 'right' ? (pageIdx + 1) % n : (pageIdx + n - 1) % n);
    }
};

// Keyboard equivalents for previewing in a desktop browser
document.addEventListener('keydown', e => {
    const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Enter: 'ok', ' ': 'play', MediaPlayPause: 'play',
        t: 'test', b: 'rew', a: 'ff', m: 'menu', r: 'radio', Escape: 'back' };
    if (zipOpen && /^\d$/.test(e.key) && !window.Android) { window.onRemote(e.key); e.preventDefault(); return; }
    if (map[e.key] && !window.Android) { window.onRemote(map[e.key]); e.preventDefault(); }
});

// ---------- start ----------

function fit() {
    const w = document.documentElement.clientWidth || window.innerWidth;
    const h = document.documentElement.clientHeight || window.innerHeight;
    if (!w || !h) return;
    // Scale to fit and center, so wide phone screens get even bars on both sides
    const s = Math.min(w / 1920, h / 1080);
    $('stage').style.transform = `scale(${s})`;
    $('stage').style.left = ((w - 1920 * s) / 2) + 'px';
    $('stage').style.top = ((h - 1080 * s) / 2) + 'px';
}

function start() {
    fit();
    window.addEventListener('resize', fit);
    // The WebView may report its size late on first load
    setTimeout(fit, 300);
    setTimeout(fit, 1500);
    groups.alert = buildAlert();
    groups.current = buildCurrent();
    groups.regional = buildRegional();
    groups.hourly = buildHourly();
    groups.radar = buildRadar();
    groups.hires = buildHires();
    groups.satellite = buildSatellite();
    groups.watervapor = buildWaterVapor();
    groups.tropical = buildTropical();
    groups.beach = buildBeach();
    groups.tides = buildTides();
    groups.scores = buildScores();
    groups.zone = buildZone();
    groups.extended = buildExtended();
    groups.drone = buildDrone();
    groups.almanac = buildAlmanac();
    lastNight = isNight();
    tickClock();
    setInterval(tickClock, 1000);
    applyTheme();
    if (settings.arcade) runBoot();
    setTicker('CONTACTING WEATHER SERVICE ... PLEASE STAND BY');
    setTimeout(() => applyMusicMode(false), 500);
    if (DEVICE_LOCATION) {
        setupTouch();
        // Use a location the phone already has, otherwise wait briefly for one before showing home
        const known = Android.getLocation();
        if (known) window.onLocation(JSON.parse(known));
        if (pickedLoc) {
            refresh();
        } else if (!known) {
            $('status').textContent = 'FINDING YOUR LOCATION...';
            setTimeout(() => { if (!haveDeviceLocation && !data) refresh(); }, 10000);
        }
    } else {
        refresh();
    }
}

start();
