package app.vuurtoren

import java.io.File
import java.io.IOException
import java.io.InputStream

/**
 * The scan folders under `files/scans/` ([PageScans]), without Android, so they are tested on the
 * JVM (ScanFilesTest).
 */

/**
 * A scan kept on the phone, as `scan.json` says (`created` in epoch ms), and the text checked on
 * the check screen when the scan could not be added yet (`checked.txt`, [keepCheckedText]), with
 * the server's title of that text (`title.txt`).
 */
data class SavedScanMeta(
  val id: String,
  val created: Long,
  val pages: Int,
  val text: String? = null,
  val title: String? = null,
)

private fun checkedFile(folder: File) = File(folder, "checked.txt")

private fun titleFile(folder: File) = File(folder, "title.txt")

/**
 * Keep the text checked on the check screen with its scan, so Finish skips the check screen, and
 * the server's title of it (none: a title kept before is removed).
 */
fun keepCheckedText(folder: File, text: String, title: String? = null) {
  if (title == null) titleFile(folder).delete() else writeAtomically(titleFile(folder), title)
  writeAtomically(checkedFile(folder), text)
}

/** The scan's file `file`, or null when there is none or it can't be read this time. */
private fun readOptional(file: File): String? =
  try {
    file.takeIf { it.isFile }?.readText()
  } catch (e: IOException) {
    null
  }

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
    throw IOException("${file.name} could not be written")
  }
}

/**
 * The scans in `dir`, newest first, each read by `parse` from its `scan.json`, with its checked
 * text when it has one. A folder whose
 * `scan.json` is malformed is deleted; one whose `scan.json` can't be read this time (an IO error)
 * is skipped and kept. A folder still `pending` that is not `open`, the scan the scanner is open
 * for, is deleted, unless it names the scanner's pages (`sources`, a copy that failed): then
 * `retry` copies them again, and the folder is kept when that fails too.
 */
fun listScans(
  dir: File,
  open: String?,
  parse: (String) -> SavedScanMeta,
  retry: (File) -> Unit,
  read: (File) -> String = { it.readText() },
): List<SavedScanMeta> {
  val scans = mutableListOf<SavedScanMeta>()
  for (f in dir.listFiles().orEmpty()) {
    if (!f.isDirectory || !scanIdOk(f.name)) continue
    val json = File(f, "scan.json")
    if (!json.isFile && File(f, "pending").exists() && f.name != open) {
      if (!sourcesFile(f).isFile) {
        f.deleteRecursively()
        continue
      }
      try {
        retry(f)
      } catch (e: Exception) {
        continue
      }
    }
    if (!json.isFile) continue
    val text =
      try {
        read(json)
      } catch (e: IOException) {
        continue
      }
    try {
      val checked = readOptional(checkedFile(f))
      scans +=
        parse(text)
          .copy(id = f.name, text = checked, title = checked?.let { readOptional(titleFile(f)) })
    } catch (e: Exception) {
      f.deleteRecursively()
    }
  }
  return scans.sortedByDescending { it.created }
}

private fun sourcesFile(folder: File) = File(folder, "sources")

/** The scanner's pages a failed copy left to copy again, one URI or path a line. */
fun readSources(folder: File): List<String> =
  sourcesFile(folder).readText().lines().filter { it.isNotEmpty() }

/**
 * Copy the scanner's pages (`sources`, opened by `open`) into `folder` as `page-<n>.jpg`, then
 * write `scan.json` and drop `pending`. `sources` is written first: when a copy fails the folder
 * stays `pending` with it, and [listScans] tries again. The scanner's own files are not touched.
 */
fun keepPages(folder: File, sources: List<String>, created: Long, open: (String) -> InputStream?) {
  writeAtomically(sourcesFile(folder), sources.joinToString("\n"))
  sources.forEachIndexed { i, source ->
    val input = open(source) ?: throw IOException("page ${i + 1} could not be opened")
    input.use { File(folder, "page-${i + 1}.jpg").outputStream().use { out -> it.copyTo(out) } }
  }
  writeAtomically(File(folder, "scan.json"), """{"created":$created,"pages":${sources.size}}""")
  File(folder, "pending").delete()
  sourcesFile(folder).delete()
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
