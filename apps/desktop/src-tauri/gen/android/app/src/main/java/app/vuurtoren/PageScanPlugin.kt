package app.vuurtoren

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.Rect
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import androidx.activity.result.IntentSenderRequest
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.MlKitException
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.ByteArrayOutputStream
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class ScanIdArgs {
  lateinit var id: String
}

@InvokeArg
class ScanPageArgs {
  lateinit var id: String
  var n: Int = 0
  /** `photo` only: the photo's long side ([photoSide]); the check screen's size when absent. */
  var longSide: Int? = null
}

@InvokeArg
class ScanTextArgs {
  lateinit var id: String
  lateinit var text: String
  var title: String? = null
}

@InvokeArg
class MirrorArgs {
  var on: Boolean = false
}

/**
 * Scan pages on Android (`src/mobile.rs` calls it; apps/web/src/platform/pageScan.ts uses it):
 * Google's document scanner finds, crops and straightens the pages, and ML Kit Text Recognition
 * (the bundled Latin model) reads their layout on the phone. The page photos stay in the app's
 * private files ([PageScans]) and are deleted when the text is added to the library, on the
 * check screen's Cancel, or on Delete under Saved scans. A scan that could not be added because no
 * language server answered stays, with the text checked on the check screen when there is one. Each photo and its layout go only to the
 * learner's own server or computer to be read (`POST /ocr/page`); a server that can't read them
 * gets ML Kit's words, boxes and confidences (`POST /ocr/text`).
 */
@TauriPlugin
class PageScanPlugin(private val activity: Activity) : Plugin(activity) {
  private val ctx: Context
    get() = activity.applicationContext

  private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

  private fun fail(invoke: Invoke, e: Throwable) = invoke.reject(e.message ?: e.javaClass.simpleName)

  /** The scan's folder, or a rejection when the id is not one of ours. */
  private fun folder(invoke: Invoke, id: String): File? {
    if (!scanIdOk(id)) {
      invoke.reject("Not a scan.")
      return null
    }
    return PageScans.scanDir(ctx, id)
  }

  /** Google Play services are there. The scanner's own module is checked by `scan`. */
  @Command
  fun available(invoke: Invoke) {
    val ok =
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(ctx) == ConnectionResult.SUCCESS
    invoke.resolve(if (ok) JSObject().put("ok", true) else JSObject().put("ok", false).put("reason", "no-play-services"))
  }

  /**
   * Open Google's scanner, with its gallery button: Scan pages and Choose photo both open it
   * (ML Kit has no option to open on the gallery), so a photo from the gallery is cropped,
   * straightened and read like a scanned page. Answers `{id, pages}` after Done, `{cancelled: true}`, or
   * `{unavailable: "unsupported" | "module"}` when the scanner cannot run on this phone.
   */
  @Command
  fun scan(invoke: Invoke) {
    val main = activity as? MainActivity
    if (main == null) {
      invoke.reject("Scanning needs the app's own window.")
      return
    }
    val options =
      GmsDocumentScannerOptions.Builder()
        .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
        .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
        .setGalleryImportAllowed(true)
        .setPageLimit(30)
        .build()
    GmsDocumentScanning.getClient(options)
      .getStartScanIntent(main)
      .addOnSuccessListener { sender ->
        main.runOnUiThread {
          try {
            PageScans.start(main, invoke, IntentSenderRequest.Builder(sender).build())
          } catch (e: Exception) {
            fail(invoke, e)
          }
        }
      }
      .addOnFailureListener { e ->
        val why =
          if (e is MlKitException && e.errorCode == MlKitException.UNSUPPORTED) "unsupported" else "module"
        invoke.resolve(JSObject().put("unavailable", why))
      }
  }

  /**
   * The scans kept on the phone, newest first ([listScans]). A folder whose scanner answer never
   * came back, or whose `scan.json` is malformed, is deleted; a scan whose pages could not be
   * copied is copied again.
   */
  @Command
  fun list(invoke: Invoke) {
    PageScans.io.execute {
      try {
        val scans =
          listScans(
            PageScans.dir(ctx),
            PageScans.pendingId(ctx),
            { text ->
              val m = JSONObject(text)
              SavedScanMeta("", m.getLong("created"), m.getInt("pages"))
            },
            { folder -> PageScans.keep(ctx, folder, readSources(folder)) },
          )
        val out = JSONArray()
        for (s in scans) {
          out.put(
            JSONObject()
              .put("id", s.id)
              .put("created", s.created)
              .put("pages", s.pages)
              .put("text", s.text ?: JSONObject.NULL)
              .put("title", s.title ?: JSONObject.NULL)
          )
        }
        invoke.resolve(JSObject().put("scans", out))
      } catch (e: Exception) {
        fail(invoke, e)
      }
    }
  }

  /** Page `n` read by ML Kit: `{n, width, height, words}`; kept as `page-<n>.json`. */
  @Command
  fun read(invoke: Invoke) {
    val args = invoke.parseArgs(ScanPageArgs::class.java)
    val dir = folder(invoke, args.id) ?: return
    PageScans.io.execute {
      try {
        val cached = File(dir, "page-${args.n}.json")
        if (!cached.isFile) {
          writeAtomically(cached, readPage(File(dir, "page-${args.n}.jpg"), args.n).toString())
          mirror(args.id, args.n, dir)
        }
        invoke.resolve(JSObject(cached.readText()))
      } catch (e: Exception) {
        fail(invoke, e)
      }
    }
  }

  private fun readPage(jpg: File, n: Int): JSONObject {
    require(jpg.isFile) { "Page $n of this scan is not on the phone." }
    val (width, height) = uprightSize(jpg)
    val text = Tasks.await(recognizer.process(InputImage.fromFilePath(ctx, Uri.fromFile(jpg))))
    val raw = mutableListOf<RawWord>()
    var line = 0
    text.textBlocks.forEachIndexed { b, block ->
      for (l in block.lines) {
        val lineBox = l.boundingBox?.toIntBox()
        for (e in l.elements) raw += RawWord(e.text, e.confidence, e.boundingBox?.toIntBox(), lineBox, b, line)
        line++
      }
    }
    val words = JSONArray()
    for (w in toPageWords(raw, width, height)) {
      words.put(
        JSONObject()
          .put("text", w.text)
          .put("conf", w.conf ?: JSONObject.NULL)
          .put("x", w.x)
          .put("y", w.y)
          .put("w", w.w)
          .put("h", w.h)
          .put("block", w.block)
          .put("line", w.line)
      )
    }
    return JSONObject().put("n", n).put("width", width).put("height", height).put("words", words)
  }

  /**
   * Page `n` as a JPEG: `{src, width, height}`. Long side 1400 for the check screen, or
   * `longSide` ([photoSide]) for the server to read. Always the scanner's own cleaned page.
   */
  @Command
  fun photo(invoke: Invoke) {
    val args = invoke.parseArgs(ScanPageArgs::class.java)
    val dir = folder(invoke, args.id) ?: return
    PageScans.io.execute {
      try {
        val jpg = File(dir, "page-${args.n}.jpg")
        require(jpg.isFile) { "Page ${args.n} of this scan is not on the phone." }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(jpg.path, bounds)
        val side = photoSide(args.longSide)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side) sample *= 2
        val decoded =
          BitmapFactory.decodeFile(jpg.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalStateException("Page ${args.n} could not be opened.")
        val scale = minOf(1f, side.toFloat() / maxOf(decoded.width, decoded.height))
        val m = Matrix().apply {
          postScale(scale, scale)
          postRotate(rotation(jpg).toFloat())
        }
        val shown = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, m, true)
        val out = ByteArrayOutputStream()
        shown.compress(Bitmap.CompressFormat.JPEG, photoQuality(side), out)
        val src = "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        invoke.resolve(JSObject().put("src", src).put("width", shown.width).put("height", shown.height))
      } catch (e: Exception) {
        fail(invoke, e)
      }
    }
  }

  /**
   * Keep the text checked on the check screen with its scan (`checked.txt`), when adding it
   * failed because no language server answered. Finish then skips the check screen.
   */
  @Command
  fun keepText(invoke: Invoke) {
    val args = invoke.parseArgs(ScanTextArgs::class.java)
    val dir = folder(invoke, args.id) ?: return
    PageScans.io.execute {
      try {
        require(File(dir, "scan.json").isFile) { "This scan is not on the phone." }
        keepCheckedText(dir, args.text, args.title)
        invoke.resolve()
      } catch (e: Exception) {
        fail(invoke, e)
      }
    }
  }

  /** Delete a scan: its photos and words leave the phone (and the test app's bench copy). */
  @Command
  fun discard(invoke: Invoke) {
    val args = invoke.parseArgs(ScanIdArgs::class.java)
    val dir = folder(invoke, args.id) ?: return
    PageScans.io.execute {
      dir.deleteRecursively()
      if (BuildConfig.TEST_APP) mirrorDir(args.id)?.deleteRecursively()
      invoke.resolve()
    }
  }

  /**
   * Test app only: while on, every page read is also copied (JPEG and words) to the app's
   * external files, where `adb pull` can reach it for comparing ML Kit with RapidOCR.
   */
  @Command
  fun benchMirror(invoke: Invoke) {
    if (!BuildConfig.TEST_APP) {
      invoke.reject("Only in the test app.")
      return
    }
    val on = invoke.parseArgs(MirrorArgs::class.java).on
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("benchMirror", on).apply()
    invoke.resolve()
  }

  private fun mirrorDir(id: String): File? = ctx.getExternalFilesDir(null)?.let { File(File(it, "scans"), id) }

  private fun mirror(id: String, n: Int, dir: File) {
    if (!BuildConfig.TEST_APP) return
    if (!ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("benchMirror", false)) return
    val to = mirrorDir(id) ?: return
    to.mkdirs()
    for (name in listOf("page-$n.jpg", "page-$n.json")) File(dir, name).copyTo(File(to, name), overwrite = true)
  }

  private fun rotation(jpg: File): Int =
    when (ExifInterface(jpg.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90
      ExifInterface.ORIENTATION_ROTATE_180 -> 180
      ExifInterface.ORIENTATION_ROTATE_270 -> 270
      else -> 0
    }

  /** The page's size as ML Kit sees it (EXIF orientation applied; the scanner's JPEGs are upright). */
  private fun uprightSize(jpg: File): Pair<Int, Int> {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(jpg.path, o)
    require(o.outWidth > 0 && o.outHeight > 0) { "The page photo could not be opened." }
    return if (rotation(jpg) % 180 == 90) o.outHeight to o.outWidth else o.outWidth to o.outHeight
  }

  private fun Rect.toIntBox() = IntBox(left, top, right, bottom)

  private companion object {
    const val PREFS = "vuurtoren-pagescan"
  }
}
