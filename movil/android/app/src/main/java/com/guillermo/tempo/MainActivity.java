package com.guillermo.tempo;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TempoPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
