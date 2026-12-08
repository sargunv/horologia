package dev.sargunv.horologia.shared.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.sargunv.horologia.shared.auth.Pkce
import dev.sargunv.horologia.shared.model.AuthStatus
import dev.sargunv.horologia.shared.model.MobileOidcExchangeRequest
import dev.sargunv.horologia.shared.model.User
import dev.sargunv.horologia.shared.network.HorologiaApi
import dev.sargunv.horologia.shared.network.normalizeServerUrl
import dev.sargunv.horologia.shared.network.userMessage
import dev.sargunv.horologia.shared.repository.HorologiaRepository
import dev.sargunv.horologia.shared.repository.ToastMessage
import dev.sargunv.horologia.shared.repository.ToastTone
import dev.sargunv.horologia.shared.storage.AppPreferences
import dev.sargunv.horologia.shared.storage.CredentialStore
import dev.sargunv.horologia.shared.storage.InMemoryAppPreferences
import dev.sargunv.horologia.shared.storage.MOBILE_REDIRECT_URI
import dev.sargunv.horologia.shared.storage.NoOpWidgetBridge
import dev.sargunv.horologia.shared.storage.PlatformInfo
import dev.sargunv.horologia.shared.storage.WidgetBridge
import io.ktor.client.engine.HttpClientEngine
import io.ktor.http.encodeURLParameter
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AuthUiState(
  val hydrating: Boolean = true,
  val serverUrl: String = "",
  val token: String? = null,
  val user: User? = null,
  val probing: Boolean = false,
  val probedStatus: AuthStatus? = null,
  val signingIn: Boolean = false,
  val errorMessage: String? = null,
) {
  val isAuthenticated: Boolean
    get() = !token.isNullOrBlank()
}

data class PendingOidcAuth(val serverUrl: String, val codeVerifier: String, val loginUrl: String)

class AppViewModel(
  private val credentialStore: CredentialStore,
  private val platformInfo: PlatformInfo,
  private val preferences: AppPreferences = InMemoryAppPreferences(),
  widgetBridge: WidgetBridge = NoOpWidgetBridge,
  private val httpEngineFactory: (() -> HttpClientEngine)? = null,
) : ViewModel() {

  private var currentApi: HorologiaApi? = null
  private var pendingOidc: PendingOidcAuth? = null

  val repository: HorologiaRepository =
    HorologiaRepository(apiProvider = { currentApi }, widgetBridge = widgetBridge)

  private val _auth = MutableStateFlow(AuthUiState(serverUrl = credentialStore.getServerUrl()))
  val auth: StateFlow<AuthUiState> = _auth.asStateFlow()

  val toast: StateFlow<ToastMessage?> = repository.toast

  private val _stewardEnabled = MutableStateFlow(preferences.isStewardEnabled())

  /** Whether the Steward tab is shown. A device-local preference toggled from Settings. */
  val stewardEnabled: StateFlow<Boolean> = _stewardEnabled.asStateFlow()

  fun setStewardEnabled(enabled: Boolean) {
    preferences.setStewardEnabled(enabled)
    _stewardEnabled.value = enabled
  }

  private val _pendingDeepLinkTaskId = MutableStateFlow<String?>(null)
  val pendingDeepLinkTaskId: StateFlow<String?> = _pendingDeepLinkTaskId.asStateFlow()

  init {
    hydrate()
  }

  private fun buildApi(serverUrl: String, token: String?): HorologiaApi =
    HorologiaApi(
      serverUrl = serverUrl,
      token = token,
      platformInfo = platformInfo,
      engine = httpEngineFactory?.invoke(),
    )

  private fun setActiveApi(serverUrl: String, token: String?) {
    currentApi?.close()
    currentApi = if (!token.isNullOrBlank()) buildApi(serverUrl, token) else null
  }

  private fun hydrate() {
    viewModelScope.launch {
      val storedUrl = credentialStore.getServerUrl()
      val storedToken = credentialStore.getToken()
      _auth.update { it.copy(serverUrl = storedUrl) }
      if (!storedToken.isNullOrBlank()) {
        val probeApi = buildApi(storedUrl, storedToken)
        try {
          val status = probeApi.getAuthStatus()
          if (status.authenticated && status.user != null) {
            setActiveApi(storedUrl, storedToken)
            _auth.update {
              it.copy(
                hydrating = false,
                serverUrl = storedUrl,
                token = storedToken,
                user = status.user,
              )
            }
            repository.refreshAll(showSpinner = true)
          } else {
            credentialStore.clearToken()
            _auth.update { it.copy(hydrating = false, token = null, user = null) }
          }
        } catch (_: Throwable) {
          // Offline or temporary network failure: keep token so the user can retry.
          setActiveApi(storedUrl, storedToken)
          _auth.update { it.copy(hydrating = false, serverUrl = storedUrl, token = storedToken) }
          repository.refreshAll(showSpinner = true)
        } finally {
          probeApi.close()
        }
      } else {
        _auth.update { it.copy(hydrating = false) }
      }
    }
  }

  fun onAppForegrounded() {
    if (_auth.value.isAuthenticated) {
      viewModelScope.launch { repository.refreshAll(showSpinner = false) }
    }
  }

  fun onDeepLinkTask(taskId: String) {
    _pendingDeepLinkTaskId.value = taskId
  }

  fun consumeDeepLinkTask() {
    _pendingDeepLinkTaskId.value = null
  }

  fun updateServerUrlInput(raw: String) {
    _auth.update { it.copy(serverUrl = raw, errorMessage = null, probedStatus = null) }
  }

  fun probeServer(rawUrl: String = _auth.value.serverUrl) {
    val normalized = normalizeServerUrl(rawUrl)
    if (normalized.isEmpty()) {
      _auth.update { it.copy(errorMessage = "Enter your Horologia server URL.") }
      return
    }
    viewModelScope.launch {
      _auth.update { it.copy(probing = true, errorMessage = null) }
      val api = buildApi(normalized, null)
      try {
        val status = api.getHealth().let { api.getAuthStatus() }
        _auth.update {
          it.copy(
            probing = false,
            serverUrl = normalized,
            probedStatus = status,
            errorMessage =
              if (!status.oidcEnabled) {
                "This server does not have OIDC sign-in enabled."
              } else {
                null
              },
          )
        }
      } catch (err: Throwable) {
        _auth.update { it.copy(probing = false, errorMessage = err.userMessage()) }
      } finally {
        api.close()
      }
    }
  }

  /**
   * Prepares an OIDC PKCE authorization URL for the platform browser (Chrome Custom Tabs on
   * Android, ASWebAuthenticationSession on iOS).
   */
  fun beginOidcSignIn(rawUrl: String = _auth.value.serverUrl): PendingOidcAuth? {
    val normalized = normalizeServerUrl(rawUrl)
    if (normalized.isEmpty()) {
      _auth.update { it.copy(errorMessage = "Enter your Horologia server URL.") }
      return null
    }
    val pkce = Pkce.generate()
    val loginUrl =
      "$normalized/api/v1/auth/oidc/login" +
        "?redirect_uri=${MOBILE_REDIRECT_URI.encodeURLParameter()}" +
        "&code_challenge=${pkce.challenge.encodeURLParameter()}"
    val pending = PendingOidcAuth(normalized, pkce.verifier, loginUrl)
    pendingOidc = pending
    _auth.update { it.copy(signingIn = true, serverUrl = normalized, errorMessage = null) }
    return pending
  }

  fun cancelOidcSignIn(reason: String? = null) {
    pendingOidc = null
    _auth.update { it.copy(signingIn = false, errorMessage = reason) }
  }

  fun handleOidcCallback(callbackUrl: String) {
    val pending = pendingOidc
    if (pending == null) {
      _auth.update { it.copy(signingIn = false, errorMessage = "No active sign-in session.") }
      return
    }
    val errorParam = Pkce.extractQueryParam(callbackUrl, "error")
    if (!errorParam.isNullOrBlank()) {
      pendingOidc = null
      _auth.update { it.copy(signingIn = false, errorMessage = "Sign-in failed: $errorParam") }
      return
    }
    val code = Pkce.extractQueryParam(callbackUrl, "code")
    if (code.isNullOrBlank()) {
      pendingOidc = null
      _auth.update {
        it.copy(signingIn = false, errorMessage = "Server did not return an authorization code.")
      }
      return
    }
    pendingOidc = null
    viewModelScope.launch {
      val exchangeApi = buildApi(pending.serverUrl, null)
      try {
        val exchanged =
          exchangeApi.exchangeMobileOidc(
            MobileOidcExchangeRequest(
              code = code,
              codeVerifier = pending.codeVerifier,
              deviceName = platformInfo.deviceLabel,
            ),
          )
        credentialStore.save(pending.serverUrl, exchanged.token)
        setActiveApi(pending.serverUrl, exchanged.token)
        _auth.update {
          it.copy(
            hydrating = false,
            signingIn = false,
            serverUrl = pending.serverUrl,
            token = exchanged.token,
            user = exchanged.user,
            errorMessage = null,
          )
        }
        repository.refreshAll(showSpinner = true)
      } catch (err: Throwable) {
        _auth.update { it.copy(signingIn = false, errorMessage = err.userMessage()) }
      } finally {
        exchangeApi.close()
      }
    }
  }

  fun signOut() {
    viewModelScope.launch {
      try {
        currentApi?.logout()
      } catch (_: Throwable) {
        // Clear local credentials even if server is unreachable.
      } finally {
        credentialStore.clearToken()
        setActiveApi(_auth.value.serverUrl, null)
        repository.clear()
        _auth.update { it.copy(token = null, user = null, errorMessage = null, signingIn = false) }
      }
    }
  }

  fun dismissToast(id: Long) = repository.dismissToast(id)

  fun showErrorToast(message: String) = repository.showToast(message, tone = ToastTone.ERROR)

  override fun onCleared() {
    currentApi?.close()
    super.onCleared()
  }
}
