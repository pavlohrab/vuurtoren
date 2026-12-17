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
  private fun meta(f: File): SavedScanMeta {
    val (created, pages) = f.readText().split(",")
    return SavedScanMeta("", created.toLong(), pages.toInt())
  }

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
    val scans = listScans(dir, null, ::meta)
    assertEquals(listOf(c, a), scans.map { it.id })
    assertEquals(listOf(1, 2), scans.map { it.pages })
    assertFalse(File(dir, b).exists())
  }

  @Test
  fun aScanTheScannerNeverAnsweredIsRemoved() {
    val dir = tmp()
    File(dir, a).mkdirs()
    File(File(dir, a), "pending").writeText("")
    assertEquals(emptyList<SavedScanMeta>(), listScans(dir, null, ::meta))
    assertFalse(File(dir, a).exists())
  }

  @Test
  fun theScanTheScannerIsOpenForStays() {
    val dir = tmp()
    prepareScan(dir, a)
    assertEquals(emptyList<SavedScanMeta>(), listScans(dir, readPendingId(dir), ::meta))
    assertTrue(File(dir, a).isDirectory)
    assertEquals(a, readPendingId(dir))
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
