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
    assertEquals(800, ShellMetrics.keyboardMargin(800))
    assertEquals(0, ShellMetrics.keyboardMargin(0))
  }
}
