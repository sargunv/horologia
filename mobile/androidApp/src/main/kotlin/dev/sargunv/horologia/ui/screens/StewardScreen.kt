@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.ListItem
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.model.AgentMessage
import dev.sargunv.horologia.shared.model.AgentProposal
import dev.sargunv.horologia.shared.model.AgentProposalStatus
import dev.sargunv.horologia.shared.viewmodel.STEWARD_STARTERS
import dev.sargunv.horologia.shared.viewmodel.StewardUiState

@Composable
fun StewardTabContent(
  state: StewardUiState,
  historySheetOpen: Boolean,
  onDismissHistory: () -> Unit,
  onSelectSession: (String) -> Unit,
  onNewConversation: () -> Unit,
  onDraftChange: (String) -> Unit,
  onSend: (String?) -> Unit,
  onCancelRun: () -> Unit,
  onApproveProposal: (String) -> Unit,
  onDismissProposal: (String) -> Unit,
  onRefresh: () -> Unit,
) {
  val listState = rememberLazyListState()
  val session = state.session

  LaunchedEffect(session?.messages?.size, session?.activeRun?.text?.length) {
    val total = (session?.messages?.size ?: 0) + (session?.proposals?.size ?: 0)
    if (total > 0) {
      listState.animateScrollToItem(total)
    }
  }

  Column(modifier = Modifier.fillMaxSize().imePadding()) {
    when {
      state.isLoading -> {
        Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
          LoadingIndicator()
        }
      }
      state.errorMessage != null -> {
        val errMsg = state.errorMessage.orEmpty()
        Column(
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.Center,
          modifier = Modifier.weight(1f).fillMaxWidth().padding(24.dp),
        ) {
          Text(
            text = errMsg,
            color = MaterialTheme.colorScheme.error,
            textAlign = TextAlign.Center,
          )
          Spacer(Modifier.height(12.dp))
          FilledTonalButton(onClick = onRefresh) { Text("Try again") }
        }
      }
      state.status?.enabled == false -> {
        Column(
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.Center,
          modifier = Modifier.weight(1f).fillMaxWidth().padding(24.dp),
        ) {
          Icon(
            imageVector = Icons.Outlined.AutoAwesome,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(40.dp),
          )
          Spacer(Modifier.height(12.dp))
          Text("Steward is not enabled", style = MaterialTheme.typography.titleMedium)
          Spacer(Modifier.height(4.dp))
          Text(
            text = "Configure an AI model on your Horologia server to use Steward.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
          )
        }
      }
      else -> {
        if (!state.hasMessages) {
          Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier =
              Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp, vertical = 24.dp),
          ) {
            Icon(
              imageVector = Icons.Outlined.AutoAwesome,
              contentDescription = null,
              tint = MaterialTheme.colorScheme.primary,
              modifier = Modifier.size(32.dp),
            )
            Text("Ask Steward", style = MaterialTheme.typography.headlineSmall)
            Text(
              text = "Plan schedules, adjust tasks, or review what's due.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(8.dp))
            STEWARD_STARTERS.forEach { prompt ->
              AssistChip(
                onClick = { onSend(prompt) },
                label = { Text(prompt) },
              )
            }
          }
        } else if (session != null) {
          LazyColumn(
            state = listState,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.weight(1f).fillMaxWidth(),
          ) {
            items(session.messages, key = { it.id }) { msg ->
              StewardMessageCard(message = msg)
            }

            if (session.running) {
              item(key = "active-run") {
                val active = session.activeRun
                Card(
                  colors =
                    CardDefaults.cardColors(
                      containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
                    ),
                  modifier = Modifier.fillMaxWidth(),
                ) {
                  Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(14.dp),
                  ) {
                    Row(
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                      LoadingIndicator(modifier = Modifier.size(20.dp))
                      Text(
                        text =
                          active?.toolCalls?.lastOrNull()?.let { "Running ${it.tool}…" }
                            ?: "Thinking…",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                      )
                    }
                    if (!active?.text.isNullOrBlank()) {
                      Text(text = active.text, style = MaterialTheme.typography.bodyMedium)
                    }
                  }
                }
              }
            }

            items(session.proposals, key = { "proposal-${it.id}" }) { proposal ->
              ProposalCard(
                proposal = proposal,
                busy = state.actingProposalId == proposal.id,
                onApprove = { onApproveProposal(proposal.id) },
                onDismiss = { onDismissProposal(proposal.id) },
              )
            }

            session.lastError?.let { err ->
              item(key = "last-error") {
                Text(
                  text = err,
                  style = MaterialTheme.typography.bodySmall,
                  color = MaterialTheme.colorScheme.error,
                )
              }
            }
          }
        }

        // Composer
        Surface(tonalElevation = 2.dp, modifier = Modifier.fillMaxWidth()) {
          Row(
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
          ) {
            OutlinedTextField(
              value = state.draft,
              onValueChange = onDraftChange,
              placeholder = { Text("Message Steward…") },
              maxLines = 4,
              shape = RoundedCornerShape(24.dp),
              modifier = Modifier.weight(1f),
            )
            if (state.isRunning) {
              FilledIconButton(
                onClick = onCancelRun,
                colors =
                  IconButtonDefaults.filledIconButtonColors(
                    containerColor = MaterialTheme.colorScheme.errorContainer,
                    contentColor = MaterialTheme.colorScheme.onErrorContainer,
                  ),
              ) {
                Icon(Icons.Outlined.Stop, contentDescription = "Stop")
              }
            } else {
              FilledIconButton(
                onClick = { onSend(null) },
                enabled = state.draft.isNotBlank() && !state.isSending,
              ) {
                Icon(Icons.AutoMirrored.Outlined.Send, contentDescription = "Send")
              }
            }
          }
        }
      }
    }
  }

  if (historySheetOpen) {
    ModalBottomSheet(onDismissRequest = onDismissHistory) {
      Column(modifier = Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.SpaceBetween,
          modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
        ) {
          Text("Conversations", style = MaterialTheme.typography.titleMedium)
          FilledTonalButton(onClick = onNewConversation) { Text("New") }
        }
        HorizontalDivider()
        if (state.sessions.isEmpty()) {
          Text(
            text = "No conversations yet.",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(20.dp),
          )
        } else {
          state.sessions.forEach { s ->
            ListItem(
              headlineContent = {
                Text(
                  text = s.title.ifBlank { "Conversation" },
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  fontWeight =
                    if (s.id == state.selectedSessionId) FontWeight.SemiBold else FontWeight.Normal,
                )
              },
              supportingContent = {
                Text(
                  "${s.messageCount} messages · ${DateFormatting.formatRelativeTime(s.updatedAt)}",
                )
              },
              modifier = Modifier.fillMaxWidth().clickable { onSelectSession(s.id) },
            )
          }
        }
      }
    }
  }
}

@Composable
private fun StewardMessageCard(message: AgentMessage) {
  val isUser = message.role == "user"
  var toolsExpanded by remember(message.id) { mutableStateOf(false) }

  Row(
    horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
    modifier = Modifier.fillMaxWidth(),
  ) {
    Surface(
      color =
        if (isUser) MaterialTheme.colorScheme.primaryContainer
        else MaterialTheme.colorScheme.surfaceContainerLow,
      shape = RoundedCornerShape(18.dp),
      modifier = Modifier.fillMaxWidth(if (isUser) 0.84f else 1f),
    ) {
      Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
      ) {
        if (message.content.isNotBlank()) {
          Text(
            text = message.content,
            style = MaterialTheme.typography.bodyMedium,
            color =
              if (isUser) MaterialTheme.colorScheme.onPrimaryContainer
              else MaterialTheme.colorScheme.onSurface,
          )
        }
        if (message.toolCalls.isNotEmpty()) {
          AssistChip(
            onClick = { toolsExpanded = !toolsExpanded },
            leadingIcon = {
              Icon(Icons.Outlined.Build, contentDescription = null, modifier = Modifier.size(16.dp))
            },
            label = {
              Text(
                "${message.toolCalls.size} ${if (message.toolCalls.size == 1) "action" else "actions"}",
              )
            },
          )
          AnimatedVisibility(visible = toolsExpanded) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
              message.toolCalls.forEach { tc ->
                Text(
                  text = "• ${tc.tool}: ${tc.result.take(120)}",
                  style = MaterialTheme.typography.bodySmall,
                  color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun ProposalCard(
  proposal: AgentProposal,
  busy: Boolean,
  onApprove: () -> Unit,
  onDismiss: () -> Unit,
) {
  Card(
    colors =
      CardDefaults.cardColors(
        containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.6f),
      ),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(8.dp),
      modifier = Modifier.fillMaxWidth().padding(14.dp),
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth(),
      ) {
        Text(
          text = proposal.title,
          style = MaterialTheme.typography.titleSmall,
          modifier = Modifier.weight(1f),
        )
        Text(
          text = DateFormatting.humanizeProposalStatus(proposal.status),
          style = MaterialTheme.typography.labelMedium,
          color = MaterialTheme.colorScheme.onSecondaryContainer,
        )
      }
      if (proposal.summary.isNotBlank()) {
        Text(text = proposal.summary, style = MaterialTheme.typography.bodySmall)
      }
      if (proposal.status == AgentProposalStatus.PENDING) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          Button(onClick = onApprove, enabled = !busy) {
            Icon(Icons.Outlined.Check, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(6.dp))
            Text("Approve")
          }
          OutlinedButton(onClick = onDismiss, enabled = !busy) {
            Icon(Icons.Outlined.Close, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(6.dp))
            Text("Dismiss")
          }
        }
      }
    }
  }
}
