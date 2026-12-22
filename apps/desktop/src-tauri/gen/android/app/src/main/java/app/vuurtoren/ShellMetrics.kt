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

  /** The WebView's bottom margin, in device pixels: the page ends where the keyboard starts. */
  fun keyboardMargin(imeBottom: Int): Int = maxOf(0, imeBottom)
}
