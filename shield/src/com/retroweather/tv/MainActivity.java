package com.retroweather.tv;

import android.Manifest;
import android.app.Activity;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;
import java.util.Locale;

/**
 * Hosts the Retro Weather web app (assets/index.html) full screen.
 * The page does its network requests through this class (no CORS limits, proper User-Agent),
 * speaks alerts with the TV's text-to-speech, and gets remote buttons forwarded as onRemote(name).
 * The phone build (manifest meta-data rw.deviceLocation = true) also reports the device's
 * location to the page as onLocation(lat, lon, city, region).
 */
public class MainActivity extends Activity {
    private static final String TAG = "RetroWeather";
    private static final String USER_AGENT = "RetroWeather/1.1 (personal app)";
    private static final int LOCATION_REQUEST = 1;
    // Location updates: at most every 10 minutes, or after moving 1 km
    private static final long LOCATION_INTERVAL_MS = 10 * 60 * 1000;
    private static final float LOCATION_DISTANCE_M = 1000;

    private WebView web;
    private TextToSpeech tts;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean useDeviceLocation;
    private LocationManager locations;
    private String lastLocationJson = "";
    private boolean askedForLocation;
    private volatile boolean menuOpen;   // the page's engineer's menu or Retro Radio picker is showing
    private static final long OK_HOLD_MS = 900;   // holding OK this long opens Retro Radio
    private boolean okHeld;
    private final Runnable okHold = new Runnable() {
        @Override public void run() {
            okHeld = true;
            js("window.onRemote && onRemote('radio')");
            Log.i(TAG, "OK held: opening Retro Radio");
        }
    };

    private final LocationListener locationListener = new LocationListener() {
        @Override public void onLocationChanged(Location l) { reportLocation(l); }
        @Override public void onStatusChanged(String p, int s, Bundle b) { }
        @Override public void onProviderEnabled(String p) { }
        @Override public void onProviderDisabled(String p) { }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        useDeviceLocation = manifestFlag("rw.deviceLocation");
        // Keep the screen on while Retro Weather is open (no screensaver)
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        web = new WebView(this);
        web.setBackgroundColor(0xFF0A1450);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        // Honor the page's width=1920 viewport and fit it to the screen
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "Android");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                if (status == TextToSpeech.SUCCESS) {
                    tts.setLanguage(Locale.US);
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { }
                        @Override public void onDone(String id) { js("window.onSpeechDone && onSpeechDone()"); }
                        @Override public void onError(String id) { js("window.onSpeechDone && onSpeechDone()"); }
                    });
                } else {
                    Log.w(TAG, "text-to-speech unavailable: " + status);
                }
            }
        });
    }

    private boolean manifestFlag(String key) {
        try {
            ApplicationInfo ai = getPackageManager().getApplicationInfo(getPackageName(), PackageManager.GET_META_DATA);
            return ai.metaData != null && ai.metaData.getBoolean(key, false);
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    // ---------- device location (phone build) ----------

    private boolean hasLocationPermission() {
        if (Build.VERSION.SDK_INT < 23) return true;
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void startLocation() {
        if (!useDeviceLocation) return;
        if (!hasLocationPermission()) {
            // Ask once per launch; the dialog itself pauses and resumes this activity
            if (Build.VERSION.SDK_INT >= 23 && !askedForLocation) {
                askedForLocation = true;
                requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION }, LOCATION_REQUEST);
            }
            return;
        }
        try {
            if (locations == null) locations = (LocationManager) getSystemService(LOCATION_SERVICE);
            // Report the freshest location the phone already knows, then keep listening
            Location best = null;
            for (String p : locations.getProviders(true)) {
                Location l = locations.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
            if (best != null) reportLocation(best);
            for (String p : new String[] { LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER }) {
                if (locations.isProviderEnabled(p)) {
                    locations.requestLocationUpdates(p, LOCATION_INTERVAL_MS, LOCATION_DISTANCE_M, locationListener, Looper.getMainLooper());
                }
            }
        } catch (SecurityException e) {
            Log.w(TAG, "location not permitted: " + e);
            js("window.onLocationDenied && onLocationDenied()");
        }
    }

    private void stopLocation() {
        if (locations != null) locations.removeUpdates(locationListener);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code != LOCATION_REQUEST) return;
        if (hasLocationPermission()) startLocation();
        else js("window.onLocationDenied && onLocationDenied()");
    }

    // Looks up the town name off the main thread, then hands everything to the page
    private void reportLocation(final Location l) {
        new Thread(new Runnable() {
            @Override public void run() {
                String city = "", region = "";
                try {
                    if (Geocoder.isPresent()) {
                        List<Address> found = new Geocoder(MainActivity.this, Locale.US).getFromLocation(l.getLatitude(), l.getLongitude(), 1);
                        if (found != null && !found.isEmpty()) {
                            Address a = found.get(0);
                            city = a.getLocality() != null ? a.getLocality() : (a.getSubAdminArea() != null ? a.getSubAdminArea() : "");
                            region = a.getAdminArea() != null ? a.getAdminArea() : "";
                        }
                    }
                } catch (Exception e) {
                    Log.w(TAG, "geocoder failed: " + e);
                }
                String json = "{\"lat\":" + l.getLatitude() + ",\"lon\":" + l.getLongitude()
                        + ",\"city\":" + JSONObject.quote(city) + ",\"region\":" + JSONObject.quote(region) + "}";
                lastLocationJson = json;
                js("window.onLocation && onLocation(" + json + ")");
            }
        }).start();
    }

    private void js(final String code) {
        ui.post(new Runnable() {
            @Override public void run() { if (web != null) web.evaluateJavascript(code, null); }
        });
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        String name = null;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_LEFT: name = "left"; break;
            case KeyEvent.KEYCODE_DPAD_RIGHT: name = "right"; break;
            case KeyEvent.KEYCODE_DPAD_UP: name = "up"; break;
            case KeyEvent.KEYCODE_DPAD_DOWN: name = "down"; break;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER: name = "ok"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE: name = "play"; break;
            case KeyEvent.KEYCODE_MEDIA_REWIND: name = "rew"; break;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: name = "ff"; break;
            case KeyEvent.KEYCODE_MENU: name = "menu"; break;
            // Number keys (remotes that have them) type digits in the engineer's menu's ZIP code entry
            case KeyEvent.KEYCODE_0: case KeyEvent.KEYCODE_1: case KeyEvent.KEYCODE_2: case KeyEvent.KEYCODE_3:
            case KeyEvent.KEYCODE_4: case KeyEvent.KEYCODE_5: case KeyEvent.KEYCODE_6: case KeyEvent.KEYCODE_7:
            case KeyEvent.KEYCODE_8: case KeyEvent.KEYCODE_9:
                if (menuOpen) name = String.valueOf(e.getKeyCode() - KeyEvent.KEYCODE_0);
                break;
            // Back closes the secret menu while it's open; otherwise it leaves the app as usual
            case KeyEvent.KEYCODE_BACK: if (menuOpen) name = "back"; break;
            default: break;
        }
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) Log.d(TAG, "key " + e.getKeyCode() + " -> " + name);
        if (name == null) return super.dispatchKeyEvent(e);   // Back, Home, volume: normal behavior
        if (name.equals("ok")) {
            // A short OK goes to the page when it's let go; holding it for a second opens Retro Radio.
            // A timer, not key repeats: the Shield remote doesn't repeat OK while it's held.
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                okHeld = false;
                ui.removeCallbacks(okHold);
                ui.postDelayed(okHold, OK_HOLD_MS);
            } else if (e.getAction() == KeyEvent.ACTION_UP) {
                ui.removeCallbacks(okHold);
                if (!okHeld) js("window.onRemote && onRemote('ok')");
                okHeld = false;
            }
            return true;
        }
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
            js("window.onRemote && onRemote('" + name + "')");
        }
        return true;
    }

    @Override
    protected void onPause() {
        super.onPause();
        stopLocation();
        js("window.onAppPause && onAppPause()");
    }

    @Override
    protected void onResume() {
        super.onResume();
        startLocation();
        js("window.onAppResume && onAppResume()");
    }

    @Override
    protected void onDestroy() {
        stopLocation();
        if (tts != null) tts.shutdown();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }

    /** Methods the web page can call as Android.xxx(...) */
    private class Bridge {
        @JavascriptInterface
        public void fetch(final String id, final String url) {
            new Thread(new Runnable() {
                @Override public void run() {
                    int code = 0;
                    String body = "";
                    HttpURLConnection c = null;
                    try {
                        c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(15000);
                        c.setReadTimeout(15000);
                        c.setRequestProperty("User-Agent", USER_AGENT);
                        c.setRequestProperty("Accept", "application/geo+json, application/json, */*");
                        code = c.getResponseCode();
                        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
                        if (in != null) {
                            ByteArrayOutputStream out = new ByteArrayOutputStream();
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                            in.close();
                            body = out.toString("UTF-8");
                        }
                    } catch (Exception ex) {
                        Log.w(TAG, "fetch failed " + url + ": " + ex);
                    } finally {
                        if (c != null) c.disconnect();
                    }
                    js("window.onFetch && onFetch(" + JSONObject.quote(id) + "," + code + "," + JSONObject.quote(body) + ")");
                }
            }).start();
        }

        @JavascriptInterface
        public void speak(String text) {
            if (tts == null) { js("window.onSpeechDone && onSpeechDone()"); return; }
            int r = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "alert");
            if (r != TextToSpeech.SUCCESS) js("window.onSpeechDone && onSpeechDone()");
        }

        /** True in the phone build: the page should follow the device's location */
        @JavascriptInterface
        public boolean usesDeviceLocation() {
            return useDeviceLocation;
        }

        /** Most recent location as JSON, or "" if none yet */
        @JavascriptInterface
        public String getLocation() {
            return lastLocationJson;
        }

        /** The page tells us when its menu opens or closes, so Back can close it */
        @JavascriptInterface
        public void setMenuOpen(boolean open) {
            menuOpen = open;
        }

        /** App version from the manifest, for the engineer's menu */
        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (PackageManager.NameNotFoundException e) {
                return "";
            }
        }

        @JavascriptInterface
        public void log(String msg) {
            Log.i(TAG, msg);
        }
    }
}
