package app.vuurtoren

import java.io.File

/**
 * The scan folders under `files/scans/` ([PageScans]), without Android, so they are tested on the
 * JVM (ScanFilesTest).
 */

/** A scan kept on the phone, as `scan.json` says (`created` in epoch ms). */
data class SavedScanMeta(val id: String, val created: Long, val pages: Int)

private fun pendingFile(dir: File) = File(dir, ".pending")

/** The id of the scan Google's scanner is open for, if any. */
fun readPendingId(dir: File): String? =
  pendingFile(dir).takeIf { it.isFile }?.readText()?.trim()?.takeIf { scanIdOk(it) }

/**
 * A new scan's folder, marked `pending`, and `.pending` naming it. Run on [PageScans.io], like
 * [listScans], so a listing never sees the folder before `.pending`.
 */
fun prepareScan(dir: File, id: String) {
  dir.mkdirs()
  writeAtomically(pendingFile(dir), id)
  val folder = File(dir, id)
  folder.mkdirs()
  File(folder, "pending").writeText("")
}

/** Forget the open scan. */
fun clearPending(dir: File) {
  pendingFile(dir).delete()
}

/** Write `text` to a temp file next to `file`, then rename it over `file`. */
fun writeAtomically(file: File, text: String) {
  val temp = File(file.parentFile, "${file.name}.tmp")
  temp.writeText(text)
  if (!temp.renameTo(file)) {
    temp.delete()
    throw java.io.IOException("${file.name} could not be written")
  }
}

/**
 * The scans in `dir`, newest first, each read by `meta` from its `scan.json`. A folder whose
 * `scan.json` can't be read is deleted, and so is one still `pending` that is not `open`, the scan
 * the scanner is open for.
 */
fun listScans(dir: File, open: String?, meta: (File) -> SavedScanMeta): List<SavedScanMeta> {
  val scans = mutableListOf<SavedScanMeta>()
  for (f in dir.listFiles().orEmpty()) {
    if (!f.isDirectory || !scanIdOk(f.name)) continue
    val json = File(f, "scan.json")
    if (json.isFile) {
      try {
        scans += meta(json).copy(id = f.name)
      } catch (e: Exception) {
        f.deleteRecursively()
      }
    } else if (File(f, "pending").exists() && f.name != open) {
      f.deleteRecursively()
    }
  }
  return scans.sortedByDescending { it.created }
}

/**
 * The scanner's page file when it is a `file:` path inside `cacheDir` (Google's scanner keeps its
 * JPEGs in the app's cache), else null.
 */
fun ownCacheFile(scheme: String?, path: String?, cacheDir: File): File? {
  if (scheme != "file" || path == null) return null
  val file = File(path).canonicalFile
  val cache = cacheDir.canonicalFile
  return file.takeIf { it.path.startsWith(cache.path + File.separator) }
}
