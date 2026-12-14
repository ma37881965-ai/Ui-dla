package com.dls.assistant.bridge

import android.os.Build
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object BridgeClient {

    fun postFrame(
        baseUrl: String,
        bearerToken: String,
        imageBase64: String,
        width: Int,
        height: Int,
        frameDHash: String? = null
    ): Boolean {
        if (baseUrl.isBlank() || bearerToken.isBlank()) return false
        val body = JSONObject().apply {
            put("imageBase64", imageBase64)
            put("mimeType", "image/jpeg")
            put("width", width)
            put("height", height)
            put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}")
            put("captureSource", "android_mediaprojection")
            put("visionProfile", "fast_realtime")
            if (!frameDHash.isNullOrBlank()) {
                put("frameDHash", frameDHash)
            }
        }

        return postJson("$baseUrl/api/bridge/frame", bearerToken, body)
    }

    fun fetchPendingCommands(
        baseUrl: String,
        bearerToken: String
    ): List<GestureCommandPayload> {
        if (baseUrl.isBlank() || bearerToken.isBlank()) return emptyList()
        var conn: HttpURLConnection? = null
        return try {
            val url = URL("$baseUrl/api/bridge/commands")
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 8000
                setRequestProperty("Authorization", "Bearer $bearerToken")
                setRequestProperty("X-Device-Name", "${Build.MANUFACTURER} ${Build.MODEL}")
            }
            if (conn.responseCode in 200..299) {
                val raw = BufferedReader(InputStreamReader(conn.inputStream)).use {
                    it.readText()
                }
                BridgeJsonParser.parseCommandsResponse(raw)
            } else {
                emptyList()
            }
        } catch (_: Exception) {
            emptyList()
        } finally {
            conn?.disconnect()
        }
    }

    fun postAck(
        baseUrl: String,
        bearerToken: String,
        commandId: String,
        status: String,
        errorMessage: String? = null
    ): Boolean {
        if (baseUrl.isBlank() || bearerToken.isBlank() || commandId.isBlank()) return false
        val body = JSONObject().apply {
            put("commandId", commandId)
            put("status", status)
            if (!errorMessage.isNullOrBlank()) {
                put("errorMessage", errorMessage)
            }
        }
        return postJson("$baseUrl/api/bridge/ack", bearerToken, body)
    }

    private fun postJson(
        endpoint: String,
        bearerToken: String,
        payload: JSONObject
    ): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(endpoint)
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 6000
                readTimeout = 20000
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }
            conn.responseCode in 200..299
        } catch (_: Exception) {
            false
        } finally {
            conn?.disconnect()
        }
    }
}
