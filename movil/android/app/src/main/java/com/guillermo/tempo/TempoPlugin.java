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
import android.view.WindowManager;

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
                @Permission(strings = { "android.permission.POST_NOTIFICATIONS" }, alias = "notifications")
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
            try (FileOutputStream o = new FileOutputStream(f)) { o.write(text.getBytes(StandardCharsets.UTF_8)); }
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

    @Override
    protected void handleOnDestroy() {
        if (previewTts != null) { previewTts.shutdown(); previewTts = null; }
        super.handleOnDestroy();
    }
}
