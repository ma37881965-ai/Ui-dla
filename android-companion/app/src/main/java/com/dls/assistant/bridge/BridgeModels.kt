package com.dls.assistant.bridge

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class NormPoint(val x: Float, val y: Float)

data class GestureStepPayload(
    val stepIndex: Int,
    val pointerId: Int,
    val controlName: String,
    val eventKind: String,
    val curveType: String,
    val startOffsetMs: Long,
    val durationMs: Long,
    val normStart: NormPoint,
    val normControl: NormPoint?,
    val normControl1: NormPoint?,
    val normControl2: NormPoint?,
    val normEnd: NormPoint
)

data class GestureCommandPayload(
    val commandId: String,
    val actionType: String,
    val subLabel: String,
    val reactionDelayMs: Long,
    val cooldownBeforeNextMs: Long,
    val humanizationApplied: Boolean,
    val steps: List<GestureStepPayload>
)

object BridgeSettingsStore {
    private const val PREFS_NAME = "dls_bridge_settings"
    private const val KEY_BASE_URL = "bridge_base_url"
    private const val KEY_TOKEN = "bridge_token"
    private const val KEY_INTERVAL_MS = "capture_interval_ms"

    fun save(context: Context, baseUrl: String, token: String, intervalMs: Long) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_BASE_URL, baseUrl.trim().trimEnd('/'))
            .putString(KEY_TOKEN, token.trim())
            .putLong(KEY_INTERVAL_MS, intervalMs.coerceIn(800L, 10000L))
            .apply()
    }

    fun getBaseUrl(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_BASE_URL, "")
            .orEmpty()
    }

    fun getToken(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_TOKEN, "")
            .orEmpty()
    }

    fun getCaptureIntervalMs(context: Context): Long {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(KEY_INTERVAL_MS, 2000L)
            .coerceIn(800L, 10000L)
    }
}

object BridgeJsonParser {
    private fun optNormPoint(parent: JSONObject, key: String): NormPoint? {
        val obj = parent.optJSONObject(key) ?: return null
        return NormPoint(
            obj.optDouble("x", 50.0).toFloat(),
            obj.optDouble("y", 50.0).toFloat()
        )
    }

    fun parseCommandsResponse(rawJson: String): List<GestureCommandPayload> {
        val root = JSONObject(rawJson)
        val arr = root.optJSONArray("commands") ?: JSONArray()
        val result = ArrayList<GestureCommandPayload>(arr.length())

        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val stepsArr = obj.optJSONArray("steps") ?: JSONArray()
            val steps = ArrayList<GestureStepPayload>(stepsArr.length())

            for (j in 0 until stepsArr.length()) {
                val s = stepsArr.optJSONObject(j) ?: continue
                val startPt = optNormPoint(s, "normStart") ?: continue
                val endPt = optNormPoint(s, "normEnd") ?: continue

                steps.add(
                    GestureStepPayload(
                        stepIndex = s.optInt("stepIndex", j + 1),
                        pointerId = s.optInt("pointerId", 0),
                        controlName = s.optString("controlName", ""),
                        eventKind = s.optString("eventKind", "tap"),
                        curveType = s.optString("curveType", "linear_fixed"),
                        startOffsetMs = s.optLong("startOffsetMs", 0L).coerceAtLeast(0L),
                        durationMs = s.optLong("durationMs", 100L).coerceAtLeast(35L),
                        normStart = startPt,
                        normControl = optNormPoint(s, "normControl"),
                        normControl1 = optNormPoint(s, "normControl1"),
                        normControl2 = optNormPoint(s, "normControl2"),
                        normEnd = endPt
                    )
                )
            }

            result.add(
                GestureCommandPayload(
                    commandId = obj.optString("commandId", ""),
                    actionType = obj.optString("actionType", "PASS"),
                    subLabel = obj.optString("subLabel", ""),
                    reactionDelayMs = obj.optLong("reactionDelayMs", 0L).coerceAtLeast(0L),
                    cooldownBeforeNextMs = obj.optLong("cooldownBeforeNextMs", 0L).coerceAtLeast(0L),
                    humanizationApplied = obj.optBoolean("humanizationApplied", true),
                    steps = steps
                )
            )
        }
        return result
    }
}
