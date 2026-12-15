package com.guillermo.tempo;

import android.os.Bundle;

import androidx.activity.result.ActivityResultLauncher;

import com.getcapacitor.BridgeActivity;

import java.util.Set;

public class MainActivity extends BridgeActivity {
    public static MainActivity self;
    private ActivityResultLauncher<Set<String>> healthLauncher;
    private Salud.Done healthCb;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TempoPlugin.class);
        super.onCreate(savedInstanceState);
        self = this;
        // Permisos de Health Connect: se registra aquí porque Android exige hacerlo al crear la pantalla
        healthLauncher = registerForActivityResult(Salud.contrato(), granted -> {
            Salud.Done cb = healthCb; healthCb = null;
            if (cb != null) cb.done(granted != null && granted.containsAll(Salud.PERMISOS), null);
        });
    }

    public void askHealth(Salud.Done cb) {
        healthCb = cb;
        try { healthLauncher.launch(Salud.PERMISOS); }
        catch (Exception e) { healthCb = null; cb.done(false, e.getMessage()); }
    }

    @Override
    public void onDestroy() {
        if (self == this) self = null;
        super.onDestroy();
    }
}
