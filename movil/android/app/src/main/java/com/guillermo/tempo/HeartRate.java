package com.guillermo.tempo;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Banda de pecho o pulsómetro por Bluetooth (servicio estándar de frecuencia cardíaca 0x180D).
 * Vive fuera de la pantalla para que siga conectado durante la carrera con la pantalla apagada.
 */
public class HeartRate {

    public interface Listener {
        void status(String state, String name, String address);
        void found(String address, String name, boolean hr);
    }

    private static final UUID HR_SERVICE = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb");
    private static final UUID HR_MEAS = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb");
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private static HeartRate inst;
    public static synchronized HeartRate get(Context c) { if (inst == null) inst = new HeartRate(c.getApplicationContext()); return inst; }

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private BluetoothLeScanner scanner;
    private ScanCallback scanCb;
    private BluetoothGatt gatt;
    private boolean wanted = false;
    private String address = null, name = null;
    public volatile int bpm = 0;
    public volatile long bpmAt = 0;
    public volatile String state = "apagado";
    public Listener listener;
    private final Set<String> seen = new HashSet<>();

    private HeartRate(Context c) { ctx = c; }

    /** Pulso reciente (0 si hace más de 5 s que no llega). */
    public int current() { return System.currentTimeMillis() - bpmAt < 5000 ? bpm : 0; }
    public boolean connected() { return "conectado".equals(state); }
    public String name() { return name; }

    private void status(String s) {
        state = s;
        Listener l = listener;
        if (l != null) main.post(() -> l.status(s, name, address));
    }

    private BluetoothAdapter adapter() {
        BluetoothManager bm = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
        return bm == null ? null : bm.getAdapter();
    }

    @SuppressLint("MissingPermission")
    public void scan() {
        BluetoothAdapter ad = adapter();
        if (ad == null || !ad.isEnabled()) { status("bluetooth_apagado"); return; }
        scanner = ad.getBluetoothLeScanner();
        if (scanner == null) { status("bluetooth_apagado"); return; }
        stopScan();
        seen.clear();
        status("buscando");
        try {
            BluetoothManager bm = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
            List<BluetoothDevice> con = bm.getConnectedDevices(BluetoothProfile.GATT);
            for (BluetoothDevice d : con) found(d, false, d.getName());
        } catch (Exception ignored) {}
        scanCb = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) {
                BluetoothDevice d = r.getDevice();
                boolean hr = false;
                if (r.getScanRecord() != null && r.getScanRecord().getServiceUuids() != null)
                    for (ParcelUuid u : r.getScanRecord().getServiceUuids()) if (HR_SERVICE.equals(u.getUuid())) hr = true;
                String n = d.getName();
                if (n == null && r.getScanRecord() != null) n = r.getScanRecord().getDeviceName();
                if (!hr && (n == null || n.isEmpty())) return;
                found(d, hr, n);
            }
            @Override public void onScanFailed(int code) { status("error"); }
        };
        try {
            scanner.startScan(null, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanCb);
        } catch (Exception e) { status("sin_permiso"); return; }
        main.postDelayed(() -> { if (scanCb != null) { stopScan(); if ("buscando".equals(state)) status("fin_busqueda"); } }, 20000);
    }

    @SuppressLint("MissingPermission")
    private void found(BluetoothDevice d, boolean hr, String n) {
        if (!seen.add(d.getAddress())) return;
        Listener l = listener;
        String nm = n != null ? n : d.getAddress();
        if (l != null) main.post(() -> l.found(d.getAddress(), nm, hr));
    }

    @SuppressLint("MissingPermission")
    private void stopScan() {
        if (scanner != null && scanCb != null) { try { scanner.stopScan(scanCb); } catch (Exception ignored) {} }
        scanCb = null;
    }

    /** Conecta con un aparato guardado; si se corta, lo reintenta solo. */
    @SuppressLint("MissingPermission")
    public void connect(String addr) {
        BluetoothAdapter ad = adapter();
        if (ad == null || !ad.isEnabled()) { status("bluetooth_apagado"); return; }
        if (connected() && addr.equals(address)) { status("conectado"); return; }
        stopScan();
        wanted = true; address = addr;
        if (gatt != null) { try { gatt.close(); } catch (Exception ignored) {} gatt = null; }
        BluetoothDevice d;
        try { d = ad.getRemoteDevice(addr); } catch (Exception e) { status("error"); return; }
        name = d.getName();
        status("conectando");
        try {
            gatt = d.connectGatt(ctx, true, cb, BluetoothDevice.TRANSPORT_LE);
        } catch (SecurityException e) { status("sin_permiso"); }
    }

    private final BluetoothGattCallback cb = new BluetoothGattCallback() {
        @SuppressLint("MissingPermission")
        @Override public void onConnectionStateChange(BluetoothGatt g, int st, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) { try { g.discoverServices(); } catch (SecurityException ignored) {} }
            else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                bpm = 0;
                if (wanted) { status("desconectado"); main.postDelayed(() -> { if (wanted && address != null) connect(address); }, 4000); }
            }
        }
        @SuppressLint("MissingPermission")
        @Override public void onServicesDiscovered(BluetoothGatt g, int st) {
            BluetoothGattService sv = g.getService(HR_SERVICE);
            BluetoothGattCharacteristic ch = sv == null ? null : sv.getCharacteristic(HR_MEAS);
            if (ch == null) { wanted = false; status("sin_pulso"); try { g.disconnect(); } catch (Exception ignored) {} return; }
            try {
                g.setCharacteristicNotification(ch, true);
                BluetoothGattDescriptor ds = ch.getDescriptor(CCCD);
                if (ds != null) {
                    if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(ds, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    else { ds.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE); g.writeDescriptor(ds); }
                }
            } catch (SecurityException e) { status("sin_permiso"); return; }
            status("conectado");
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] v) { beat(v); }
        @Override @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) { if (Build.VERSION.SDK_INT < 33) beat(c.getValue()); }
    };

    private void beat(byte[] v) {
        if (v == null || v.length < 2) return;
        int flags = v[0] & 0xff;
        int b = (flags & 1) != 0 && v.length >= 3 ? ((v[1] & 0xff) | ((v[2] & 0xff) << 8)) : (v[1] & 0xff);
        if (b <= 20 || b > 250) return;
        bpm = b; bpmAt = System.currentTimeMillis();
    }

    @SuppressLint("MissingPermission")
    public void stop() {
        wanted = false;
        stopScan();
        if (gatt != null) { try { gatt.disconnect(); gatt.close(); } catch (Exception ignored) {} gatt = null; }
        bpm = 0;
        status("apagado");
    }
}
