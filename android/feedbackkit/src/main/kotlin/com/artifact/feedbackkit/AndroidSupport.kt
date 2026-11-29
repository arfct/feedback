package com.artifact.feedbackkit

import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.security.KeyStore
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.math.max
import kotlin.math.roundToInt

/** The report's `meta` from what Android reports. */
internal object AndroidMeta {
    fun current(context: Context, route: String?): FeedbackMeta {
        val info = runCatching {
            if (Build.VERSION.SDK_INT >= 33) {
                context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
        }.getOrNull()
        val build = info?.let {
            if (Build.VERSION.SDK_INT >= 28) it.longVersionCode.toString() else @Suppress("DEPRECATION") it.versionCode.toString()
        }
        val locale = Locale.getDefault().let { listOf(it.language, it.country).filter(String::isNotEmpty).joinToString("_") }
        return FeedbackMetaBuilder.build(
            platform = "Android",
            version = info?.versionName,
            build = build,
            osVersion = Build.VERSION.RELEASE,
            device = FeedbackMetaBuilder.deviceName(Build.MANUFACTURER ?: "", Build.MODEL ?: ""),
            locale = locale.ifEmpty { null },
            uptimeSeconds = (SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()) / 1000,
            route = route,
        )
    }
}

/** Draws markup with android.graphics, for the uploaded image. */
internal object MarkupPainter {
    fun draw(canvas: Canvas, markup: List<FeedbackMarkup>, width: Float, height: Float, weight: Float) {
        val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = FeedbackImageEncoder.INK.toInt()
            style = Paint.Style.STROKE
            strokeWidth = weight
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        val black = Paint().apply { color = android.graphics.Color.BLACK; style = Paint.Style.FILL }
        for (shape in markup) {
            when (shape.tool) {
                FeedbackMarkup.Tool.Pen -> {
                    val path = Path()
                    shape.points.forEachIndexed { i, p ->
                        val x = (p.x * width).toFloat()
                        val y = (p.y * height).toFloat()
                        if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                    }
                    canvas.drawPath(path, ink)
                }
                FeedbackMarkup.Tool.Box, FeedbackMarkup.Tool.Redact -> {
                    val r = shape.rect
                    val rect = android.graphics.RectF((r.minX * width).toFloat(), (r.minY * height).toFloat(), (r.maxX * width).toFloat(), (r.maxY * height).toFloat())
                    canvas.drawRect(rect, if (shape.tool == FeedbackMarkup.Tool.Redact) black else ink.apply { strokeCap = Paint.Cap.BUTT })
                }
            }
        }
    }
}

/** The screenshot with its markup burned in, at a scale, compressed. */
internal class AndroidBitmapCodec(private val source: Bitmap, private val markup: List<FeedbackMarkup>) : FeedbackBitmapCodec {
    private val cache = HashMap<Double, Bitmap>()

    private fun flattened(scale: Double): Bitmap = cache.getOrPut(scale) {
        val w = max(1, (source.width * scale).roundToInt())
        val h = max(1, (source.height * scale).roundToInt())
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawBitmap(source, null, android.graphics.Rect(0, 0, w, h), Paint(Paint.FILTER_BITMAP_FLAG))
        // The weight for the full image, scaled with it, as iOS does.
        MarkupPainter.draw(canvas, markup, w.toFloat(), h.toFloat(), (FeedbackImageEncoder.weight(source.width) * scale).toFloat())
        out
    }

    override fun png(scale: Double): ByteArray? = compress(scale, Bitmap.CompressFormat.PNG, 100)

    override fun jpeg(scale: Double, quality: Double): ByteArray? = compress(scale, Bitmap.CompressFormat.JPEG, (quality * 100).roundToInt())

    private fun compress(scale: Double, format: Bitmap.CompressFormat, quality: Int): ByteArray? = runCatching {
        ByteArrayOutputStream().also { flattened(scale).compress(format, quality, it) }.toByteArray()
    }.getOrNull()
}

/**
 * The sender's GitHub token, encrypted with an AES key in the Android
 * Keystore, in private preferences named for the relay host. One per relay,
 * like the iOS Keychain item.
 */
class KeystoreTokenStore(context: Context, relay: String) : FeedbackTokenStore {
    private val name = TokenScope.name(relay)
    private val prefs = context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(name, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return generator.generateKey()
    }

    override fun token(): String? = runCatching {
        val stored = prefs.getString("token", null) ?: return null
        val bytes = Base64.decode(stored, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
    }.getOrNull()

    override fun login(): String? = prefs.getString("login", null)

    override fun save(token: String, login: String?) {
        runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            val sealed = cipher.iv + cipher.doFinal(token.toByteArray(Charsets.UTF_8))
            prefs.edit().putString("token", Base64.encodeToString(sealed, Base64.NO_WRAP)).putString("login", login).apply()
        }
    }

    override fun clear() {
        prefs.edit().clear().apply()
    }
}
