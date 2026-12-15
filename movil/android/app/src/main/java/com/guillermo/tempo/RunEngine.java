package com.guillermo.tempo;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * El cerebro de la carrera, en Java puro (sin Android) para poder probarlo en el ordenador.
 * Recibe posiciones GPS y un "tic" por segundo, suma distancia y tiempo, lleva las fases
 * del entreno y decide qué dice la voz: cada kilómetro, cambios de fase y avisos de ritmo.
 */
public class RunEngine {

    public interface Voice { void say(String text); }

    /** Una fase del entreno: por tiempo (durS) o por distancia (distM); si las dos son 0, es libre. */
    public static class Phase {
        public String label = "Carrera";
        public String kind = "run";      // warm, work, rest, cool, run, walk
        public int durS = 0;
        public int distM = 0;
        public int paceFast = 0;         // ritmo objetivo: el más rápido permitido (s/km); 0 = sin objetivo
        public int paceSlow = 0;         // el más lento permitido (s/km)
        public String say = "";          // lo que se dice al empezar la fase
        public int hrLo = 0, hrHi = 0;   // zona de pulso objetivo (0 = sin objetivo)
    }

    public static class PhaseResult {
        public String label, kind;
        public double dist;
        public long ms;
    }

    // Ajustes de voz
    public boolean voiceKm = true, voicePhase = true, voicePace = true;
    public int splitM = 1000;
    public int paceTol = 5;              // margen extra en s/km antes de avisar
    public int paceCooldownS = 40;
    public boolean autoPause = true;
    public int timeEveryS = 0;           // aviso cada X segundos (0 = no)
    public double altStep = 5;           // umbral para contar desnivel (2 m con barómetro, 5 m con GPS)
    public int[] hrZ = null;             // pulso donde empiezan las zonas 2, 3, 4 y 5
    public double[] ghostT = null, ghostD = null;   // carrera "fantasma": ms en movimiento y distancia
    public volatile int hrNow = 0;
    public final long[] zoneMs = new long[5];
    public final List<long[]> hrSamples = new ArrayList<>();   // ms desde el inicio, pulso
    private long hrSum = 0, hrN = 0; private int hrMax = 0;
    private long stepsTotal = 0; private final long[] stepT = new long[160]; private int stepHead = 0, stepN = 0;
    private double descent = 0; private double rawLat = Double.NaN, rawLon = Double.NaN;
    private long lastHrSample = -10000;

    private final Voice voice;
    private final List<Phase> phases = new ArrayList<>();
    public final List<double[]> track = new ArrayList<>();   // lat, lon, msDesdeInicio, alt, tramo
    public final List<Long> splits = new ArrayList<>();       // tiempo en movimiento al pasar cada split
    public final List<PhaseResult> results = new ArrayList<>();
    public final List<double[]> laps = new ArrayList<>();      // ms en movimiento, distancia al marcar cada vuelta
    private boolean autoPaused = false; private int stillSec = 0, moveSec = 0;

    private long startWall = -1, lastTick = -1;
    private long movingMs = 0;
    private double dist = 0;
    private boolean paused = false, workoutDone = false, started = false;
    private int segment = 0;

    private double lastLat, lastLon; private long lastFixMs = -1; private boolean haveLast = false;
    private double sLat, sLon; private long sMs = -1;            // posición suavizada
    private int outSec = 0, outDir = 0;
    private float lastSpeed = -1; private long lastSpeedWall = -1;   // velocidad Doppler del GPS (m/s)
    private final float[] winS = new float[64];
    private double altRef = Double.NaN; private double climb = 0;
    private int gpsAcc = -1; private long lastFixWall = -1;

    private int phaseIdx = 0;
    private double phaseStartDist = 0; private long phaseStartMs = 0;
    private boolean warned10 = false;
    private long lastPaceAlertMs = -1000000;

    // Ventana para el ritmo actual: muestras (ms en movimiento, distancia)
    private final long[] winT = new long[64]; private final double[] winD = new double[64];
    private int winN = 0, winHead = 0;

    public RunEngine(Voice v, List<Phase> list) {
        voice = v;
        if (list != null) phases.addAll(list);
        if (phases.isEmpty()) { Phase p = new Phase(); p.label = "Carrera libre"; phases.add(p); }
    }

    // ---------- Entradas ----------

    public synchronized void start(long now) {
        if (started) return;
        started = true; startWall = now; lastTick = now;
        Phase p = phases.get(0);
        if (voicePhase) {
            String s = p.say.isEmpty() ? "Empezamos." : p.say;
            say(s);
        }
    }

    public synchronized void tick(long now) {
        if (!started) return;
        if (lastTick < 0) lastTick = now;
        long dt = Math.max(0, Math.min(5000, now - lastTick));
        lastTick = now;
        if (paused) return;
        if (autoPause) {
            Phase cur = phases.get(phaseIdx);
            boolean canStop = workoutDone || !("rest".equals(cur.kind) || "walk".equals(cur.kind));
            float spd = (lastSpeedWall > 0 && now - lastSpeedWall < 4000) ? lastSpeed : -1;
            if (!autoPaused) {
                if (canStop && spd >= 0 && spd < 0.6f) stillSec++; else stillSec = 0;
                if (stillSec >= 6) {
                    autoPaused = true; stillSec = 0; moveSec = 0; segment++;
                    long mark = Math.max(phaseStartMs, Math.max(splits.isEmpty() ? 0 : splits.get(splits.size() - 1), laps.isEmpty() ? 0 : (long) laps.get(laps.size() - 1)[0]));
                    movingMs = Math.max(mark, movingMs - 5000);   // el rato parado no cuenta
                    say("Pausa automática.");
                    return;
                }
            } else {
                if (spd > 1.3f || !canStop) moveSec++; else moveSec = 0;
                if (moveSec >= 2) { autoPaused = false; moveSec = 0; winN = 0; say("Seguimos."); }
                else return;
            }
        }
        long beforeMs = movingMs;
        movingMs += dt;
        int h = hrNow;
        if (h > 0) {
            hrSum += h; hrN++; if (h > hrMax) hrMax = h;
            int z = 0; if (hrZ != null) for (int i = 0; i < hrZ.length; i++) if (h >= hrZ[i]) z = i + 1;
            zoneMs[Math.min(4, z)] += dt;
            if (now - startWall - lastHrSample >= 5000) { lastHrSample = now - startWall; hrSamples.add(new long[]{lastHrSample, h}); }
        }
        if (timeEveryS > 0 && movingMs / (timeEveryS * 1000L) > beforeMs / (timeEveryS * 1000L)) {
            say(spokenTime(movingMs) + ". " + spokenKm(dist) + "." + (dist > 200 ? " Ritmo medio " + spokenPace(paceOf(movingMs, dist)) + "." : ""));
        }
        pushWindow();
        checkPhase();
        checkPace();
    }

    public synchronized void location(double lat, double lon, double alt, float acc, float speed, long wallMs) {
        gpsAcc = Math.round(acc); lastFixWall = wallMs;
        if (acc <= 60) { rawLat = lat; rawLon = lon; }
        if (speed >= 0) { lastSpeed = speed; lastSpeedWall = wallMs; }
        if (!started || paused) return;
        if (acc > 30) return;                                   // posición mala: se ignora
        long rel = wallMs - startWall;
        // Suavizado: quita el temblor del GPS sin perder distancia en recta
        if (sMs < 0 || wallMs - sMs > 15000) { sLat = lat; sLon = lon; }
        else { double k = acc <= 8 ? 0.5 : 0.3; sLat += k * (lat - sLat); sLon += k * (lon - sLon); }
        sMs = wallMs; lat = sLat; lon = sLon;
        if (autoPaused) { haveLast = true; lastLat = lat; lastLon = lon; lastFixMs = wallMs; return; }
        if (!haveLast) { haveLast = true; lastLat = lat; lastLon = lon; lastFixMs = wallMs; addPoint(lat, lon, rel, alt); return; }
        double d = haversine(lastLat, lastLon, lat, lon);
        double secs = Math.max(0.5, (wallMs - lastFixMs) / 1000.0);
        if (d / secs > 11.5) {                                  // salto imposible corriendo
            if (secs > 20) { lastLat = lat; lastLon = lon; lastFixMs = wallMs; }
            return;
        }
        if (d < Math.max(2.5, acc * 0.25)) return;              // parado o ruido del GPS
        if (speed >= 0 && wallMs - lastSpeedWall < 3000) {      // el temblor no puede sumar más de lo que dice la velocidad
            double cap = speed * secs * 1.08 + 0.5;
            if (d > cap) d = cap;
        }
        double before = dist;
        dist += d;
        lastLat = lat; lastLon = lon; lastFixMs = wallMs;
        addPoint(lat, lon, rel, alt);
        if (!Double.isNaN(alt) && alt != 0) {
            if (Double.isNaN(altRef)) altRef = alt;
            else if (alt - altRef > altStep) { climb += alt - altRef; altRef = alt; }
            else if (altRef - alt > altStep) { descent += altRef - alt; altRef = alt; }
        }
        checkSplit(before);
        checkPhase();
    }

    public synchronized void pause() {
        if (!started || paused) return;
        paused = true; autoPaused = false; haveLast = false; sMs = -1; segment++;
        say("Pausa.");
    }

    public synchronized void resume(long now) {
        if (!started || !paused) return;
        paused = false; lastTick = now; winN = 0;
        say("Seguimos.");
    }

    /** Vuelta manual: dice la distancia, el tiempo y el ritmo desde la anterior. */
    public synchronized void lap() {
        if (!started) return;
        double[] prev = laps.isEmpty() ? new double[]{0, 0} : laps.get(laps.size() - 1);
        long ms = movingMs - (long) prev[0]; double d = dist - prev[1];
        laps.add(new double[]{movingMs, dist});
        say("Vuelta " + laps.size() + ": " + spokenDist(d) + " en " + spokenTime(ms) + (d > 50 ? ", ritmo " + spokenPace(paceOf(ms, d)) : "") + ".");
    }

    /** Pasa a la fase siguiente a mano. */
    public synchronized void skip() {
        if (!started || workoutDone) return;
        endPhase();
    }

    public synchronized void finish() {
        if (!started) return;
        if (!workoutDone) recordPhase();
        say("Carrera terminada. " + spokenKm(dist) + " en " + spokenTime(movingMs) + "."
                + (dist > 200 ? " Ritmo medio " + spokenPace(paceOf(movingMs, dist)) + "." : "") + ghostTalk());
    }

    // ---------- Lógica ----------

    private void addPoint(double lat, double lon, long rel, double alt) {
        track.add(new double[]{lat, lon, rel, alt, segment, hrNow, cadence()});
    }

    /** Un paso detectado por el sensor del móvil. */
    public synchronized void step(long wallMs) {
        if (!started || paused || autoPaused) return;
        stepsTotal++;
        stepT[stepHead] = wallMs; stepHead = (stepHead + 1) % stepT.length; if (stepN < stepT.length) stepN++;
    }

    /** Cadencia de los últimos 20 s, en pasos por minuto. */
    public synchronized int cadence() {
        if (stepN < 10) return 0;
        long newest = stepT[(stepHead - 1 + stepT.length) % stepT.length];
        if (System.currentTimeMillis() - newest > 4000 && lastTick - newest > 4000) return 0;
        int n = 0;
        for (int i = 0; i < stepN; i++) { long t = stepT[(stepHead - 1 - i + stepT.length * 2) % stepT.length]; if (newest - t <= 20000) n++; else break; }
        return n < 10 ? 0 : (int) Math.round(n * 60000.0 / 20000.0);
    }

    public synchronized double ghostDist(long ms) {
        if (ghostT == null || ghostT.length < 2) return -1;
        if (ms >= ghostT[ghostT.length - 1]) return ghostD[ghostD.length - 1];
        int lo = 0, hi = ghostT.length - 1;
        while (hi - lo > 1) { int m = (lo + hi) / 2; if (ghostT[m] < ms) lo = m; else hi = m; }
        double f = (ms - ghostT[lo]) / Math.max(1, ghostT[hi] - ghostT[lo]);
        return ghostD[lo] + (ghostD[hi] - ghostD[lo]) * f;
    }
    /** Metros por delante (+) o por detrás (-) del fantasma; NaN si no hay fantasma. */
    public synchronized double ghostDiff() { double g = ghostDist(movingMs); return g < 0 ? Double.NaN : dist - g; }
    private String ghostTalk() {
        double g = ghostDiff();
        if (Double.isNaN(g)) return "";
        int m = (int) Math.round(Math.abs(g) / 10.0) * 10;
        if (m < 10) return " Vas igualado con tu fantasma.";
        return " Vas " + m + " metros " + (g > 0 ? "por delante" : "por detrás") + " de tu fantasma.";
    }

    private void pushWindow() {
        winT[winHead] = movingMs; winD[winHead] = dist;
        winS[winHead] = (lastSpeedWall > 0 && lastTick - lastSpeedWall < 3000) ? lastSpeed : -1;
        winHead = (winHead + 1) % winT.length; if (winN < winT.length) winN++;
    }

    /** Ritmo de los últimos ~25 s en s/km (0 si no hay datos). */
    public synchronized int currentPace() {
        if (winN < 6) return 0;
        int newest = (winHead - 1 + winT.length) % winT.length;
        int back = Math.min(winN - 1, 30);
        int oldest = (newest - back + winT.length) % winT.length;
        double sum = 0; int n = 0;
        for (int i = 0; i < Math.min(winN, 20); i++) { float v = winS[(newest - i + winS.length) % winS.length]; if (v >= 0) { sum += v; n++; } }
        if (n >= 10) { double v = sum / n; return v < 0.8 ? 0 : (int) Math.round(1000 / v); }
        double dd = winD[newest] - winD[oldest];
        long dt = winT[newest] - winT[oldest];
        if (dd < 15 || dt <= 0) return 0;
        return (int) Math.round(dt / dd);   // ms por metro = s por km
    }

    private void checkSplit(double before) {
        int a = (int) (before / splitM), b = (int) (dist / splitM);
        if (b <= a) return;
        long prev = splits.isEmpty() ? 0 : splits.get(splits.size() - 1);
        splits.add(movingMs);
        if (voiceKm) {
            String txt;
            if (splitM == 1609) txt = "Milla " + b + ". " + spokenTime(movingMs) + ". Última milla en " + spokenTime(movingMs - prev) + ".";
            else txt = (splitM == 1000 ? "Kilómetro " + b : spokenKm(b * (double) splitM)) + ". "
                    + spokenTime(movingMs) + ". "
                    + "Último " + (splitM == 1000 ? "kilómetro" : "tramo") + " a " + spokenPace(paceOf(movingMs - prev, splitM)) + ".";
            if (hrNow > 0) txt += " Pulso " + hrNow + ".";
            txt += ghostTalk();
            say(txt);
        }
    }

    private void checkPhase() {
        if (workoutDone) return;
        Phase p = phases.get(phaseIdx);
        long inMs = movingMs - phaseStartMs; double inD = dist - phaseStartDist;
        if (p.durS > 0) {
            long left = p.durS * 1000L - inMs;
            if (!warned10 && p.durS >= 40 && left <= 10000 && left > 0) { warned10 = true; if (voicePhase) say("10 segundos."); }
            if (left <= 0) endPhase();
        } else if (p.distM > 0) {
            double left = p.distM - inD;
            if (!warned10 && p.distM >= 400 && left <= 100 && left > 0) { warned10 = true; if (voicePhase) say("Últimos 100 metros."); }
            if (left <= 0) endPhase();
        }
    }

    private void recordPhase() {
        Phase p = phases.get(phaseIdx);
        PhaseResult r = new PhaseResult();
        r.label = p.label; r.kind = p.kind; r.dist = dist - phaseStartDist; r.ms = movingMs - phaseStartMs;
        results.add(r);
    }

    private void endPhase() {
        Phase p = phases.get(phaseIdx);
        recordPhase();
        PhaseResult r = results.get(results.size() - 1);
        StringBuilder s = new StringBuilder();
        if (voicePhase && "work".equals(p.kind) && r.dist > 50) {
            s.append("Hecho: ").append(spokenDist(r.dist)).append(" en ").append(spokenTime(r.ms))
             .append(", ritmo ").append(spokenPace(paceOf(r.ms, r.dist))).append(". ");
        }
        phaseIdx++;
        phaseStartMs = movingMs; phaseStartDist = dist; warned10 = false; outSec = 0; outDir = 0;
        lastPaceAlertMs = movingMs;
        if (phaseIdx >= phases.size()) {
            phaseIdx = phases.size() - 1; workoutDone = true;
            if (voicePhase) s.append("Entreno completado. Puedes parar cuando quieras.");
        } else if (voicePhase) {
            Phase n = phases.get(phaseIdx);
            s.append(n.say.isEmpty() ? n.label + "." : n.say);
        }
        if (s.length() > 0) say(s.toString().trim());
    }

    private void checkPace() {
        if (!voicePace || workoutDone) return;
        Phase p = phases.get(phaseIdx);
        if (p.hrLo > 0 && p.hrHi > 0) { checkHr(p); return; }
        if (p.paceFast <= 0 || p.paceSlow <= 0) return;
        long inMs = movingMs - phaseStartMs;
        if (inMs < 30000 || dist - phaseStartDist < 100) return;
        if (movingMs - lastPaceAlertMs < paceCooldownS * 1000L) return;
        if (p.durS > 0 && p.durS * 1000L - inMs < 15000) return;
        if (p.distM > 0 && p.distM - (dist - phaseStartDist) < 150) return;
        int cur = currentPace();
        if (cur <= 0 || cur > 1200) { outSec = 0; return; }
        int dir = cur < p.paceFast - paceTol ? -1 : cur > p.paceSlow + paceTol ? 1 : 0;
        if (dir == 0 || dir != outDir) { outDir = dir; outSec = dir == 0 ? 0 : 1; return; }
        if (++outSec < 8) return;                               // fuera de ritmo un rato, no un pico
        outSec = 0;
        if (dir < 0) {
            lastPaceAlertMs = movingMs;
            say("Vas rápido, a " + spokenPace(cur) + ". Objetivo " + spokenPace(p.paceFast) + (p.paceSlow != p.paceFast ? " a " + spokenPace(p.paceSlow) : "") + ".");
        } else {
            lastPaceAlertMs = movingMs;
            say("Vas lento, a " + spokenPace(cur) + ". Objetivo " + spokenPace(p.paceFast) + (p.paceSlow != p.paceFast ? " a " + spokenPace(p.paceSlow) : "") + ".");
        }
    }

    private void checkHr(Phase p) {
        if (movingMs - phaseStartMs < 60000 || movingMs - lastPaceAlertMs < Math.max(60, paceCooldownS) * 1000L) return;
        int h = hrNow;
        if (h <= 0) { outSec = 0; return; }
        int dir = h > p.hrHi + 3 ? 1 : h < p.hrLo - 3 ? -1 : 0;
        if (dir == 0 || dir != outDir) { outDir = dir; outSec = dir == 0 ? 0 : 1; return; }
        if (++outSec < 15) return;
        outSec = 0; lastPaceAlertMs = movingMs;
        say(dir > 0 ? "Pulso alto, " + h + ". Baja un poco el ritmo." : "Pulso bajo, " + h + ". Puedes apretar un poco.");
    }

    private void say(String s) { if (voice != null && s != null && !s.isEmpty()) voice.say(s); }

    // ---------- Lectura del estado ----------

    public synchronized double getDist() { return dist; }
    public synchronized long getMovingMs() { return movingMs; }
    public synchronized long getElapsedMs(long now) { return started ? now - startWall : 0; }
    public synchronized long getStartWall() { return startWall; }
    public synchronized boolean isPaused() { return paused; }
    public synchronized boolean isAutoPaused() { return autoPaused; }
    public synchronized double getDescent() { return descent; }
    public synchronized double getRawLat() { return rawLat; }
    public synchronized double getRawLon() { return rawLon; }
    public synchronized int getHrAvg() { return hrN > 0 ? (int) Math.round((double) hrSum / hrN) : 0; }
    public synchronized int getHrMax() { return hrMax; }
    public synchronized long getSteps() { return stepsTotal; }
    public synchronized int getCadAvg() { return movingMs > 60000 && stepsTotal > 0 ? (int) Math.round(stepsTotal / (movingMs / 60000.0)) : 0; }
    public synchronized boolean isWorkoutDone() { return workoutDone; }
    public synchronized int getPhaseIdx() { return phaseIdx; }
    public synchronized int getPhaseCount() { return phases.size(); }
    public synchronized Phase getPhase() { return phases.get(phaseIdx); }
    public synchronized long getPhaseMs() { return movingMs - phaseStartMs; }
    public synchronized double getPhaseDist() { return dist - phaseStartDist; }
    public synchronized double getClimb() { return climb; }
    public synchronized int getGpsAcc() { return gpsAcc; }
    public synchronized long getLastFixWall() { return lastFixWall; }

    // ---------- Utilidades ----------

    public static int paceOf(long ms, double meters) { return meters < 1 ? 0 : (int) Math.round(ms / meters); }

    public static double haversine(double la1, double lo1, double la2, double lo2) {
        double R = 6371000, p1 = Math.toRadians(la1), p2 = Math.toRadians(la2);
        double dp = p2 - p1, dl = Math.toRadians(lo2 - lo1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    public static String spokenPace(int sPerKm) {
        if (sPerKm <= 0) return "sin ritmo";
        int m = sPerKm / 60, s = sPerKm % 60;
        return m + (m == 1 ? " minuto" : " minutos") + (s > 0 ? " " + s : "");
    }

    public static String spokenTime(long ms) {
        long t = Math.round(ms / 1000.0); long h = t / 3600, m = (t % 3600) / 60, s = t % 60;
        StringBuilder b = new StringBuilder();
        if (h > 0) b.append(h).append(h == 1 ? " hora " : " horas ");
        if (m > 0 || h > 0) b.append(m).append(m == 1 ? " minuto" : " minutos");
        if (s > 0 || (h == 0 && m == 0)) { if (b.length() > 0) b.append(" "); b.append(s).append(s == 1 ? " segundo" : " segundos"); }
        return b.toString().trim();
    }

    public static String spokenKm(double m) {
        if (m < 1000) return spokenDist(m);
        double km = Math.floor(m / 10) / 100.0;
        String n = (km == Math.floor(km)) ? String.valueOf((int) km) : String.format(Locale.US, "%.2f", km).replaceAll("0$", "").replace('.', ',');
        return n + (km == 1 ? " kilómetro" : " kilómetros");
    }

    public static String spokenDist(double m) {
        if (m >= 1000) return spokenKm(m);
        int r = (int) (Math.round(m / 10.0) * 10);
        return r + " metros";
    }
}
