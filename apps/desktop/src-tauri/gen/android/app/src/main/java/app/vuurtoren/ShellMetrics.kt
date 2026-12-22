package app.vuurtoren

/** The numbers MainActivity sets from the phone's font size, bars and keyboard. */
object ShellMetrics {
  /** The WebView's text zoom in percent for the phone's font size. */
  fun textZoom(fontScale: Float): Int = Math.round(fontScale * 100)

  /** The system bars and cutout, in device pixels. */
  data class Bars(val top: Int, val right: Int, val bottom: Int, val left: Int)

  /** The bottom bar the page still has to keep clear of: none while the keyboard covers it. */
  fun bottomBar(bottom: Int, imeBottom: Int): Int = if (imeBottom > 0) 0 else bottom

  /** The insets for the page, in CSS pixels, as JSON (apps/web/src/platform/insets.ts). */
  fun pageInsets(bars: Bars, imeBottom: Int, density: Float): String {
    fun css(px: Int) = Math.round(px / density)
    return "{\"top\":${css(bars.top)},\"right\":${css(bars.right)}," +
      "\"bottom\":${css(bottomBar(bars.bottom, imeBottom))},\"left\":${css(bars.left)}}"
  }

  // The reader's own limits (reader.css): from 700 dp wide it has the wide layout, and under
  // 560 dp high (`max-height: 559px`) that of a phone on its side.
  private const val WIDE_DP = 700
  private const val TALL_DP = 560

  /**
   * The WebView's bottom margin, in device pixels: the page ends where the keyboard starts. A
   * window that is wide and tall keeps its size when the keyboard would leave it less than tall
   * (a tablet on its side): the reader would switch to its phone layout and close an open note.
   */
  fun keyboardMargin(imeBottom: Int, width: Int, height: Int, density: Float): Int {
    val tall = TALL_DP * density
    val keeps = width >= WIDE_DP * density && height >= tall && height - imeBottom < tall
    return if (keeps) 0 else maxOf(0, imeBottom)
  }
}
