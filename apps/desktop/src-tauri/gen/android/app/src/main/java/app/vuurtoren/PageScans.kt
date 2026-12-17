package app.vuurtoren

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import java.io.File
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The scans of Add text -> Photo -> Scan pages, kept in the app's private files until the text is
 * added to the library, the check screen's Cancel, or Delete under Saved scans
 * (`PageScanPlugin.discard`). Only words and boxes go to the server; the photos stay here.
 *
 * `files/scans/<id>/` holds `page-<n>.jpg`, `scan.json` (`{"created", "pages"}`) once the scanner
 * answered, `page-<n>.json` (the words read by ML Kit) once a page was read, and `pending` while
 * Google's scanner is open. `sources` names the scanner's pages until they are all copied, so a
 * failed copy is tried again. `files/scans/.pending` names the scan the scanner is open for.
 *
 * The scanner's answer comes through a launcher that `MainActivity` registers in every
 * `onCreate`, not through Tauri's own activity result, which is kept in memory only: when Android
 * closes Vuurtoren while the scanner is open, the answer still arrives in the new activity, the
 * pages are copied here, and the scan is listed as a Saved scan on the next `list`.
 */
object PageScans {
  private const val TAG = "PageScans"

  /** The `scan` call waiting for the scanner's answer; null after the app was recreated. */
  @Volatile var waiting: Invoke? = null

  /** One background thread for copying pages, reading them with ML Kit and making photos. */
  val io: ExecutorService = Executors.newSingleThreadExecutor()

  fun dir(context: Context): File = File(context.filesDir, "scans")

  fun scanDir(context: Context, id: String): File = File(dir(context), id)

  /** The id of the scan Google's scanner is open for, if any. */
  fun pendingId(context: Context): String? = readPendingId(dir(context))

  /**
   * Open Google's scanner for a new scan; `invoke` gets the answer from [done]. The folder is
   * made on [io], where `list` runs, so a listing can't delete it before `.pending` names it.
   */
  fun start(activity: MainActivity, invoke: Invoke, request: IntentSenderRequest) {
    val ctx = activity.applicationContext
    val id = UUID.randomUUID().toString()
    io.execute {
      try {
        prepareScan(dir(ctx), id)
      } catch (e: Exception) {
        invoke.reject("The scan could not be started: ${e.message ?: e.javaClass.simpleName}")
        return@execute
      }
      activity.runOnUiThread {
        try {
          // A call still waiting has lost its answer (the page gave up on it): end it.
          waiting?.resolve(JSObject().put("cancelled", true))
          waiting = invoke
          activity.scanLauncher.launch(request)
        } catch (e: Exception) {
          if (waiting === invoke) waiting = null
          invoke.reject(e.message ?: e.javaClass.simpleName)
        }
      }
    }
  }

  private fun answer(result: JSObject) {
    val w = waiting
    waiting = null
    w?.resolve(result)
  }

  /**
   * Copy the scanner's pages into `folder` ([keepPages]); only when every page is copied are the
   * JPEGs Google's scanner left in the app's cache deleted.
   */
  fun keep(context: Context, folder: File, sources: List<String>) {
    keepPages(folder, sources, System.currentTimeMillis()) {
      context.contentResolver.openInputStream(Uri.parse(it))
    }
    for (s in sources) {
      val uri = Uri.parse(s)
      ownCacheFile(uri.scheme, uri.path, context.cacheDir)?.delete()
    }
  }

  /** The scanner's answer: keep the pages of a finished scan, or remove a cancelled one. */
  fun done(context: Context, result: ActivityResult) {
    val ctx = context.applicationContext
    io.execute {
      val id = pendingId(ctx)
      clearPending(dir(ctx))
      if (id == null) {
        answer(JSObject().put("cancelled", true))
        return@execute
      }
      val folder = scanDir(ctx, id)
      val pages =
        try {
          GmsDocumentScanningResult.fromActivityResultIntent(result.data)?.pages.orEmpty()
        } catch (e: Exception) {
          Log.w(TAG, "no scanner result", e)
          emptyList()
        }
      if (pages.isEmpty()) {
        folder.deleteRecursively()
        answer(JSObject().put("cancelled", true))
        return@execute
      }
      val sources = pages.map { it.imageUri.toString() }
      try {
        keep(ctx, folder, sources)
        answer(JSObject().put("id", id).put("pages", pages.size))
      } catch (e: Exception) {
        // The folder stays pending with the scanner's pages named, and they are not deleted:
        // the next `list` copies them again.
        Log.w(TAG, "the scanned pages could not be kept", e)
        val w = waiting
        waiting = null
        w?.reject("The scanned pages could not be kept: ${e.message ?: e.javaClass.simpleName}")
      }
    }
  }
}
