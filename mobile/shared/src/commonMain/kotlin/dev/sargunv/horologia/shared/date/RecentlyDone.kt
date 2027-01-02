package dev.sargunv.horologia.shared.date

import dev.sargunv.horologia.shared.model.TaskWithProjection
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.minus

/**
 * Whether the task was last done today or yesterday. Yesterday counts so that a mistaken tap late
 * at night, or one logged as "Done yesterday", can still be taken back the next day.
 */
fun TaskWithProjection.isRecentlyDone(): Boolean {
  val doneOn = DateFormatting.localDateOf(projection.lastCompletedAt) ?: return false
  return doneOn >= DateFormatting.todayLocalDate().minus(1, DateTimeUnit.DAY)
}
