package com.dls.assistant.input

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Handler
import android.os.Looper
import android.util.DisplayMetrics
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import com.dls.assistant.bridge.BridgeClient
import com.dls.assistant.bridge.BridgeSettingsStore
import com.dls.assistant.bridge.GestureCommandPayload
import com.dls.assistant.bridge.NormPoint
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ThreadLocalRandom
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class DlsAccessibilityService : AccessibilityService() {

    companion object {
        val isServiceActive = AtomicBoolean(false)
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var poller: ScheduledExecutorService? = null
    @Volatile
    private var nextEligibleGestureAtMs: Long = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        isServiceActive.set(true)
        startCommandPolling()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Window state updates handled passively; gesture execution is driven by the paired tactical bridge.
    }

    override fun onInterrupt() {
        isServiceActive.set(false)
    }

    override fun onDestroy() {
        isServiceActive.set(false)
        poller?.shutdownNow()
        super.onDestroy()
    }

    private fun startCommandPolling() {
        poller?.shutdownNow()
        poller = Executors.newSingleThreadScheduledExecutor()
        scheduleNextPoll(320L)
    }

    private fun scheduleNextPoll(delayMs: Long) {
        val exec = poller ?: return
        if (exec.isShutdown || !isServiceActive.get()) return
        exec.schedule({
            try {
                val baseUrl = BridgeSettingsStore.getBaseUrl(this@DlsAccessibilityService)
                val token = BridgeSettingsStore.getToken(this@DlsAccessibilityService)
                if (baseUrl.isNotBlank() && token.isNotBlank()) {
                    val commands = BridgeClient.fetchPendingCommands(baseUrl, token)
                    for (cmd in commands) {
                        scheduleHumanizedGesture(baseUrl, token, cmd)
                    }
                }
            } finally {
                // Randomized human-like polling jitter (205..395ms) to avoid fixed clockwork requests
                val jitterMs = ThreadLocalRandom.current().nextLong(205L, 396L)
                scheduleNextPoll(jitterMs)
            }
        }, delayMs, TimeUnit.MILLISECONDS)
    }

    private fun getScreenDimensions(): Pair<Float, Float> {
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)
        return metrics.widthPixels.toFloat().coerceAtLeast(1f) to
            metrics.heightPixels.toFloat().coerceAtLeast(1f)
    }

    private fun toScreenPx(pt: NormPoint, width: Float, height: Float): Pair<Float, Float> {
        val px = ((pt.x / 100f) * width).coerceIn(1f, width - 1f)
        val py = ((pt.y / 100f) * height).coerceIn(1f, height - 1f)
        return px to py
    }

    private fun scheduleHumanizedGesture(
        baseUrl: String,
        token: String,
        cmd: GestureCommandPayload
    ) {
        if (cmd.steps.isEmpty()) return

        val nowMs = System.currentTimeMillis()
        val cooldownWaitMs = if (cmd.humanizationApplied) {
            (nextEligibleGestureAtMs - nowMs).coerceAtLeast(0L)
        } else {
            0L
        }
        val effectiveDelayMs = maxOf(cmd.reactionDelayMs, cooldownWaitMs)
        val gestureWindowMs = cmd.steps.maxOfOrNull { it.startOffsetMs + it.durationMs } ?: 120L
        val extraGapMs = if (cmd.humanizationApplied) {
            if (cmd.cooldownBeforeNextMs > 0L) {
                cmd.cooldownBeforeNextMs
            } else {
                ThreadLocalRandom.current().nextLong(180L, 360L)
            }
        } else {
            0L
        }
        nextEligibleGestureAtMs = nowMs + effectiveDelayMs + gestureWindowMs + extraGapMs

        mainHandler.postDelayed({
            val (screenW, screenH) = getScreenDimensions()
            val builder = GestureDescription.Builder()

            for (step in cmd.steps) {
                val (sx, sy) = toScreenPx(step.normStart, screenW, screenH)
                val (ex, ey) = toScreenPx(step.normEnd, screenW, screenH)

                val path = Path().apply {
                    moveTo(sx, sy)
                    if (step.eventKind == "swipe") {
                        val c1 = step.normControl1
                        val c2 = step.normControl2
                        val ctrl = step.normControl
                        if (c1 != null && c2 != null) {
                            val (c1x, c1y) = toScreenPx(c1, screenW, screenH)
                            val (c2x, c2y) = toScreenPx(c2, screenW, screenH)
                            cubicTo(c1x, c1y, c2x, c2y, ex, ey)
                        } else if (ctrl != null) {
                            val (cx, cy) = toScreenPx(ctrl, screenW, screenH)
                            quadTo(cx, cy, ex, ey)
                        } else {
                            lineTo(ex, ey)
                        }
                    } else if (step.eventKind == "hold" && (sx != ex || sy != ey)) {
                        // Subtle human thumb pad drift while holding button
                        lineTo(ex, ey)
                    }
                }

                builder.addStroke(
                    GestureDescription.StrokeDescription(
                        path,
                        step.startOffsetMs,
                        step.durationMs
                    )
                )
            }

            val dispatched = dispatchGesture(
                builder.build(),
                object : GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        Thread {
                            BridgeClient.postAck(baseUrl, token, cmd.commandId, "executed")
                        }.start()
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        Thread {
                            BridgeClient.postAck(
                                baseUrl,
                                token,
                                cmd.commandId,
                                "cancelled",
                                "Gesture cancelled by Android window transition"
                            )
                        }.start()
                    }
                },
                null
            )

            if (!dispatched) {
                Thread {
                    BridgeClient.postAck(
                        baseUrl,
                        token,
                        cmd.commandId,
                        "failed",
                        "AccessibilityService.dispatchGesture returned false"
                    )
                }.start()
            }
        }, effectiveDelayMs)
    }
}
