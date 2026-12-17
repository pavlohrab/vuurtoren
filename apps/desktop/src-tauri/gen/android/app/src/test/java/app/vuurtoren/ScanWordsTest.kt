package app.vuurtoren

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScanWordsTest {
  private fun raw(
    text: String,
    conf: Float? = 0.9f,
    box: IntBox? = IntBox(0, 0, 10, 10),
    lineBox: IntBox? = null,
  ) = RawWord(text, conf, box, lineBox, 0, 0)

  @Test
  fun boxesBecomeFractionsOfThePage() {
    val out = toPageWords(listOf(RawWord("huis", 0.9f, IntBox(100, 200, 300, 240), null, 0, 0)), 1000, 2000)
    assertEquals(listOf(PageWord("huis", 0.9, 0.1, 0.1, 0.2, 0.02, 0, 0)), out)
  }

  @Test
  fun missingWordBoxUsesLineBox() {
    val w = toPageWords(listOf(raw("huis", box = null, lineBox = IntBox(0, 0, 500, 100))), 1000, 1000)[0]
    assertEquals(listOf(0.0, 0.0, 0.5, 0.1), listOf(w.x, w.y, w.w, w.h))
  }

  @Test
  fun noBoxAtAllIsAnEmptyBox() {
    val w = toPageWords(listOf(raw("huis", box = null, lineBox = null)), 1000, 1000)[0]
    assertEquals(listOf(0.0, 0.0, 0.0, 0.0), listOf(w.x, w.y, w.w, w.h))
  }

  @Test
  fun nanConfidenceBecomesNull() {
    val out = toPageWords(listOf(raw("a", Float.NaN), raw("b", 1.5f), raw("c", null)), 1000, 1000)
    out.forEach { assertNull(it.conf) }
    assertEquals(3, out.size)
  }

  @Test
  fun blankTextIsDropped() {
    val out = toPageWords(listOf(raw("Het"), raw("  "), raw("huis")), 1000, 1000)
    assertEquals(listOf("Het", "huis"), out.map { it.text })
  }

  @Test
  fun longTextIsCutTo100() {
    assertEquals(100, toPageWords(listOf(raw("a".repeat(250))), 1000, 1000)[0].text.length)
  }

  @Test
  fun boxesOutsideThePageAreClamped() {
    val w = toPageWords(listOf(raw("huis", box = IntBox(-10, -10, 1100, 50))), 1000, 1000)[0]
    assertEquals(0.0, w.x, 0.0)
    assertEquals(1.0, w.w, 0.0)
  }

  @Test
  fun scanIdsAreChecked() {
    assertTrue(scanIdOk("01JF-abc"))
    assertFalse(scanIdOk("../x"))
    assertFalse(scanIdOk(""))
    assertFalse(scanIdOk("a/b"))
  }

  @Test
  fun photoSideIsClamped() {
    assertEquals(1400, photoSide(null))
    assertEquals(2000, photoSide(2000))
    assertEquals(2000, photoSide(5000))
    assertEquals(200, photoSide(10))
  }

  @Test
  fun readingPhotosKeepMoreDetail() {
    assertEquals(90, photoQuality(2000))
    assertEquals(80, photoQuality(1400))
  }
}
