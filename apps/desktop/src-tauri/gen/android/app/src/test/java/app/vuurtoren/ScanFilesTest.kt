package app.vuurtoren

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScanFilesTest {
  private val a = "11111111-1111-1111-1111-111111111111"
  private val b = "22222222-2222-2222-2222-222222222222"
  private val c = "33333333-3333-3333-3333-333333333333"

  private fun tmp(): File = Files.createTempDirectory("scans").toFile()

  /** The test's scan.json: "created,pages". */
  private fun meta(text: String): SavedScanMeta {
    val (created, pages) = text.split(",")
    return SavedScanMeta("", created.toLong(), pages.toInt())
  }

  private val noRetry: (File) -> Unit = { throw IllegalStateException("no retry") }

  private fun saved(dir: File, id: String, text: String) {
    File(dir, id).mkdirs()
    File(File(dir, id), "scan.json").writeText(text)
  }

  @Test
  fun oneUnreadableScanDoesNotHideTheOthers() {
    val dir = tmp()
    saved(dir, a, "100,2")
    saved(dir, b, "not json")
    saved(dir, c, "300,1")
    val scans = listScans(dir, null, ::meta, noRetry)
    assertEquals(listOf(c, a), scans.map { it.id })
    assertEquals(listOf(1, 2), scans.map { it.pages })
    assertFalse(File(dir, b).exists())
  }

  @Test
  fun aScanTheScannerNeverAnsweredIsRemoved() {
    val dir = tmp()
    File(dir, a).mkdirs()
    File(File(dir, a), "pending").writeText("")
    assertEquals(emptyList<SavedScanMeta>(), listScans(dir, null, ::meta, noRetry))
    assertFalse(File(dir, a).exists())
  }

  @Test
  fun theScanTheScannerIsOpenForStays() {
    val dir = tmp()
    prepareScan(dir, a)
    assertEquals(emptyList<SavedScanMeta>(), listScans(dir, readPendingId(dir), ::meta, noRetry))
    assertTrue(File(dir, a).isDirectory)
    assertEquals(a, readPendingId(dir))
  }

  @Test
  fun aScanThatCannotBeReadThisTimeIsKept() {
    val dir = tmp()
    saved(dir, a, "100,2")
    saved(dir, b, "200,1")
    val read: (File) -> String = { if (it.parentFile!!.name == b) throw java.io.IOException("busy") else it.readText() }
    assertEquals(listOf(a), listScans(dir, null, ::meta, noRetry, read).map { it.id })
    assertTrue(File(File(dir, b), "scan.json").isFile)
    assertEquals(listOf(b, a), listScans(dir, null, ::meta, noRetry).map { it.id })
  }

  @Test
  fun aCheckedTextIsListedWithItsTitle() {
    val dir = tmp()
    saved(dir, a, "100,2")
    saved(dir, b, "200,1")
    keepCheckedText(File(dir, a), "De vuurtoren\n\nHet huis.", "De vuurtoren")
    keepCheckedText(File(dir, b), "Het huis.", "Het huis")
    keepCheckedText(File(dir, b), "Het huis staat.", null)
    assertEquals(
      listOf(null, "De vuurtoren"),
      listScans(dir, null, ::meta, noRetry).map { it.title },
    )
  }

  @Test
  fun aCheckedTextIsListedWithItsScan() {
    val dir = tmp()
    saved(dir, a, "100,2")
    saved(dir, b, "200,1")
    keepCheckedText(File(dir, a), "Het huis.")
    keepCheckedText(File(dir, a), "Het huis staat.")
    assertEquals(listOf(null, "Het huis staat."), listScans(dir, null, ::meta, noRetry).map { it.text })
    assertFalse(File(File(dir, a), "checked.txt.tmp").exists())
  }

  private fun scannerPages(n: Int): List<File> {
    val cache = tmp()
    return (1..n).map { File(cache, "p$it.jpg").apply { writeText("jpg$it") } }
  }

  private fun openFile(path: String) = File(path).inputStream()

  @Test
  fun keptPagesMakeASavedScan() {
    val dir = tmp()
    prepareScan(dir, a)
    clearPending(dir)
    val pages = scannerPages(2)
    keepPages(File(dir, a), pages.map { it.path }, 500, ::openFile)
    assertEquals("jpg2", File(File(dir, a), "page-2.jpg").readText())
    assertFalse(File(File(dir, a), "pending").exists())
    assertFalse(File(File(dir, a), "sources").exists())
  }

  @Test
  fun aFailedCopyKeepsTheScanPendingAndARetryFinishesIt() {
    val dir = tmp()
    prepareScan(dir, a)
    clearPending(dir)
    val pages = scannerPages(2)
    val folder = File(dir, a)
    val broken: (String) -> java.io.InputStream = {
      if (it == pages[1].path) throw java.io.IOException("disk full") else openFile(it)
    }
    try {
      keepPages(folder, pages.map { it.path }, 500, broken)
      throw AssertionError("expected the copy to fail")
    } catch (e: java.io.IOException) {}
    assertTrue(File(folder, "pending").exists())
    assertEquals(pages.map { it.path }, readSources(folder))

    // A listing while the copy still fails keeps the scan.
    val failing: (File) -> Unit = { keepPages(it, readSources(it), 600, broken) }
    assertEquals(emptyList<SavedScanMeta>(), listScans(dir, null, ::meta, failing))
    assertTrue(folder.isDirectory)

    // The next listing copies the pages again and lists the scan.
    val retry: (File) -> Unit = { keepPages(it, readSources(it), 600, ::openFile) }
    val json: (String) -> SavedScanMeta = {
      val m = Regex("\\d+").findAll(it).map { d -> d.value.toLong() }.toList()
      SavedScanMeta("", m[0], m[1].toInt())
    }
    assertEquals(listOf(SavedScanMeta(a, 600, 2)), listScans(dir, null, json, retry))
    assertFalse(File(folder, "sources").exists())
  }

  @Test
  fun writeAtomicallyLeavesNoTempFile() {
    val dir = tmp()
    val f = File(dir, "scan.json")
    f.writeText("old")
    writeAtomically(f, "new")
    assertEquals("new", f.readText())
    assertEquals(listOf("scan.json"), dir.list()!!.toList())
  }

  @Test
  fun onlyAFileInTheAppsOwnCacheIsDeleted() {
    val cache = tmp()
    val page = File(cache, "mlkit_docscan_ui_client/page.jpg")
    page.parentFile!!.mkdirs()
    page.writeText("x")
    assertEquals(page.canonicalFile, ownCacheFile("file", page.path, cache))
    assertNull(ownCacheFile("content", page.path, cache))
    assertNull(ownCacheFile("file", File(cache, "../elsewhere.jpg").path, cache))
    assertNull(ownCacheFile("file", "/sdcard/DCIM/page.jpg", cache))
    assertNull(ownCacheFile("file", cache.path, cache))
    assertNull(ownCacheFile("file", null, cache))
  }
}
