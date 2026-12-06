package com.urmomnumber1.sourtube;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.UiModeManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebHistoryItem;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONException;
import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * SourTube for Android phones, tablets and TVs. The app is a window onto your SourTube server (which runs
 * on your Umbrel and streams the videos); this file only remembers where that server is and keeps the
 * window pointed at it. Nothing that is watched is saved on the device.
 */
public class MainActivity extends Activity {
    private static final String CONNECT_PAGE = "file:///android_asset/connect.html";
    private static final int PICK_FILE = 1;
    private static final int FILL = ViewGroup.LayoutParams.MATCH_PARENT;

    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private WebView web;
    private String server = "";
    private boolean tv;
    private boolean forgetHistory;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenDone;
    private ValueCallback<Uri[]> filePicked;

    @SuppressLint("SetJavaScriptEnabled") // the page is the SourTube app itself, which is all JavaScript
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        tv = isTv();
        server = prefs().getString("server", "");

        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.page));
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.page));
        root.addView(web, new FrameLayout.LayoutParams(FILL, FILL));
        setContentView(root);
        // Keep the page clear of the status bar, the navigation bar, the camera cut-out and the keyboard.
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true); // where the page keeps "resume where I stopped" and the volume
        settings.setMediaPlaybackRequiresUserGesture(false); // Shorts start playing as you swipe
        settings.setAllowContentAccess(false);
        settings.setUserAgentString(settings.getUserAgentString() + " SourTubeApp/" + appVersion() + (tv ? " TV" : ""));
        web.addJavascriptInterface(new Bridge(), "SourTubeAndroid");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chrome());

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }

        if (server.isEmpty()) showConnect(""); else showServer();
        web.requestFocus();
    }

    private boolean isTv() {
        UiModeManager modes = (UiModeManager) getSystemService(UI_MODE_SERVICE);
        PackageManager pm = getPackageManager();
        return (modes != null && modes.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION)
                || pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
                || pm.hasSystemFeature("amazon.hardware.fire_tv");
    }

    private String appVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "0";
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("sourtube", MODE_PRIVATE);
    }

    // ----- the two things the window shows -----

    private void showConnect(String error) {
        forgetHistory = true;
        web.loadUrl(CONNECT_PAGE + "?current=" + Uri.encode(server) + "&error=" + Uri.encode(error));
    }

    private void showServer() {
        forgetHistory = true;
        web.loadUrl(server);
    }

    private boolean onConnectPage() {
        String here = web.getUrl();
        return here != null && here.startsWith(CONNECT_PAGE);
    }

    private final class Pages extends WebViewClient {
        // The window stays on the server (and Umbrel's login page); every other link opens in the browser.
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            String url = request.getUrl().toString();
            if (url.startsWith(CONNECT_PAGE)) return false;
            if (!server.isEmpty() && Address.sameMachine(url, server)) return false;
            if (Address.isWeb(url)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException e) {
                    // a TV without a browser: the link simply does not open
                }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame() || request.getUrl().toString().startsWith("file:")) return;
            final String why = String.valueOf(error.getDescription());
            view.post(() -> showConnect("Could not reach " + server + " (" + why
                    + "). Is the SourTube server running, and is this device on the same network?"));
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            // Going back should never land on the connect screen or on a page that failed to load.
            if (forgetHistory && url != null && (url.startsWith(CONNECT_PAGE) || Address.sameMachine(url, server))) {
                forgetHistory = false;
                view.clearHistory();
            }
        }
    }

    // ----- what a page may ask the app to do -----

    private final class Bridge {
        @JavascriptInterface
        public boolean isTv() {
            return tv;
        }

        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(() -> showConnect(""));
        }

        @JavascriptInterface
        public void connect(final String address) {
            runOnUiThread(() -> startConnect(address));
        }
    }

    private void startConnect(String address) {
        // Only the app's own connect page may change the server, never a page loaded from the network.
        if (!onConnectPage()) return;
        final String next;
        try {
            next = Address.normalize(address);
        } catch (IllegalArgumentException e) {
            answerConnect(e.getMessage());
            return;
        }
        background.execute(() -> {
            final boolean ok = answers(next);
            runOnUiThread(() -> {
                if (isDestroyed() || !onConnectPage()) return;
                if (!ok) {
                    answerConnect("Nothing answered at " + next
                            + ". Check the address, and that this device is on the same network as your Umbrel.");
                    return;
                }
                server = next;
                prefs().edit().putString("server", server).apply();
                showServer();
            });
        });
    }

    /** Any answer will do: behind Umbrel's login the server answers with a redirect to the login page. */
    private static boolean answers(String server) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(server + "/api/state").openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.getResponseCode();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void answerConnect(String error) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", false);
            result.put("error", error);
        } catch (JSONException e) {
            return;
        }
        web.evaluateJavascript("window.sourtubeConnected && window.sourtubeConnected(" + result + ")", null);
    }

    // ----- full screen video, and the file picker of the sign-in page -----

    private final class Chrome extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreenView != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreenView = view;
            fullscreenDone = callback;
            view.setBackgroundColor(Color.BLACK);
            root.setBackgroundColor(Color.BLACK);
            root.addView(view, new FrameLayout.LayoutParams(FILL, FILL));
            showBars(false);
            // A wide video turns the phone sideways, like a video app does; a tall one stays upright.
            web.evaluateJavascript("(function(){var v=document.querySelector('video.player')||document.querySelector('video');"
                    + "return !!v&&v.videoWidth>v.videoHeight})()", wide -> {
                if ("true".equals(wide) && fullscreenView != null && !tv) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                }
            });
        }

        @Override
        public void onHideCustomView() {
            leaveFullscreen();
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (filePicked != null) filePicked.onReceiveValue(null);
            filePicked = callback;
            try {
                startActivityForResult(params.createIntent(), PICK_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                filePicked = null;
                return false;
            }
        }
    }

    private void leaveFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        root.setBackgroundColor(getColor(R.color.page));
        fullscreenView = null;
        if (fullscreenDone != null) fullscreenDone.onCustomViewHidden();
        fullscreenDone = null;
        showBars(true);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    @SuppressWarnings("deprecation") // the old flags are the only way before Android 11
    private void showBars(boolean show) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars == null) return;
            if (show) {
                bars.show(WindowInsets.Type.systemBars());
            } else {
                bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bars.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(show ? View.SYSTEM_UI_FLAG_VISIBLE
                    : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_FILE || filePicked == null) return;
        filePicked.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        filePicked = null;
    }

    // ----- the back button and the buttons of a TV remote -----

    private void goBack() {
        if (fullscreenView != null) {
            leaveFullscreen();
        } else if (canStepBack()) {
            web.goBack();
        } else {
            finish();
        }
    }

    private boolean canStepBack() {
        if (!web.canGoBack() || onConnectPage()) return false;
        WebBackForwardList list = web.copyBackForwardList();
        WebHistoryItem before = list.getItemAtIndex(list.getCurrentIndex() - 1);
        return before != null && before.getUrl() != null && !before.getUrl().startsWith("file:");
    }

    @SuppressWarnings("deprecation") // still what Android calls before version 13
    @Override
    public void onBackPressed() {
        goBack();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        String name = mediaKey(event.getKeyCode());
        if (name == null) return super.dispatchKeyEvent(event);
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            web.evaluateJavascript("window.sourtubeMediaKey && window.sourtubeMediaKey('" + name + "')", null);
        }
        return true;
    }

    private static String mediaKey(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "playpause";
            case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_STOP: return "pause";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "forward";
            case KeyEvent.KEYCODE_MEDIA_REWIND: return "rewind";
            case KeyEvent.KEYCODE_MEDIA_NEXT: return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return "previous";
            default: return null;
        }
    }

    // ----- when the app is put away, the video stops -----

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        background.shutdownNow();
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
