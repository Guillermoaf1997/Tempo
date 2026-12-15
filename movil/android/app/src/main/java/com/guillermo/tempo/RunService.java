package com.guillermo.tempo;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Servicio en primer plano: mantiene el GPS y la voz funcionando con la pantalla apagada.
 * Android muestra una notificación fija mientras dura la carrera.
 */
public class RunService extends Service implements LocationListener, SensorEventListener {

    public static volatile RunService instance;
    public static final String SAVE_FILE = "carrera_en_curso.json";
    private static final String CHANNEL = "carrera";
    private static final int NOTIF_ID = 7;

    private RunEngine engine;
    private JSONObject meta = new JSONObject();
    private boolean finishing = false;

    private final Handler main = new Handler(Looper.getMainLooper());
    private LocationManager lm;
    private PowerManager.WakeLock wake;
    private int ticks = 0;
    private SensorManager sm;
    private boolean hasBaro = false; private double baroAlt = Double.NaN;

    // Voz
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private final List<String> waiting = new ArrayList<>();
    private AudioManager audio;
    private AudioFocusRequest focusRequest;
    private final AtomicInteger pending = new AtomicInteger(0);
    private int seq = 0;
    public static boolean duckMusic = true;
    private final AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (engine == null || finishing) return;
            engine.hrNow = HeartRate.get(RunService.this).current();
            engine.tick(System.currentTimeMillis());
            ticks++;
            if (ticks % 5 == 0) updateNotification();
            if (ticks % 30 == 0) saveProgress();
            main.postDelayed(this, 1000);
        }
    };

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS) return;
            int r = tts.setLanguage(new Locale("es", "ES"));
            if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) tts.setLanguage(new Locale("es"));
            tts.setAudioAttributes(attrs);
            tts.setSpeechRate(1.05f);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { spoken(); }
                @Override public void onError(String id) { spoken(); }
                @Override public void onStop(String id, boolean interrupted) { spoken(); }
            });
            main.post(() -> {
                ttsReady = true;
                for (String s : waiting) say(s);
                waiting.clear();
            });
        });
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (engine != null) return START_NOT_STICKY;      // ya hay una carrera en marcha
        String json = intent != null ? intent.getStringExtra("workout") : null;
        try {
            JSONObject w = new JSONObject(json == null ? "{}" : json);
            meta = w.optJSONObject("meta") != null ? w.optJSONObject("meta") : new JSONObject();
            List<RunEngine.Phase> phases = new ArrayList<>();
            JSONArray arr = w.optJSONArray("phases");
            if (arr != null) for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                RunEngine.Phase p = new RunEngine.Phase();
                p.label = o.optString("label", "Fase");
                p.kind = o.optString("kind", "run");
                p.durS = o.optInt("t", 0);
                p.distM = o.optInt("d", 0);
                p.paceFast = o.optInt("pf", 0);
                p.paceSlow = o.optInt("ps", 0);
                p.say = o.optString("say", "");
                p.hrLo = o.optInt("hl", 0);
                p.hrHi = o.optInt("hh", 0);
                phases.add(p);
            }
            engine = new RunEngine(this::say, phases);
            JSONObject v = w.optJSONObject("voice");
            if (v != null) {
                engine.voiceKm = v.optBoolean("km", true);
                engine.voicePhase = v.optBoolean("phase", true);
                engine.voicePace = v.optBoolean("pace", true);
                engine.splitM = v.optInt("split", 1000);
                engine.paceTol = v.optInt("tol", 5);
                duckMusic = v.optBoolean("duck", true);
                engine.autoPause = v.optBoolean("auto", true);
                engine.timeEveryS = v.optInt("every", 0) * 60;
            }
            JSONArray hz = w.optJSONArray("hrZ");
            if (hz != null && hz.length() == 4) { engine.hrZ = new int[4]; for (int i = 0; i < 4; i++) engine.hrZ[i] = hz.getInt(i); }
            JSONArray gt = w.optJSONArray("ghostT"), gd = w.optJSONArray("ghostD");
            if (gt != null && gd != null && gt.length() == gd.length() && gt.length() > 1) {
                engine.ghostT = new double[gt.length()]; engine.ghostD = new double[gd.length()];
                for (int i = 0; i < gt.length(); i++) { engine.ghostT[i] = gt.getDouble(i); engine.ghostD[i] = gd.getDouble(i); }
            }
        } catch (JSONException e) {
            engine = new RunEngine(this::say, null);
        }
        startSensors();
        instance = this;
        goForeground();
        startGps();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tempo:carrera");
        wake.acquire(6 * 60 * 60 * 1000L);
        return START_NOT_STICKY;
    }

    /** El corredor pulsa «¡Vamos!»: empieza a contar. */
    public void go() {
        main.post(() -> {
            if (engine == null) return;
            engine.start(System.currentTimeMillis());
            main.removeCallbacks(tick);
            main.postDelayed(tick, 1000);
            updateNotification();
        });
    }

    public RunEngine engine() { return engine; }
    public JSONObject meta() { return meta; }

    private void goForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Carrera en curso", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        ServiceCompat.startForeground(this, NOTIF_ID, buildNotification("Buscando GPS…"), type);
    }

    private Notification buildNotification(String text) {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_tempo)
                .setContentTitle("Tempo · " + meta.optString("name", "Carrera"))
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory("workout")
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(pi)
                .build();
    }

    private void updateNotification() {
        if (engine == null) return;
        long ms = engine.getMovingMs();
        long s = ms / 1000;
        String t = s >= 3600 ? String.format(Locale.US, "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60) : String.format(Locale.US, "%d:%02d", s / 60, s % 60);
        String km = String.format(Locale.US, "%.2f km", engine.getDist() / 1000).replace('.', ',');
        String txt = (engine.isPaused() ? "En pausa · " : engine.isAutoPaused() ? "Pausa automática · " : "") + km + " · " + t + " · " + engine.getPhase().label;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        try { nm.notify(NOTIF_ID, buildNotification(txt)); } catch (SecurityException ignored) {}
    }

    @SuppressLint("MissingPermission")
    private void startGps() {
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, Looper.getMainLooper());
        } catch (Exception e) {
            say("No puedo usar el GPS. Revisa los permisos de ubicación.");
        }
    }

    /** Barómetro (desnivel mucho más fiable que la altitud del GPS) y detector de pasos (cadencia). */
    private void startSensors() {
        sm = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sm == null) return;
        Sensor baro = sm.getDefaultSensor(Sensor.TYPE_PRESSURE);
        if (baro != null) { hasBaro = true; engine.altStep = 2; sm.registerListener(this, baro, SensorManager.SENSOR_DELAY_NORMAL); }
        Sensor steps = sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
        if (steps != null) {
            try { sm.registerListener(this, steps, SensorManager.SENSOR_DELAY_FASTEST); } catch (SecurityException ignored) {}
        }
    }

    @Override
    public void onSensorChanged(SensorEvent ev) {
        if (engine == null || finishing) return;
        int t = ev.sensor.getType();
        if (t == Sensor.TYPE_PRESSURE) {
            double a = SensorManager.getAltitude(SensorManager.PRESSURE_STANDARD_ATMOSPHERE, ev.values[0]);
            baroAlt = Double.isNaN(baroAlt) ? a : baroAlt + 0.15 * (a - baroAlt);
        } else if (t == Sensor.TYPE_STEP_DETECTOR) {
            engine.step(System.currentTimeMillis());
        }
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    public void onLocationChanged(Location l) {
        if (engine == null || finishing) return;
        engine.location(l.getLatitude(), l.getLongitude(),
                hasBaro && !Double.isNaN(baroAlt) ? baroAlt : (l.hasAltitude() ? l.getAltitude() : Double.NaN),
                l.hasAccuracy() ? l.getAccuracy() : 50f,
                l.hasSpeed() ? l.getSpeed() : -1f,
                System.currentTimeMillis());
    }

    @Override public void onProviderDisabled(String provider) { say("El GPS se ha apagado."); }
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}

    // ---------- Voz con la música bajada ----------

    public void say(String text) {
        main.post(() -> {
            if (!ttsReady) { waiting.add(text); return; }
            if (duckMusic) takeFocus();
            pending.incrementAndGet();
            Bundle params = new Bundle();
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
            tts.speak(text, TextToSpeech.QUEUE_ADD, params, "t" + (seq++));
        });
    }

    private void spoken() {
        if (pending.decrementAndGet() <= 0) { pending.set(0); releaseFocus(); }
    }

    private void takeFocus() {
        if (audio == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest == null) focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs).setWillPauseWhenDucked(false).setOnAudioFocusChangeListener(c -> {}).build();
            audio.requestAudioFocus(focusRequest);
        } else {
            audio.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
        }
    }

    private void releaseFocus() {
        if (audio == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) { if (focusRequest != null) audio.abandonAudioFocusRequest(focusRequest); }
        else audio.abandonAudioFocus(null);
    }

    // ---------- Estado y final ----------

    public JSONObject state(boolean full) { return state(full, -1); }

    public JSONObject state(boolean full, int from) {
        JSONObject o = new JSONObject();
        try {
            RunEngine e = engine;
            o.put("running", e != null && !finishing);
            if (e == null) return o;
            long now = System.currentTimeMillis();
            RunEngine.Phase p = e.getPhase();
            o.put("started", e.getStartWall() > 0);
            o.put("paused", e.isPaused());
            o.put("auto", e.isAutoPaused());
            o.put("done", e.isWorkoutDone());
            o.put("dist", e.getDist());
            o.put("moving", e.getMovingMs());
            o.put("elapsed", e.getElapsedMs(now));
            o.put("pace", e.currentPace());
            o.put("phaseIdx", e.getPhaseIdx());
            o.put("phaseCount", e.getPhaseCount());
            o.put("phaseLabel", p.label);
            o.put("phaseKind", p.kind);
            o.put("phaseT", p.durS);
            o.put("phaseD", p.distM);
            o.put("pf", p.paceFast);
            o.put("ps", p.paceSlow);
            o.put("phaseMs", e.getPhaseMs());
            o.put("phaseDist", e.getPhaseDist());
            o.put("acc", e.getGpsAcc());
            o.put("fixAge", e.getLastFixWall() > 0 ? now - e.getLastFixWall() : -1);
            o.put("climb", e.getClimb());
            o.put("descent", e.getDescent());
            o.put("baro", hasBaro);
            o.put("hr", e.hrNow);
            o.put("hrAvg", e.getHrAvg());
            o.put("hrMax", e.getHrMax());
            o.put("hrState", HeartRate.get(this).state);
            o.put("cad", e.cadence());
            o.put("cadAvg", e.getCadAvg());
            o.put("steps", e.getSteps());
            double gd = e.ghostDiff();
            if (!Double.isNaN(gd)) o.put("ghost", Math.round(gd));
            if (!Double.isNaN(e.getRawLat())) { o.put("lat", e.getRawLat()); o.put("lon", e.getRawLon()); }
            JSONArray zn = new JSONArray(); for (long z : e.zoneMs) zn.put(z); o.put("zones", zn);
            if (from >= 0) {
                JSONArray pts = new JSONArray();
                synchronized (e) {
                    for (int i = from; i < e.track.size(); i++) { double[] q = e.track.get(i); pts.put(new JSONArray().put(q[0]).put(q[1]).put((int) q[4])); }
                    o.put("ptsTotal", e.track.size());
                }
                o.put("pts", pts);
            }
            o.put("meta", meta);
            JSONArray sp = new JSONArray();
            JSONArray lp = new JSONArray();
            synchronized (e) {
                for (Long v : e.splits) sp.put(v);
                for (double[] l : e.laps) lp.put(new JSONArray().put((long) l[0]).put(Math.round(l[1])));
            }
            o.put("splits", sp);
            o.put("laps", lp);
            if (full) {
                o.put("start", e.getStartWall());
                JSONArray tr = new JSONArray();
                synchronized (e) {
                    for (double[] q : e.track) {
                        JSONArray pt = new JSONArray();
                        pt.put(Math.round(q[0] * 1e6) / 1e6).put(Math.round(q[1] * 1e6) / 1e6).put((long) q[2])
                          .put(Double.isNaN(q[3]) ? 0 : Math.round(q[3] * 10) / 10.0).put((int) q[4]).put((int) q[5]).put((int) q[6]);
                        tr.put(pt);
                    }
                    JSONArray rs = new JSONArray();
                    for (RunEngine.PhaseResult r : e.results) {
                        JSONObject x = new JSONObject();
                        x.put("label", r.label).put("kind", r.kind).put("dist", Math.round(r.dist)).put("ms", r.ms);
                        rs.put(x);
                    }
                    o.put("results", rs);
                    JSONArray hs = new JSONArray();
                    for (long[] x : e.hrSamples) hs.put(new JSONArray().put(x[0]).put(x[1]));
                    o.put("hrSamples", hs);
                }
                o.put("track", tr);
            }
        } catch (JSONException ignored) {}
        return o;
    }

    private void saveProgress() {
        if (engine == null || engine.getStartWall() <= 0) return;
        final String data = state(true).toString();
        new Thread(() -> {
            try (FileOutputStream f = new FileOutputStream(new File(getFilesDir(), SAVE_FILE))) {
                f.write(data.getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {}
        }).start();
    }

    public void pauseRun() { main.post(() -> { if (engine != null) { engine.pause(); updateNotification(); } }); }
    public void resumeRun() { main.post(() -> { if (engine != null) { engine.resume(System.currentTimeMillis()); updateNotification(); } }); }
    public void lapRun() { main.post(() -> { if (engine != null) engine.lap(); }); }
    public void skipPhase() { main.post(() -> { if (engine != null) engine.skip(); }); }

    /** Termina la carrera y devuelve todo (ruta incluida). Deja la voz acabar la frase final. */
    public JSONObject finishRun(boolean discard) {
        if (engine == null) return new JSONObject();
        if (!discard && engine.getStartWall() > 0) engine.finish();
        JSONObject res = state(true);
        finishing = true;
        main.removeCallbacks(tick);
        if (lm != null) lm.removeUpdates(this);
        if (sm != null) sm.unregisterListener(this);
        if (!discard) {
            try (FileOutputStream f = new FileOutputStream(new File(getFilesDir(), SAVE_FILE))) {
                f.write(res.toString().getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {}
        }
        instance = null;
        main.postDelayed(() -> {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            stopSelf();
        }, discard ? 0 : 9000);
        return res;
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (lm != null) lm.removeUpdates(this);
        if (sm != null) sm.unregisterListener(this);
        if (wake != null && wake.isHeld()) wake.release();
        if (tts != null) { tts.stop(); tts.shutdown(); }
        releaseFocus();
        if (instance == this) instance = null;
        super.onDestroy();
    }
}
