@file:OptIn(ExperimentalMaterial3Api::class)

package dev.sargunv.horologia.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.FlightTakeoff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DateRangePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDateRangePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.sargunv.horologia.platform.CustomTabsHelper
import dev.sargunv.horologia.shared.date.DateFormatting
import dev.sargunv.horologia.shared.viewmodel.SettingsViewModel
import kotlin.time.Instant
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn
import kotlinx.datetime.toLocalDateTime

@Composable
fun SettingsScreen(
  settingsViewModel: SettingsViewModel,
  onBack: () -> Unit,
  onAddAway: () -> Unit,
  onSignOut: () -> Unit,
) {
  val state by settingsViewModel.uiState.collectAsState()
  val context = LocalContext.current
  var confirmSignOut by remember { mutableStateOf(false) }

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text("Settings") },
        navigationIcon = {
          IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
          }
        },
      )
    },
  ) { innerPadding ->
    Column(
      verticalArrangement = Arrangement.spacedBy(20.dp),
      modifier =
        Modifier.fillMaxSize()
          .padding(innerPadding)
          .verticalScroll(rememberScrollState())
          .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
      SectionBlock(title = "Account") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
          KeyValueRow("Signed in", state.userDisplayName)
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
          KeyValueRow("Household", state.householdName)
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
          KeyValueRow("Time zone", state.timeZoneDisplay)
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
          KeyValueRow("Server", state.serverHostDisplay)
          if (state.webSettingsUrl.isNotEmpty()) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            FilledTonalButton(
              onClick = { CustomTabsHelper.openUrl(context, state.webSettingsUrl) },
              modifier = Modifier.fillMaxWidth(),
            ) {
              Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null)
              Spacer(Modifier.size(8.dp))
              Text("Manage household & members on web")
            }
          }
        }
      }

      SectionBlock(title = "Away periods") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
          if (state.awayPeriods.isEmpty()) {
            Text(
              text = "No trips scheduled.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          } else {
            state.awayPeriods.forEachIndexed { idx, period ->
              if (idx > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
              ) {
                Column(modifier = Modifier.weight(1f)) {
                  Text(
                    text = period.label,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                  )
                  Text(
                    text =
                      "${DateFormatting.formatPlainDate(period.startDate)} – ${DateFormatting.formatPlainDate(period.endDate)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                  )
                }
                IconButton(onClick = { settingsViewModel.deleteAwayPeriod(period.id) }) {
                  Icon(
                    imageVector = Icons.Outlined.DeleteOutline,
                    contentDescription = "Delete ${period.label}",
                    tint = MaterialTheme.colorScheme.error,
                  )
                }
              }
            }
          }
          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
          FilledTonalButton(onClick = onAddAway, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.FlightTakeoff, contentDescription = null)
            Spacer(Modifier.size(8.dp))
            Text("Add away period")
          }
        }
      }

      FilledTonalButton(
        onClick = { confirmSignOut = true },
        colors =
          ButtonDefaults.filledTonalButtonColors(
            containerColor = MaterialTheme.colorScheme.errorContainer,
            contentColor = MaterialTheme.colorScheme.onErrorContainer,
          ),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Text("Sign out")
      }

      Spacer(Modifier.height(16.dp))
    }
  }

  if (confirmSignOut) {
    AlertDialog(
      onDismissRequest = { confirmSignOut = false },
      title = { Text("Sign out") },
      text = { Text("This revokes this device's access token on your Horologia server.") },
      confirmButton = {
        TextButton(
          onClick = {
            confirmSignOut = false
            onSignOut()
          },
        ) {
          Text("Sign out", color = MaterialTheme.colorScheme.error)
        }
      },
      dismissButton = {
        TextButton(onClick = { confirmSignOut = false }) { Text("Cancel") }
      },
    )
  }
}

@Composable
private fun KeyValueRow(label: String, value: String) {
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
    modifier = Modifier.fillMaxWidth(),
  ) {
    Text(text = label, style = MaterialTheme.typography.bodyMedium)
    Text(
      text = value,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}

@Composable
fun AddAwayScreen(settingsViewModel: SettingsViewModel, onBack: () -> Unit) {
  val form by settingsViewModel.addAway.collectAsState()
  var rangePickerOpen by remember { mutableStateOf(false) }

  Scaffold(
    topBar = {
      TopAppBar(
        title = { Text("Add away period") },
        navigationIcon = {
          IconButton(onClick = onBack) {
            Icon(Icons.Outlined.Close, contentDescription = "Cancel")
          }
        },
        actions = {
          TextButton(
            onClick = { settingsViewModel.saveAwayPeriod(onSuccess = onBack) },
            enabled = form.canSave,
          ) {
            Text(if (form.isSaving) "Saving…" else "Save")
          }
        },
      )
    },
  ) { innerPadding ->
    Column(
      verticalArrangement = Arrangement.spacedBy(16.dp),
      modifier =
        Modifier.fillMaxSize()
          .padding(innerPadding)
          .imePadding()
          .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
      SectionBlock(title = "Trip") {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
          OutlinedTextField(
            value = form.label,
            onValueChange = settingsViewModel::setAwayLabel,
            label = { Text("Label") },
            placeholder = { Text("e.g., Weekend in Bend") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
          )
          OutlinedButton(
            onClick = { rangePickerOpen = true },
            modifier = Modifier.fillMaxWidth(),
          ) {
            Icon(Icons.Outlined.DateRange, contentDescription = null)
            Spacer(Modifier.size(8.dp))
            Text(
              "${DateFormatting.formatPlainDate(form.startDate)} – ${DateFormatting.formatPlainDate(form.endDate)}",
            )
          }
        }
      }
    }
  }

  if (rangePickerOpen) {
    val initStart = runCatching {
      LocalDate.parse(form.startDate).atStartOfDayIn(TimeZone.UTC).toEpochMilliseconds()
    }
      .getOrNull()
    val initEnd = runCatching {
      LocalDate.parse(form.endDate).atStartOfDayIn(TimeZone.UTC).toEpochMilliseconds()
    }
      .getOrNull()
    val state =
      rememberDateRangePickerState(
        initialSelectedStartDateMillis = initStart,
        initialSelectedEndDateMillis = initEnd,
      )
    DatePickerDialog(
      onDismissRequest = { rangePickerOpen = false },
      confirmButton = {
        TextButton(
          onClick = {
            val s = state.selectedStartDateMillis
            val e = state.selectedEndDateMillis ?: s
            if (s != null && e != null) {
              val startDate = Instant.fromEpochMilliseconds(s).toLocalDateTime(TimeZone.UTC).date
              val endDate = Instant.fromEpochMilliseconds(e).toLocalDateTime(TimeZone.UTC).date
              settingsViewModel.setAwayRange(startDate.toString(), endDate.toString())
            }
            rangePickerOpen = false
          },
        ) {
          Text("Done")
        }
      },
      dismissButton = { TextButton(onClick = { rangePickerOpen = false }) { Text("Cancel") } },
    ) {
      DateRangePicker(state = state, modifier = Modifier.weight(1f))
    }
  }
}
