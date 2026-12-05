package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.model.AgentSessionDetail
import dev.sargunv.horologia.shared.model.AgentSessionSummary
import dev.sargunv.horologia.shared.model.AgentStatus
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastTone
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

val STEWARD_STARTERS =
  listOf(
    "What needs attention this week?",
    "Set up a biweekly Friday house reset",
    "Suggest a seasonal maintenance checklist",
  )

data class StewardUiState(
  val status: AgentStatus? = null,
  val sessions: List<AgentSessionSummary> = emptyList(),
  val selectedSessionId: String? = null,
  val session: AgentSessionDetail? = null,
  val draft: String = "",
  val isLoading: Boolean = true,
  val isSending: Boolean = false,
  val actingProposalId: String? = null,
  val errorMessage: String? = null,
) {
  val isRunning: Boolean
    get() = session?.running == true

  val hasMessages: Boolean
    get() = session != null && (session.messages.isNotEmpty() || session.running)
}

class StewardViewModel(private val repository: HorologiaRepository) : ViewModel() {

  private val _uiState = MutableStateFlow(StewardUiState())
  val uiState: StateFlow<StewardUiState> = _uiState.asStateFlow()

  private var pollJob: Job? = null
  private var autoSelected = false

  fun loadIfNeeded() {
    if (_uiState.value.status != null && !_uiState.value.isLoading) return
    refresh()
  }

  fun refresh() {
    viewModelScope.launch {
      _uiState.update { it.copy(isLoading = it.status == null, errorMessage = null) }
      try {
        val status = repository.getAgentStatus()
        val sessions = if (status.enabled) repository.listAgentSessions() else emptyList()
        var selectedId = _uiState.value.selectedSessionId
        if (!autoSelected && selectedId == null && sessions.isNotEmpty()) {
          autoSelected = true
          selectedId = sessions.first().id
        }
        val detail = selectedId?.let { runCatching { repository.getAgentSession(it) }.getOrNull() }
        _uiState.update {
          it.copy(
            status = status,
            sessions = sessions,
            selectedSessionId = selectedId,
            session = detail,
            isLoading = false,
            errorMessage = null,
          )
        }
        syncPolling(detail)
      } catch (err: Throwable) {
        _uiState.update { it.copy(isLoading = false, errorMessage = err.userMessage()) }
      }
    }
  }

  fun setDraft(value: String) {
    _uiState.update { it.copy(draft = value) }
  }

  fun startNewConversation() {
    pollJob?.cancel()
    autoSelected = true
    _uiState.update { it.copy(selectedSessionId = null, session = null) }
  }

  fun selectSession(sessionId: String) {
    pollJob?.cancel()
    autoSelected = true
    _uiState.update { it.copy(selectedSessionId = sessionId) }
    viewModelScope.launch {
      try {
        val detail = repository.getAgentSession(sessionId)
        _uiState.update { it.copy(session = detail) }
        syncPolling(detail)
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  fun sendMessage(rawText: String? = null) {
    val content = (rawText ?: _uiState.value.draft).trim()
    if (content.isEmpty() || _uiState.value.isSending || _uiState.value.isRunning) return
    _uiState.update { it.copy(draft = "", isSending = true) }

    viewModelScope.launch {
      try {
        var sessionId = _uiState.value.selectedSessionId
        if (sessionId == null) {
          val created = repository.createAgentSession()
          sessionId = created.id
          autoSelected = true
          _uiState.update { it.copy(selectedSessionId = sessionId, session = created) }
        }
        repository.sendAgentMessage(sessionId, content)
        val detail = repository.getAgentSession(sessionId)
        val sessions = runCatching { repository.listAgentSessions() }.getOrNull()
        _uiState.update {
          it.copy(
            session = detail,
            sessions = sessions ?: it.sessions,
            isSending = false,
          )
        }
        syncPolling(detail)
      } catch (err: Throwable) {
        _uiState.update { it.copy(isSending = false) }
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  fun cancelRun() {
    val sessionId = _uiState.value.selectedSessionId ?: return
    viewModelScope.launch {
      try {
        repository.cancelAgentRun(sessionId)
        val detail = repository.getAgentSession(sessionId)
        _uiState.update { it.copy(session = detail) }
        syncPolling(detail)
      } catch (err: Throwable) {
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  fun approveProposal(proposalId: String) {
    val sessionId = _uiState.value.selectedSessionId ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(actingProposalId = proposalId) }
      try {
        repository.approveProposal(proposalId)
        val detail = repository.getAgentSession(sessionId)
        _uiState.update { it.copy(session = detail, actingProposalId = null) }
        repository.showToast("Applied change")
      } catch (err: Throwable) {
        _uiState.update { it.copy(actingProposalId = null) }
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  fun dismissProposal(proposalId: String) {
    val sessionId = _uiState.value.selectedSessionId ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(actingProposalId = proposalId) }
      try {
        repository.dismissProposal(proposalId)
        val detail = repository.getAgentSession(sessionId)
        _uiState.update { it.copy(session = detail, actingProposalId = null) }
      } catch (err: Throwable) {
        _uiState.update { it.copy(actingProposalId = null) }
        repository.showToast(err.userMessage(), tone = ToastTone.ERROR)
      }
    }
  }

  private fun syncPolling(detail: AgentSessionDetail?) {
    pollJob?.cancel()
    if (detail == null || !detail.running) return
    val sessionId = detail.id
    pollJob = viewModelScope.launch {
      while (isActive) {
        delay(1_200L)
        val refreshed =
          runCatching { repository.getAgentSession(sessionId) }.getOrNull() ?: continue
        _uiState.update { cur ->
          if (cur.selectedSessionId == sessionId) cur.copy(session = refreshed) else cur
        }
        if (!refreshed.running) {
          val sessions = runCatching { repository.listAgentSessions() }.getOrNull()
          if (sessions != null) {
            _uiState.update { it.copy(sessions = sessions) }
          }
          break
        }
      }
    }
  }

  override fun onCleared() {
    pollJob?.cancel()
    super.onCleared()
  }
}
