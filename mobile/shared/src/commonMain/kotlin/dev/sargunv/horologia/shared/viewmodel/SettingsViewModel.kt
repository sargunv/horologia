package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AwayPeriod
import dev.sargunv.horologia.shared.model.AwayPeriodCreate
import dev.sargunv.horologia.shared.network.normalizeServerUrl
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastTone
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class SettingsUiState(
  val userDisplayName: String = "Member",
  val householdName: String = "—",
  val timeZoneDisplay: String = "—",
  val serverHostDisplay: String = "",
  val webSettingsUrl: String = "",
  val awayPeriods: List<AwayPeriod> = emptyList(),
  val stewardEnabled: Boolean = true,
)

data class AddAwayUiState(
  val label: String = "",
  val startDate: String = DateFormatting.todayLocalDateString(),
  val endDate: String = DateFormatting.addDaysPlainDate(5),
  val isSaving: Boolean = false,
) {
  val canSave: Boolean
    get() = label.trim().isNotEmpty() && startDate <= endDate && !isSaving
}

class SettingsViewModel(
  private val repository: HorologiaRepository,
  authState: StateFlow<AuthUiState>,
  stewardEnabled: StateFlow<Boolean>,
  private val onSetStewardEnabled: (Boolean) -> Unit,
) : ViewModel() {

  val uiState: StateFlow<SettingsUiState> =
    combine(repository.data, authState, stewardEnabled) { data, auth, steward ->
        val normalized = normalizeServerUrl(auth.serverUrl)
        SettingsUiState(
          userDisplayName = auth.user?.displayName ?: auth.user?.username ?: "Member",
          householdName = data.household?.name ?: "—",
          timeZoneDisplay = DateFormatting.formatTimeZoneDisplay(data.household?.timezone),
          serverHostDisplay =
            normalized.removePrefix("https://").removePrefix("http://").trimEnd('/'),
          webSettingsUrl = if (normalized.isNotEmpty()) "$normalized/settings" else "",
          awayPeriods = data.awayPeriods.sortedBy { it.startDate },
          stewardEnabled = steward,
        )
      }
      .stateIn(viewModelScope, SharingStarted.Eagerly, SettingsUiState())

  fun setStewardEnabled(enabled: Boolean) = onSetStewardEnabled(enabled)

  private val _addAway = MutableStateFlow(AddAwayUiState())
  val addAway: StateFlow<AddAwayUiState> = _addAway.asStateFlow()

  fun resetAddAwayForm() {
    _addAway.value = AddAwayUiState()
  }

  fun setAwayLabel(value: String) {
    _addAway.update { it.copy(label = value) }
  }

  fun setAwayStartDate(plainDate: String) {
    _addAway.update { cur ->
      val end = if (cur.endDate < plainDate) plainDate else cur.endDate
      cur.copy(startDate = plainDate, endDate = end)
    }
  }

  fun setAwayEndDate(plainDate: String) {
    _addAway.update { cur ->
      val start = if (plainDate < cur.startDate) plainDate else cur.startDate
      cur.copy(startDate = start, endDate = plainDate)
    }
  }

  fun setAwayRange(startDate: String, endDate: String) {
    _addAway.update { it.copy(startDate = startDate, endDate = endDate) }
  }

  fun saveAwayPeriod(onSuccess: () -> Unit) {
    val form = _addAway.value
    val cleanLabel = form.label.trim()
    if (cleanLabel.isEmpty()) return
    viewModelScope.launch {
      _addAway.update { it.copy(isSaving = true) }
      try {
        repository.createAwayPeriod(
          AwayPeriodCreate(
            label = cleanLabel,
            startDate = form.startDate,
            endDate = form.endDate,
          ),
        )
        repository.showToast("Scheduled away period \"$cleanLabel\"")
        _addAway.value = AddAwayUiState()
        onSuccess()
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
        _addAway.update { it.copy(isSaving = false) }
      }
    }
  }

  fun deleteAwayPeriod(id: String) {
    viewModelScope.launch {
      try {
        repository.deleteAwayPeriod(id)
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }
}
