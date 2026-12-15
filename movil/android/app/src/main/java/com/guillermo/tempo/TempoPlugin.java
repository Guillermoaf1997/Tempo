package com.guillermo.tempo;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.media.AudioManager;
import android.telephony.SmsManager;
import android.util.Base64;

import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;

import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Puente entre la web de Tempo y Android: carrera en segundo plano, voz, permisos y compartir archivos. */
@CapacitorPlugin(
        name = "Tempo",
        permissions = {
                @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "location"),
                @Permission(strings = { "android.permission.POST_NOTIFICATIONS" }, alias = "notifications"),
                @Permission(strings = { "android.permission.BLUETOOTH_SCAN", "android.permission.BLUETOOTH_CONNECT" }, alias = "bt"),
                @Permission(strings = { "android.permission.ACTIVITY_RECOGNITION" }, alias = "activity"),
                @Permission(strings = { Manifest.permission.SEND_SMS }, alias = "sms")
        })
public class TempoPlugin extends Plugin {

    private TextToSpeech previewTts;

    private JSObject wrap(JSONObject o) {
        try { return JSObject.fromJSONObject(o); } catch (Exception e) { return new JSObject(); }
    }

    @PluginMethod
    public void gpsEnabled(PluginCall call) {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        JSObject r = new JSObject();
        r.put("on", lm != null && lm.isProviderEnabled(LocationManager.GPS_PROVIDER));
        call.resolve(r);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Prepara la carrera: arranca el servicio y el GPS. Aún no cuenta tiempo. */
    @PluginMethod
    public void prepare(PluginCall call) {
        if (RunService.instance != null) { call.resolve(wrap(RunService.instance.state(false))); return; }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            call.reject("Sin permiso de ubicación", "no-permission"); return;
        }
        JSObject w = call.getObject("workout", new JSObject());
        Intent i = new Intent(getContext(), RunService.class);
        i.putExtra("workout", w.toString());
        try {
            ContextCompat.startForegroundService(getContext(), i);
        } catch (Exception e) {
            call.reject("No se pudo iniciar: " + e.getMessage(), "start-failed"); return;
        }
        call.resolve();
    }

    @PluginMethod
    public void go(PluginCall call) {
        RunService s = RunService.instance;
        if (s != null) s.go();
        call.resolve();
    }

    @PluginMethod
    public void state(PluginCall call) {
        RunService s = RunService.instance;
        int from = call.getInt("from", -1);
        if (s != null) { call.resolve(wrap(s.state(false, from))); return; }
        if (s == null) {
            JSObject r = new JSObject();
            r.put("running", false);
            r.put("saved", new File(getContext().getFilesDir(), RunService.SAVE_FILE).exists());
            call.resolve(r); return;
        }
        call.resolve(wrap(s.state(false)));
    }

    @PluginMethod
    public void pause(PluginCall call) { RunService s = RunService.instance; if (s != null) s.pauseRun(); call.resolve(); }

    @PluginMethod
    public void resume(PluginCall call) { RunService s = RunService.instance; if (s != null) s.resumeRun(); call.resolve(); }

    @PluginMethod
    public void lap(PluginCall call) { RunService s = RunService.instance; if (s != null) s.lapRun(); call.resolve(); }

    @PluginMethod
    public void skip(PluginCall call) { RunService s = RunService.instance; if (s != null) s.skipPhase(); call.resolve(); }

    /** Termina y devuelve la carrera completa. discard=true la tira sin guardar. */
    @PluginMethod
    public void stop(PluginCall call) {
        RunService s = RunService.instance;
        boolean discard = Boolean.TRUE.equals(call.getBoolean("discard", false));
        if (s == null) { call.resolve(new JSObject()); return; }
        JSONObject res = s.finishRun(discard);
        call.resolve(wrap(res));
    }

    /** Carrera guardada a medias (si Android cerró la app). */
    @PluginMethod
    public void recover(PluginCall call) {
        File f = new File(getContext().getFilesDir(), RunService.SAVE_FILE);
        if (!f.exists() || RunService.instance != null) { call.resolve(new JSObject()); return; }
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int n = 0; while (n < b.length) { int k = in.read(b, n, b.length - n); if (k < 0) break; n += k; }
            call.resolve(wrap(new JSONObject(new String(b, 0, n, StandardCharsets.UTF_8))));
        } catch (Exception e) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void clearSaved(PluginCall call) {
        new File(getContext().getFilesDir(), RunService.SAVE_FILE).delete();
        call.resolve();
    }

    /** Prueba de voz desde Ajustes. */
    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        RunService s = RunService.instance;
        if (s != null) { s.say(text); call.resolve(); return; }
        if (previewTts == null) {
            previewTts = new TextToSpeech(getContext(), st -> {
                if (st == TextToSpeech.SUCCESS) {
                    previewTts.setLanguage(new Locale("es", "ES"));
                    previewTts.setSpeechRate(1.05f);
                    previewTts.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), "p");
                }
            });
        } else {
            previewTts.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), "p");
        }
        call.resolve();
    }

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    @PluginMethod
    public void battery(PluginCall call) {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject r = new JSObject();
        r.put("free", Build.VERSION.SDK_INT < Build.VERSION_CODES.M || pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(r);
    }

    @SuppressLint("BatteryLife")
    @PluginMethod
    public void askBattery(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        }
        call.resolve();
    }

    /** Comparte un archivo de texto (GPX o copia de seguridad) con otra app. */
    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name", "tempo.txt");
        String text = call.getString("text", "");
        String mime = call.getString("mime", "text/plain");
        try {
            File f = new File(getContext().getCacheDir(), name.replaceAll("[^A-Za-z0-9._ -]", "_"));
            String b64 = call.getString("b64", null);
            try (FileOutputStream o = new FileOutputStream(f)) { o.write(b64 != null ? Base64.decode(b64, Base64.DEFAULT) : text.getBytes(StandardCharsets.UTF_8)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, name);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo compartir: " + e.getMessage());
        }
    }

    /* ====== Pulsómetro ====== */
    private String btAlias() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? "bt" : "location"; }

    private void hookHr() {
        HeartRate.get(getContext()).listener = new HeartRate.Listener() {
            @Override public void status(String state, String name, String address) {
                JSObject o = new JSObject(); o.put("state", state); if (name != null) o.put("name", name); if (address != null) o.put("address", address);
                notifyListeners("hrStatus", o);
            }
            @Override public void found(String address, String name, boolean hr) {
                JSObject o = new JSObject(); o.put("address", address); o.put("name", name); o.put("hr", hr);
                notifyListeners("hrFound", o);
            }
        };
    }

    @PluginMethod
    public void hrScan(PluginCall call) {
        if (getPermissionState(btAlias()) != PermissionState.GRANTED) { requestPermissionForAlias(btAlias(), call, "hrPermScan"); return; }
        hookHr(); HeartRate.get(getContext()).scan(); call.resolve();
    }

    @PermissionCallback
    private void hrPermScan(PluginCall call) {
        if (getPermissionState(btAlias()) == PermissionState.GRANTED) { hookHr(); HeartRate.get(getContext()).scan(); call.resolve(); }
        else call.reject("Sin permiso de Bluetooth", "no-permission");
    }

    @PluginMethod
    public void hrConnect(PluginCall call) {
        if (getPermissionState(btAlias()) != PermissionState.GRANTED) { requestPermissionForAlias(btAlias(), call, "hrPermConnect"); return; }
        hookHr(); HeartRate.get(getContext()).connect(call.getString("address", "")); call.resolve();
    }

    @PermissionCallback
    private void hrPermConnect(PluginCall call) {
        if (getPermissionState(btAlias()) == PermissionState.GRANTED) { hookHr(); HeartRate.get(getContext()).connect(call.getString("address", "")); call.resolve(); }
        else call.reject("Sin permiso de Bluetooth", "no-permission");
    }

    @PluginMethod
    public void hrStop(PluginCall call) { HeartRate.get(getContext()).stop(); call.resolve(); }

    @PluginMethod
    public void hrState(PluginCall call) {
        HeartRate h = HeartRate.get(getContext());
        JSObject o = new JSObject(); o.put("state", h.state); o.put("bpm", h.current()); if (h.name() != null) o.put("name", h.name());
        call.resolve(o);
    }

    /* ====== Música: reproducir/pausar, siguiente y anterior en la app que esté sonando ====== */
    @PluginMethod
    public void media(PluginCall call) {
        String k = call.getString("key", "play");
        int code = "next".equals(k) ? KeyEvent.KEYCODE_MEDIA_NEXT : "prev".equals(k) ? KeyEvent.KEYCODE_MEDIA_PREVIOUS : KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, code));
        am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, code));
        call.resolve();
    }

    /* ====== SOS: SMS con tu ubicación (directo si hay permiso; si no, abre Mensajes) ====== */
    @PluginMethod
    public void sos(PluginCall call) {
        String phone = call.getString("phone", "");
        String text = call.getString("text", "");
        boolean direct = Boolean.TRUE.equals(call.getBoolean("direct", true));
        if (direct && getPermissionState("sms") == PermissionState.GRANTED) {
            try {
                SmsManager sm = Build.VERSION.SDK_INT >= 31 ? getContext().getSystemService(SmsManager.class) : SmsManager.getDefault();
                ArrayList<String> parts = sm.divideMessage(text);
                sm.sendMultipartTextMessage(phone, null, parts, null, null);
                JSObject o = new JSObject(); o.put("sent", true); call.resolve(o); return;
            } catch (Exception ignored) {}
        }
        Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + phone));
        i.putExtra("sms_body", text);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        JSObject o = new JSObject(); o.put("sent", false); call.resolve(o);
    }

    @PluginMethod
    public void call(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + call.getString("phone", "")));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /* ====== Health Connect ====== */
    @PluginMethod
    public void healthStatus(PluginCall call) {
        String st = Salud.estado(getContext());
        if (!"ok".equals(st)) { JSObject o = new JSObject(); o.put("status", st); o.put("granted", false); call.resolve(o); return; }
        Salud.concedidos(getContext(), (ok, msg) -> { JSObject o = new JSObject(); o.put("status", st); o.put("granted", ok); call.resolve(o); });
    }

    @PluginMethod
    public void healthAsk(PluginCall call) {
        String st = Salud.estado(getContext());
        if ("instalar".equals(st)) {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata"));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i);
            } catch (Exception ignored) {}
            JSObject o = new JSObject(); o.put("granted", false); o.put("status", st); call.resolve(o); return;
        }
        MainActivity a = MainActivity.self;
        if (a == null || !"ok".equals(st)) { call.reject("Health Connect no está disponible"); return; }
        a.runOnUiThread(() -> a.askHealth((ok, msg) -> { JSObject o = new JSObject(); o.put("granted", ok); o.put("status", st); call.resolve(o); }));
    }

    @PluginMethod
    public void healthWrite(PluginCall call) {
        String json = call.getString("run", "{}");
        Salud.guardar(getContext(), json, (ok, msg) -> { if (ok) call.resolve(); else call.reject(msg == null ? "Error" : msg); });
    }

    @Override
    protected void handleOnDestroy() {
        if (previewTts != null) { previewTts.shutdown(); previewTts = null; }
        super.handleOnDestroy();
    }
}
