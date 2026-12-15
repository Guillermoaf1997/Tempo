package com.guillermo.tempo

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.metadata.Device
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Length
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

/** Guarda las carreras en Health Connect (la app Salud de Android). */
object Salud {

    fun interface Done { fun done(ok: Boolean, msg: String?) }

    @JvmField
    val PERMISOS: Set<String> = setOf(
        HealthPermission.getWritePermission(ExerciseSessionRecord::class),
        HealthPermission.getWritePermission(DistanceRecord::class),
        HealthPermission.getWritePermission(HeartRateRecord::class),
        HealthPermission.getWritePermission(ElevationGainedRecord::class)
    )

    /** "ok", "instalar" (falta la app o actualizarla) o "no" (este móvil no la admite) */
    @JvmStatic
    fun estado(ctx: Context): String = when (HealthConnectClient.getSdkStatus(ctx)) {
        HealthConnectClient.SDK_AVAILABLE -> "ok"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "instalar"
        else -> "no"
    }

    @JvmStatic
    fun contrato() = PermissionController.createRequestPermissionResultContract()

    @JvmStatic
    fun concedidos(ctx: Context, cb: Done) {
        CoroutineScope(Dispatchers.Main).launch {
            try {
                val g = HealthConnectClient.getOrCreate(ctx).permissionController.getGrantedPermissions()
                cb.done(g.containsAll(PERMISOS), null)
            } catch (e: Exception) {
                cb.done(false, e.message)
            }
        }
    }

    /** Escribe una carrera: sesión de running, distancia, desnivel y pulso. */
    @JvmStatic
    fun guardar(ctx: Context, json: String, cb: Done) {
        CoroutineScope(Dispatchers.Main).launch {
            try {
                val r = JSONObject(json)
                val start = Instant.ofEpochMilli(r.getLong("start"))
                val end = Instant.ofEpochMilli(r.getLong("start") + maxOf(r.optLong("elapsed", 0), r.optLong("moving", 0), 60000L))
                val off = ZoneId.systemDefault().rules.getOffset(start)
                val id = r.optString("id", "r" + r.getLong("start"))
                fun meta(sufijo: String) = Metadata.activelyRecorded(
                    clientRecordId = "tempo-$id-$sufijo",
                    clientRecordVersion = 1L,
                    device = Device(type = Device.TYPE_PHONE)
                )
                val lista = mutableListOf<Record>()
                lista.add(ExerciseSessionRecord(
                    startTime = start, startZoneOffset = off, endTime = end, endZoneOffset = off,
                    exerciseType = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
                    title = r.optString("name", "Carrera"),
                    metadata = meta("sesion")
                ))
                val dist = r.optDouble("dist", 0.0)
                if (dist > 1) lista.add(DistanceRecord(
                    startTime = start, startZoneOffset = off, endTime = end, endZoneOffset = off,
                    distance = Length.meters(dist), metadata = meta("distancia")
                ))
                val climb = r.optDouble("climb", 0.0)
                if (climb > 0) lista.add(ElevationGainedRecord(
                    startTime = start, startZoneOffset = off, endTime = end, endZoneOffset = off,
                    elevation = Length.meters(climb), metadata = meta("desnivel")
                ))
                val hr = r.optJSONArray("hr")
                if (hr != null && hr.length() > 0) {
                    val samples = mutableListOf<HeartRateRecord.Sample>()
                    for (i in 0 until hr.length()) {
                        val p = hr.getJSONArray(i)
                        val t = Instant.ofEpochMilli(r.getLong("start") + p.getLong(0))
                        if (t.isBefore(start) || !t.isBefore(end)) continue
                        samples.add(HeartRateRecord.Sample(time = t, beatsPerMinute = p.getLong(1)))
                    }
                    if (samples.isNotEmpty()) lista.add(HeartRateRecord(
                        startTime = start, startZoneOffset = off, endTime = end, endZoneOffset = off,
                        samples = samples, metadata = meta("pulso")
                    ))
                }
                withContext(Dispatchers.IO) { HealthConnectClient.getOrCreate(ctx).insertRecords(lista) }
                cb.done(true, null)
            } catch (e: Exception) {
                cb.done(false, e.message ?: e.toString())
            }
        }
    }
}
