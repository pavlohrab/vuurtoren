package app.vuurtoren

import kotlin.math.roundToLong

/**
 * ML Kit's words as the page sends them to `POST /ocr/text` (`OcrTextWord` in
 * packages/nlp-client). Pure Kotlin with no Android classes, so it is tested on the JVM
 * (ScanWordsTest).
 */

/** A pixel box: ML Kit's `Rect`, without Android. */
data class IntBox(val left: Int, val top: Int, val right: Int, val bottom: Int)

/** One ML Kit element: its text, confidence, its own box and its line's box. */
data class RawWord(
  val text: String,
  val conf: Float?,
  val box: IntBox?,
  val lineBox: IntBox?,
  val block: Int,
  val line: Int,
)

/** One word as the server takes it: box in fractions of the page, confidence 0..1 or null. */
data class PageWord(
  val text: String,
  val conf: Double?,
  val x: Double,
  val y: Double,
  val w: Double,
  val h: Double,
  val block: Int,
  val line: Int,
)

/** The server's limit for one word (`ScanWord.text`): a URL or a run of noise is cut to it. */
const val MAX_WORD = 100

private fun round(v: Double, places: Int): Double {
  val f = Math.pow(10.0, places.toDouble())
  return (v * f).roundToLong() / f
}

private fun fraction(v: Int, of: Int): Double = round((v.toDouble() / of).coerceIn(0.0, 1.0), 4)

/**
 * The words of a page of `width` x `height` pixels, in the order given. Text is trimmed, blank
 * words are dropped, long ones cut to [MAX_WORD]. A word with no box takes its line's box (none
 * at all: an empty box). A confidence that is missing, NaN or outside 0..1 becomes null, which
 * the server never flags as unsure.
 */
fun toPageWords(raw: List<RawWord>, width: Int, height: Int): List<PageWord> =
  raw.mapNotNull { r ->
    val text = r.text.trim().take(MAX_WORD)
    if (text.isEmpty()) return@mapNotNull null
    val b = r.box ?: r.lineBox ?: IntBox(0, 0, 0, 0)
    val left = fraction(b.left, width)
    val top = fraction(b.top, height)
    val right = fraction(b.right, width)
    val bottom = fraction(b.bottom, height)
    val c = r.conf
    val conf = if (c == null || c.isNaN() || c < 0f || c > 1f) null else round(c.toDouble(), 3)
    PageWord(
      text,
      conf,
      left,
      top,
      round(maxOf(0.0, right - left), 4),
      round(maxOf(0.0, bottom - top), 4),
      r.block,
      r.line,
    )
  }

private val SCAN_ID = Regex("^[A-Za-z0-9-]{1,64}$")

/** A scan id names a folder under `files/scans/`: letters, digits and dashes only. */
fun scanIdOk(id: String): Boolean = SCAN_ID.matches(id)

/** The long side of a page photo on the check screen (the server's `PREVIEW_LONG_SIDE`). */
const val SHOW_SIDE = 1400

/** The long side of a page photo the server reads (its `rapid.MAX_SIDE`: more pixels are not read). */
const val READ_SIDE = 2000

/** The long side of a page photo: [SHOW_SIDE] unless asked, never below 200 or above [READ_SIDE]. */
fun photoSide(asked: Int?): Int = (asked ?: SHOW_SIDE).coerceIn(200, READ_SIDE)

/** JPEG quality of a page photo: a photo for reading keeps more detail than one for showing. */
fun photoQuality(side: Int): Int = if (side > SHOW_SIDE) 90 else 80
