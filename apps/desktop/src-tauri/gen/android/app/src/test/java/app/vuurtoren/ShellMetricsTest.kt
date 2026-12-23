package app.vuurtoren

import org.junit.Assert.assertEquals
import org.junit.Test

class ShellMetricsTest {
  @Test
  fun textZoomFollowsTheFontScale() {
    assertEquals(listOf(85, 100, 130, 200), listOf(0.85f, 1f, 1.3f, 2f).map(ShellMetrics::textZoom))
  }

  @Test
  fun theKeyboardCoversTheBottomBar() {
    assertEquals(48, ShellMetrics.bottomBar(48, 0))
    assertEquals(0, ShellMetrics.bottomBar(48, 800))
  }

  @Test
  fun theBottomInsetIsZeroWhileTheKeyboardShows() {
    val bars = ShellMetrics.Bars(63, 0, 48, 0)
    assertEquals("{\"top\":24,\"right\":0,\"bottom\":18,\"left\":0}", ShellMetrics.pageInsets(bars, 0, 2.625f))
    assertEquals("{\"top\":24,\"right\":0,\"bottom\":0,\"left\":0}", ShellMetrics.pageInsets(bars, 800, 2.625f))
    assertEquals(800, ShellMetrics.keyboardMargin(800, 1080, 2340, 2.625f))
    assertEquals(0, ShellMetrics.keyboardMargin(0, 1080, 2340, 2.625f))
  }

  /** The margin in dp for a window and a keyboard in dp, at the densities 1.5 and 3. */
  private fun assertMargin(expected: Int, width: Int, height: Int, keyboard: Int) {
    for (density in listOf(1.5f, 3f)) {
      fun px(dp: Int) = Math.round(dp * density)
      assertEquals(
        "${width}x$height, keyboard $keyboard, density $density",
        px(expected),
        ShellMetrics.keyboardMargin(px(keyboard), px(width), px(height), density),
      )
    }
  }

  @Test
  fun aPhoneEndsAboveTheKeyboardUprightAndOnItsSide() {
    assertMargin(300, 390, 844, 300)
    assertMargin(200, 844, 390, 200)
  }

  @Test
  fun aTabletOnItsSideKeepsItsSize() {
    assertMargin(0, 1280, 800, 360)
    assertMargin(0, 1180, 800, 380)
    assertMargin(0, 960, 600, 300)
  }

  @Test
  fun aWindowThatStaysTallEnoughEndsAboveTheKeyboard() {
    // A tablet upright, and a very large one on its side.
    assertMargin(360, 800, 1280, 360)
    assertMargin(400, 1366, 1024, 400)
    // Exactly 560 left is still the reader's tall layout.
    assertMargin(240, 1280, 800, 240)
    assertMargin(0, 1280, 800, 241)
  }

  @Test
  fun aWindowWithThePhoneLayoutAlreadyEndsAboveTheKeyboard() {
    // Split screen with a narrow window, and the two limits themselves.
    assertMargin(350, 600, 800, 350)
    assertMargin(100, 699, 600, 100)
    assertMargin(0, 700, 560, 100)
    assertMargin(100, 700, 559, 100)
  }

  @Test
  fun theKeyboardClosingGivesTheMarginBack() {
    assertMargin(0, 1280, 800, 0)
    assertMargin(0, 390, 844, 0)
  }
}
