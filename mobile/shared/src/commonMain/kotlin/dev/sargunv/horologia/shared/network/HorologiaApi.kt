@file:OptIn(ExperimentalSerializationApi::class)

package dev.sargunv.horologia.shared.network

import dev.sargunv.horologia.shared.model.*
import dev.sargunv.horologia.shared.storage.PlatformInfo
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.call.body
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json

val HorologiaJson: Json = Json {
  ignoreUnknownKeys = true
  isLenient = true
  encodeDefaults = true
  explicitNulls = false
}

fun normalizeServerUrl(raw: String): String {
  val trimmed = raw.trim().trimEnd('/')
  if (trimmed.isEmpty()) return ""
  return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    trimmed
  } else {
    "https://$trimmed"
  }
}

class HorologiaApiException(
  override val message: String,
  val code: String = "request_failed",
  val status: Int = 0,
) : Exception(message)

fun Throwable.userMessage(): String =
  message?.takeIf { it.isNotBlank() } ?: "Something went wrong. Please try again."

/**
 * Typed client for `/api/v1`.
 *
 * NOTE (v0 epoch): Breaking API changes are fine during v0 to keep things clean — do not add
 * backwards-compatibility fallbacks or legacy field shims yet. `X-Horologia-Client` and
 * `HealthResponse` (`apiVersion`, `minClientVersion`, `capabilities`) are scaffolding for a future
 * v1.0 store release.
 */
class HorologiaApi(
  private val serverUrl: String,
  private val token: String?,
  private val platformInfo: PlatformInfo,
  engine: HttpClientEngine? = null,
) {
  private val baseUrl: String = "${normalizeServerUrl(serverUrl)}/api/v1"

  private val client: HttpClient =
    HttpClient(engine ?: createDefaultHttpEngine()) { configureClient() }

  private fun HttpClientConfig<*>.configureClient() {
    install(ContentNegotiation) { json(HorologiaJson) }
    install(HttpTimeout) {
      requestTimeoutMillis = 20_000
      connectTimeoutMillis = 10_000
    }
    defaultRequest {
      header(
        "X-Horologia-Client",
        "horologia-mobile/${platformInfo.appVersion} (${platformInfo.osName})",
      )
      if (!token.isNullOrBlank()) {
        header(HttpHeaders.Authorization, "Bearer $token")
      }
    }
  }

  fun close() = client.close()

  suspend fun getHealth(): HealthResponse = request { client.get("$baseUrl/health") }

  suspend fun getAuthStatus(): AuthStatus = request { client.get("$baseUrl/auth/status") }

  suspend fun exchangeMobileOidc(body: MobileOidcExchangeRequest): MobileOidcExchangeResponse =
    request {
      client.post("$baseUrl/auth/oidc/mobile/exchange") {
        contentType(ContentType.Application.Json)
        setBody(body)
      }
    }

  suspend fun logout() {
    requestUnit { client.post("$baseUrl/auth/logout") }
  }

  suspend fun getHousehold(): HouseholdSettings = request { client.get("$baseUrl/household") }

  suspend fun listUsers(): List<User> = request { client.get("$baseUrl/users") }

  suspend fun listAreas(): List<AreaSummary> = request { client.get("$baseUrl/areas") }

  suspend fun createArea(body: AreaCreate): Area = request {
    client.post("$baseUrl/areas") {
      contentType(ContentType.Application.Json)
      setBody(body)
    }
  }

  /** [includeArchived] also brings back completed one-offs, which the server otherwise omits. */
  suspend fun listTasks(
    includePaused: Boolean = true,
    includeArchived: Boolean = false,
  ): List<TaskWithProjection> = request {
    client.get("$baseUrl/tasks") {
      parameter("includePaused", includePaused)
      parameter("includeArchived", includeArchived)
    }
  }

  suspend fun createTask(body: TaskCreate): TaskWithProjection = request {
    client.post("$baseUrl/tasks") {
      contentType(ContentType.Application.Json)
      setBody(body)
    }
  }

  suspend fun updateTask(taskId: String, body: TaskUpdate): TaskWithProjection = request {
    client.patch("$baseUrl/tasks/$taskId") {
      contentType(ContentType.Application.Json)
      setBody(body)
    }
  }

  suspend fun deleteTask(taskId: String) {
    requestUnit { client.delete("$baseUrl/tasks/$taskId") }
  }

  /** [completedAt] (RFC 3339) backdates the completion; null means now. */
  suspend fun completeTask(taskId: String, completedAt: String? = null): TaskActionResponse =
    request {
      client.post("$baseUrl/tasks/$taskId/complete") {
        contentType(ContentType.Application.Json)
        setBody(CompleteTaskRequest(completedAt = completedAt))
      }
    }

  suspend fun skipTask(taskId: String, note: String? = null): TaskActionResponse = request {
    client.post("$baseUrl/tasks/$taskId/skip") {
      contentType(ContentType.Application.Json)
      setBody(SkipTaskRequest(note = note))
    }
  }

  suspend fun snoozeTask(taskId: String, until: String, note: String? = null): TaskActionResponse =
    request {
      client.post("$baseUrl/tasks/$taskId/snooze") {
        contentType(ContentType.Application.Json)
        setBody(SnoozeTaskRequest(until = until, note = note))
      }
    }

  suspend fun unsnoozeTask(taskId: String): TaskActionResponse = request {
    client.post("$baseUrl/tasks/$taskId/unsnooze")
  }

  suspend fun undoTaskEvent(taskId: String, eventId: String): TaskWithProjection = request {
    client.post("$baseUrl/tasks/$taskId/undo") {
      contentType(ContentType.Application.Json)
      setBody(UndoTaskEventRequest(eventId = eventId))
    }
  }

  suspend fun previewSchedule(body: SchedulePreviewRequest): SchedulePreviewResponse = request {
    client.post("$baseUrl/schedules/preview") {
      contentType(ContentType.Application.Json)
      setBody(body)
    }
  }

  suspend fun listTaskEvents(taskId: String, limit: Int = 30): List<TaskEvent> = request {
    client.get("$baseUrl/events") {
      parameter("taskId", taskId)
      parameter("limit", limit)
    }
  }

  suspend fun listAwayPeriods(): List<AwayPeriod> = request { client.get("$baseUrl/away-periods") }

  suspend fun createAwayPeriod(body: AwayPeriodCreate): AwayPeriod = request {
    client.post("$baseUrl/away-periods") {
      contentType(ContentType.Application.Json)
      setBody(body)
    }
  }

  suspend fun deleteAwayPeriod(id: String) {
    requestUnit { client.delete("$baseUrl/away-periods/$id") }
  }

  suspend fun getWidgetSummary(
    scope: WidgetScope,
    view: WidgetView,
    areaId: String? = null,
    limit: Int? = null,
  ): WidgetSummary = request {
    client.get("$baseUrl/widget") {
      parameter("scope", scope.name.lowercase())
      parameter("view", view.name.lowercase())
      areaId?.let { parameter("areaId", it) }
      limit?.let { parameter("limit", it) }
    }
  }

  // Steward
  suspend fun getAgentStatus(): AgentStatus = request { client.get("$baseUrl/agent/status") }

  suspend fun listAgentSessions(): List<AgentSessionSummary> = request {
    client.get("$baseUrl/agent/sessions")
  }

  suspend fun createAgentSession(title: String? = null): AgentSessionDetail = request {
    client.post("$baseUrl/agent/sessions") {
      contentType(ContentType.Application.Json)
      setBody(AgentSessionCreate(title = title))
    }
  }

  suspend fun getAgentSession(id: String): AgentSessionDetail = request {
    client.get("$baseUrl/agent/sessions/$id")
  }

  suspend fun sendAgentMessage(sessionId: String, content: String): AgentSendMessageResponse =
    request {
      client.post("$baseUrl/agent/sessions/$sessionId/messages") {
        contentType(ContentType.Application.Json)
        setBody(AgentSendMessageRequest(content = content))
      }
    }

  suspend fun cancelAgentRun(sessionId: String): AgentCancelResponse = request {
    client.post("$baseUrl/agent/sessions/$sessionId/cancel")
  }

  suspend fun approveProposal(id: String): AgentProposal = request {
    client.post("$baseUrl/agent/proposals/$id/approve")
  }

  suspend fun dismissProposal(id: String): AgentProposal = request {
    client.post("$baseUrl/agent/proposals/$id/dismiss")
  }

  private suspend inline fun <reified T> request(block: () -> HttpResponse): T {
    val response = block()
    if (!response.status.isSuccess()) {
      throw parseApiError(response)
    }
    return response.body()
  }

  private suspend fun requestUnit(block: suspend () -> HttpResponse) {
    val response = block()
    if (!response.status.isSuccess()) {
      throw parseApiError(response)
    }
  }

  private suspend fun parseApiError(response: HttpResponse): HorologiaApiException {
    val text = runCatching { response.bodyAsText() }.getOrDefault("")
    val parsed = runCatching { HorologiaJson.decodeFromString<ApiError>(text) }.getOrNull()
    return if (parsed != null) {
      HorologiaApiException(
        message = parsed.error,
        code = parsed.code,
        status = response.status.value,
      )
    } else {
      HorologiaApiException(
        message = "Request failed (${response.status.value})",
        code = "request_failed",
        status = response.status.value,
      )
    }
  }
}
