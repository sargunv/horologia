use std::collections::HashMap;

use horologia_core::{Area, Task, User, describe_schedule};
use horologia_starlark::{RuleHook, validate_script};
use horologia_store::{Store, StoreResult};

use crate::lsp::catalog::{
    ACTION_ENTRIES, COMPLETION_KIND_VALUE, COMPLETION_KIND_VARIABLE, CTX_METHODS, EVENT_FIELDS,
    EVENT_LOCAL_FIELDS, EVENT_TASK_FIELDS, HOOK_ENTRIES, lookup_hover,
};
use crate::lsp::protocol::{
    CompletionItem, Diagnostic, Hover, MarkupContent, Position, Range, TextEdit,
};

/// Snapshot of live household entities from SQLite used by the Starlark LSP.
#[derive(Debug, Clone, Default)]
pub struct WorkspaceSnapshot {
    pub tasks: Vec<Task>,
    pub areas: Vec<Area>,
    pub users: Vec<User>,
}

impl WorkspaceSnapshot {
    pub async fn load(store: &Store) -> StoreResult<Self> {
        let tasks = store.list_tasks(false).await?;
        let areas = store.list_areas().await?;
        let users = store.list_users().await?;
        Ok(Self {
            tasks,
            areas,
            users,
        })
    }

    fn area_name_map(&self) -> HashMap<&str, &str> {
        self.areas
            .iter()
            .map(|a| (a.id.as_str(), a.name.as_str()))
            .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RefKind {
    Task,
    Area,
    User,
}

#[derive(Debug, Clone)]
struct StringLiteral {
    value: String,
    range: Range,
    start_byte: usize,
    end_byte: usize,
    closed: bool,
}

/// Computes LSP diagnostics for a Starlark rule script against the current household snapshot.
pub fn compute_diagnostics(source: &str, snapshot: &WorkspaceSnapshot) -> Vec<Diagnostic> {
    let mut diagnostics = Vec::new();

    // 1. Parse & validate with horologia_starlark::validate_script
    if let Err(err) = validate_script(source) {
        let raw_msg = err.to_string();
        let range = parse_starlark_error_range(&raw_msg, source);
        diagnostics.push(Diagnostic {
            range,
            severity: 1,
            source: "horologia-starlark".to_string(),
            message: extract_clean_error_message(&raw_msg),
        });
    }

    // 2. Warn on unknown top-level `def on_*` hooks
    for (line_idx, line) in source.lines().enumerate() {
        if let Some(rest) = line.strip_prefix("def ") {
            let name_len = rest
                .bytes()
                .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_')
                .count();
            if name_len > 0 {
                let fn_name = &rest[..name_len];
                if fn_name.starts_with("on_") && RuleHook::from_fn_name(fn_name).is_none() {
                    let start_col = 4u32;
                    let end_col = start_col + utf16_len(fn_name);
                    diagnostics.push(Diagnostic {
                        range: Range::new(line_idx as u32, start_col, line_idx as u32, end_col),
                        severity: 2,
                        source: "horologia-lsp".to_string(),
                        message: format!(
                            "Unknown hook `{fn_name}`. Supported hooks: on_complete, on_skip, on_overdue, on_day_tick."
                        ),
                    });
                }
            }
        }
    }

    // 3. Warn on unknown quoted task slugs, area slugs, and usernames
    let literals = scan_string_literals(source);
    for lit in &literals {
        if !lit.closed || lit.value.is_empty() {
            continue;
        }
        let kind = classify_literal_context(source, lit);
        match kind {
            Some(RefKind::Task) => {
                let exists = snapshot
                    .tasks
                    .iter()
                    .any(|t| t.slug == lit.value || t.id == lit.value);
                if !exists {
                    diagnostics.push(Diagnostic {
                        range: lit.range,
                        severity: 2,
                        source: "horologia-lsp".to_string(),
                        message: format!("Unknown task slug `{}`.", lit.value),
                    });
                }
            }
            Some(RefKind::Area) => {
                let exists = snapshot
                    .areas
                    .iter()
                    .any(|a| a.slug == lit.value || a.id == lit.value);
                if !exists {
                    diagnostics.push(Diagnostic {
                        range: lit.range,
                        severity: 2,
                        source: "horologia-lsp".to_string(),
                        message: format!("Unknown area slug `{}`.", lit.value),
                    });
                }
            }
            Some(RefKind::User) => {
                let exists = snapshot
                    .users
                    .iter()
                    .any(|u| u.username == lit.value || u.id == lit.value);
                if !exists {
                    diagnostics.push(Diagnostic {
                        range: lit.range,
                        severity: 2,
                        source: "horologia-lsp".to_string(),
                        message: format!("Unknown user `{}`.", lit.value),
                    });
                }
            }
            None => {}
        }
    }

    diagnostics
}

/// Computes LSP completion items at `position`.
pub fn compute_completions(
    source: &str,
    position: Position,
    snapshot: &WorkspaceSnapshot,
) -> Vec<CompletionItem> {
    let cursor_byte = position_to_byte_offset(source, position);
    if is_in_comment(source, cursor_byte) {
        return Vec::new();
    }

    let literals = scan_string_literals(source);
    // Check if cursor sits inside a string literal (between opening quote and closing quote / EOL)
    if let Some(lit) = find_literal_at_cursor(&literals, cursor_byte) {
        let before_quote = &source[..lit.start_byte];
        let after_lit = if lit.closed {
            &source[lit.end_byte..]
        } else {
            ""
        };
        let Some(kind) = classify_prefix_or_suffix(before_quote, after_lit) else {
            return Vec::new();
        };

        let quote_len = opening_quote_len(source, lit.start_byte);
        let content_start = (lit.start_byte + quote_len).min(cursor_byte);
        let content_end = if lit.end_byte >= lit.start_byte + quote_len * 2 {
            (lit.end_byte - quote_len).max(cursor_byte)
        } else {
            cursor_byte
        };
        let edit_range = Range {
            start: byte_offset_to_position(source, content_start),
            end: byte_offset_to_position(source, content_end),
        };
        let typed = &source[content_start..cursor_byte];
        let typed_lower = typed.to_ascii_lowercase();

        return match kind {
            RefKind::Task => {
                let area_names = snapshot.area_name_map();
                snapshot
                    .tasks
                    .iter()
                    .filter(|t| {
                        typed_lower.is_empty()
                            || t.slug.to_ascii_lowercase().contains(&typed_lower)
                            || t.title.to_ascii_lowercase().contains(&typed_lower)
                    })
                    .map(|t| {
                        let area_label = t
                            .area_id
                            .as_deref()
                            .and_then(|aid| area_names.get(aid).copied())
                            .unwrap_or("No area");
                        let sched = describe_schedule(&t.schedule, &t.modifiers);
                        CompletionItem {
                            label: t.slug.clone(),
                            kind: COMPLETION_KIND_VALUE,
                            detail: Some(t.title.clone()),
                            documentation: Some(MarkupContent::markdown(format!(
                                "**{}**\n\n- Area: {}\n- Schedule: {}",
                                t.title, area_label, sched
                            ))),
                            insert_text: None,
                            insert_text_format: None,
                            text_edit: Some(TextEdit {
                                range: edit_range,
                                new_text: t.slug.clone(),
                            }),
                        }
                    })
                    .collect()
            }
            RefKind::Area => snapshot
                .areas
                .iter()
                .filter(|a| {
                    typed_lower.is_empty()
                        || a.slug.to_ascii_lowercase().contains(&typed_lower)
                        || a.name.to_ascii_lowercase().contains(&typed_lower)
                })
                .map(|a| CompletionItem {
                    label: a.slug.clone(),
                    kind: COMPLETION_KIND_VALUE,
                    detail: Some(a.name.clone()),
                    documentation: Some(MarkupContent::markdown(format!(
                        "**{}** (`{}`)",
                        a.name, a.slug
                    ))),
                    insert_text: None,
                    insert_text_format: None,
                    text_edit: Some(TextEdit {
                        range: edit_range,
                        new_text: a.slug.clone(),
                    }),
                })
                .collect(),
            RefKind::User => snapshot
                .users
                .iter()
                .filter(|u| {
                    typed_lower.is_empty()
                        || u.username.to_ascii_lowercase().contains(&typed_lower)
                        || u.display_name.to_ascii_lowercase().contains(&typed_lower)
                })
                .map(|u| CompletionItem {
                    label: u.username.clone(),
                    kind: COMPLETION_KIND_VALUE,
                    detail: Some(u.display_name.clone()),
                    documentation: Some(MarkupContent::markdown(format!(
                        "**{}** (`{}`)",
                        u.display_name, u.username
                    ))),
                    insert_text: None,
                    insert_text_format: None,
                    text_edit: Some(TextEdit {
                        range: edit_range,
                        new_text: u.username.clone(),
                    }),
                })
                .collect(),
        };
    }

    // Check for dotted member completion (e.g. `ctx.`, `event.`, `event.task.`, `event.occurred_at_local.`)
    let before = &source[..cursor_byte];
    let chain = trailing_dotted_chain(before);
    if let Some((raw_receiver, member_prefix)) = chain.rsplit_once('.') {
        let receiver = resolve_alias(source, raw_receiver);
        let entries = match receiver.as_str() {
            "ctx" => Some(CTX_METHODS),
            "event" => Some(EVENT_FIELDS),
            "event.task" => Some(EVENT_TASK_FIELDS),
            "event.occurred_at_local" => Some(EVENT_LOCAL_FIELDS),
            _ => None,
        };
        if let Some(entries) = entries {
            let prefix_lower = member_prefix.to_ascii_lowercase();
            return entries
                .iter()
                .filter(|e| {
                    prefix_lower.is_empty()
                        || e.label.to_ascii_lowercase().starts_with(&prefix_lower)
                })
                .map(|e| e.to_completion_item())
                .collect();
        }
        return Vec::new();
    }

    // General identifier completions: hooks + action builders + `ctx`/`event`
    let prefix_lower = chain.to_ascii_lowercase();
    let mut items: Vec<CompletionItem> = HOOK_ENTRIES
        .iter()
        .chain(ACTION_ENTRIES.iter())
        .filter(|e| {
            prefix_lower.is_empty() || e.label.to_ascii_lowercase().starts_with(&prefix_lower)
        })
        .map(|e| e.to_completion_item())
        .collect();

    for (label, detail, docs) in [
        (
            "ctx",
            "ctx: HouseholdContext",
            "Read-only household snapshot (`ctx.task`, `ctx.user`, `ctx.area`, `ctx.today`, ...).",
        ),
        (
            "event",
            "event: TriggerEvent",
            "Trigger event passed to `on_complete`, `on_skip`, and `on_overdue`.",
        ),
    ] {
        if prefix_lower.is_empty() || label.starts_with(&prefix_lower) {
            items.push(CompletionItem {
                label: label.to_string(),
                kind: COMPLETION_KIND_VARIABLE,
                detail: Some(detail.to_string()),
                documentation: Some(MarkupContent::markdown(docs)),
                insert_text: None,
                insert_text_format: None,
                text_edit: None,
            });
        }
    }

    items
}

/// Computes LSP hover information at `position`.
pub fn compute_hover(
    source: &str,
    position: Position,
    snapshot: &WorkspaceSnapshot,
) -> Option<Hover> {
    let cursor_byte = position_to_byte_offset(source, position);
    if is_in_comment(source, cursor_byte) {
        return None;
    }

    let literals = scan_string_literals(source);
    if let Some(lit) = find_literal_at_cursor(&literals, cursor_byte) {
        let context = classify_literal_context(source, lit);
        let area_names = snapshot.area_name_map();

        // Check task slug match (when in task context or general quoted slug)
        if !matches!(context, Some(RefKind::Area | RefKind::User))
            && let Some(task) = snapshot.tasks.iter().find(|t| {
                t.slug == lit.value || (context == Some(RefKind::Task) && t.id == lit.value)
            })
        {
            let area_name = task
                .area_id
                .as_deref()
                .and_then(|aid| area_names.get(aid).copied())
                .unwrap_or("Unassigned");
            let schedule_summary = describe_schedule(&task.schedule, &task.modifiers);
            let mut md = format!(
                "### {}\n\n- **Slug**: `{}`\n- **Area**: {}\n- **Schedule**: {}",
                task.title, task.slug, area_name, schedule_summary
            );
            if !task.notes.trim().is_empty() {
                md.push_str(&format!("\n- **Notes**: {}", task.notes.trim()));
            }
            return Some(Hover {
                contents: MarkupContent::markdown(md),
                range: Some(lit.range),
            });
        }

        if context == Some(RefKind::Area)
            && let Some(area) = snapshot
                .areas
                .iter()
                .find(|a| a.slug == lit.value || a.id == lit.value)
        {
            return Some(Hover {
                contents: MarkupContent::markdown(format!(
                    "### Area: {}\n\n- **Slug**: `{}`",
                    area.name, area.slug
                )),
                range: Some(lit.range),
            });
        }

        if context == Some(RefKind::User)
            && let Some(user) = snapshot
                .users
                .iter()
                .find(|u| u.username == lit.value || u.id == lit.value)
        {
            let role = if user.is_admin { "Admin" } else { "Member" };
            return Some(Hover {
                contents: MarkupContent::markdown(format!(
                    "### {}\n\n- **Username**: `{}`\n- **Role**: {}",
                    user.display_name, user.username, role
                )),
                range: Some(lit.range),
            });
        }

        return None;
    }

    // Hover on identifier or dotted member expression
    let (ident_start, ident_end) = identifier_span_at(source, cursor_byte)?;
    let full_chain_start = walk_back_dotted_chain_start(source, ident_start);
    let raw_symbol = &source[full_chain_start..ident_end];
    let resolved = resolve_alias_chain(source, raw_symbol);

    let markdown = lookup_hover(&resolved)?;
    let range = Range {
        start: byte_offset_to_position(source, ident_start),
        end: byte_offset_to_position(source, ident_end),
    };
    Some(Hover {
        contents: MarkupContent::markdown(markdown),
        range: Some(range),
    })
}

// =============================================================================
// Error span extraction
// =============================================================================

fn extract_clean_error_message(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(first_line) = trimmed.lines().next() {
        let cleaned = first_line
            .strip_prefix("syntax error: ")
            .or_else(|| first_line.strip_prefix("runtime error: "))
            .unwrap_or(first_line);
        if !cleaned.trim().is_empty() {
            return cleaned.trim().to_string();
        }
    }
    trimmed.to_string()
}

/// Parses 1-based line/column spans reported by `starlark::Error` (e.g. `rule.star:3:12` or `rule.star:3:5-14`)
/// into a 0-based LSP [`Range`].
pub(crate) fn parse_starlark_error_range(err_msg: &str, source: &str) -> Range {
    let lines: Vec<&str> = source.lines().collect();
    let max_line = lines.len().saturating_sub(1) as u32;

    if let Some(pos) = err_msg.find("rule.star:") {
        let after = &err_msg[pos + "rule.star:".len()..];
        if let Some((start_line_1, start_col_1, end_line_opt, end_col_opt)) =
            parse_line_col_span(after)
        {
            let sl = start_line_1.saturating_sub(1).min(max_line);
            let line_len = lines.get(sl as usize).map(|l| utf16_len(l)).unwrap_or(0);
            let sc = start_col_1.saturating_sub(1).min(line_len);

            let caret_len = extract_caret_len(err_msg);
            let (el, ec) = match (end_line_opt, end_col_opt) {
                (Some(el_1), Some(ec_1)) => {
                    let el = el_1.saturating_sub(1).min(max_line);
                    let end_line_len = lines.get(el as usize).map(|l| utf16_len(l)).unwrap_or(0);
                    (el, ec_1.saturating_sub(1).min(end_line_len))
                }
                (None, Some(ec_1)) => (sl, ec_1.saturating_sub(1).min(line_len)),
                _ => {
                    let width = caret_len.unwrap_or(1).max(1);
                    (sl, sc.saturating_add(width).min(line_len))
                }
            };

            let (start_char, end_char) = if el == sl && ec <= sc {
                if sc < line_len {
                    (sc, (sc + 1).min(line_len))
                } else if line_len > 0 {
                    (line_len.saturating_sub(1), line_len)
                } else {
                    (0, 0)
                }
            } else {
                (sc, ec)
            };
            return Range::new(sl, start_char, el, end_char);
        }
    }

    let first_line_len = lines.first().map(|l| utf16_len(l)).unwrap_or(0);
    Range::new(0, 0, 0, first_line_len)
}

fn extract_caret_len(err_msg: &str) -> Option<u32> {
    for line in err_msg.lines() {
        if let Some((_, after_pipe)) = line.split_once('|') {
            let trimmed = after_pipe.trim();
            if !trimmed.is_empty() && trimmed.bytes().all(|b| b == b'^') {
                return Some(trimmed.len() as u32);
            }
        }
    }
    None
}

fn parse_line_col_span(s: &str) -> Option<(u32, u32, Option<u32>, Option<u32>)> {
    let (l1, rest) = take_u32(s)?;
    let rest = rest.strip_prefix(':')?;
    let (c1, rest) = take_u32(rest)?;

    if let Some(after_dash) = rest.strip_prefix('-')
        && let Some((n1, rest2)) = take_u32(after_dash)
    {
        if let Some(after_colon) = rest2.strip_prefix(':')
            && let Some((c2, _)) = take_u32(after_colon)
        {
            return Some((l1, c1, Some(n1), Some(c2)));
        }
        return Some((l1, c1, None, Some(n1)));
    }

    Some((l1, c1, None, None))
}

fn take_u32(s: &str) -> Option<(u32, &str)> {
    let len = s.bytes().take_while(|b| b.is_ascii_digit()).count();
    if len == 0 {
        return None;
    }
    let val = s[..len].parse::<u32>().ok()?;
    Some((val, &s[len..]))
}

// =============================================================================
// String literal & context scanning
// =============================================================================

fn scan_string_literals(source: &str) -> Vec<StringLiteral> {
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut out = Vec::new();

    while i < len {
        match bytes[i] {
            b'#' => {
                while i < len && bytes[i] != b'\n' {
                    i += 1;
                }
            }
            b'"' | b'\'' => {
                let quote = bytes[i];
                let start_byte = i;
                let is_triple = i + 2 < len && bytes[i + 1] == quote && bytes[i + 2] == quote;
                let mut value = String::new();
                i += if is_triple { 3 } else { 1 };
                let mut closed = false;

                while i < len {
                    let b = bytes[i];
                    if b == b'\\' && i + 1 < len {
                        let next = bytes[i + 1];
                        match next {
                            b'n' => value.push('\n'),
                            b't' => value.push('\t'),
                            b'r' => value.push('\r'),
                            b'\\' => value.push('\\'),
                            b'"' => value.push('"'),
                            b'\'' => value.push('\''),
                            other => value.push(other as char),
                        }
                        i += 2;
                        continue;
                    }
                    if is_triple {
                        if i + 2 < len
                            && bytes[i] == quote
                            && bytes[i + 1] == quote
                            && bytes[i + 2] == quote
                        {
                            i += 3;
                            closed = true;
                            break;
                        }
                    } else if b == quote {
                        i += 1;
                        closed = true;
                        break;
                    } else if b == b'\n' {
                        // Unclosed single-line string ends at newline
                        break;
                    }

                    let ch = source[i..].chars().next().unwrap();
                    value.push(ch);
                    i += ch.len_utf8();
                }

                let end_byte = i;
                let range = Range {
                    start: byte_offset_to_position(source, start_byte),
                    end: byte_offset_to_position(source, end_byte),
                };
                out.push(StringLiteral {
                    value,
                    range,
                    start_byte,
                    end_byte,
                    closed,
                });
            }
            _ => {
                let ch = source[i..].chars().next().unwrap();
                i += ch.len_utf8();
            }
        }
    }

    out
}

fn opening_quote_len(source: &str, start_byte: usize) -> usize {
    let rest = &source.as_bytes()[start_byte..];
    if rest.len() >= 3
        && (rest[0] == b'"' || rest[0] == b'\'')
        && rest[1] == rest[0]
        && rest[2] == rest[0]
    {
        3
    } else {
        1
    }
}

fn find_literal_at_cursor(
    literals: &[StringLiteral],
    cursor_byte: usize,
) -> Option<&StringLiteral> {
    literals.iter().find(|lit| {
        if lit.closed {
            cursor_byte > lit.start_byte && cursor_byte < lit.end_byte
        } else {
            cursor_byte > lit.start_byte && cursor_byte <= lit.end_byte
        }
    })
}

fn classify_literal_context(source: &str, lit: &StringLiteral) -> Option<RefKind> {
    let before = &source[..lit.start_byte];
    let after = if lit.closed {
        &source[lit.end_byte..]
    } else {
        ""
    };
    classify_prefix_or_suffix(before, after)
}

fn classify_prefix_or_suffix(before_raw: &str, after_raw: &str) -> Option<RefKind> {
    let before = trim_trailing_ws_and_comments(before_raw);

    // 1. Direct method calls: `ctx.task(`, `ctx.completion_count(`, `ctx.area(`, `ctx.user(`
    if let Some(before_paren) = before.strip_suffix('(') {
        let callee = trailing_dotted_chain(before_paren.trim_end());
        match callee {
            "ctx.task" | "ctx.completion_count" => return Some(RefKind::Task),
            "ctx.area" => return Some(RefKind::Area),
            "ctx.user" => return Some(RefKind::User),
            _ => {}
        }
    }

    // 2. Equality comparison: `event.task.slug == "..."` or `event.task.slug != "..."`
    if let Some(before_op) = before
        .strip_suffix("==")
        .or_else(|| before.strip_suffix("!="))
    {
        let lhs = trailing_dotted_chain(before_op.trim_end());
        if lhs == "event.task.slug" {
            return Some(RefKind::Task);
        }
    }

    // 3. Reversed equality: `"..." == event.task.slug` / `"..." != event.task.slug`
    let after = after_raw.trim_start();
    if let Some(after_op) = after
        .strip_prefix("==")
        .or_else(|| after.strip_prefix("!="))
    {
        let rhs = leading_dotted_chain(after_op.trim_start());
        if rhs == "event.task.slug" {
            return Some(RefKind::Task);
        }
    }

    // 4. Keyword arguments: `task=...`, `area=...`, `user=...`, `assignee=...`
    // Must be single `=` (not `==`, `!=`, `<=`, `>=`)
    if let Some(before_eq) = before.strip_suffix('=')
        && !before_eq.ends_with(['=', '!', '<', '>'])
    {
        let kw = trailing_identifier(before_eq.trim_end());
        match kw {
            "task" => return Some(RefKind::Task),
            "area" => return Some(RefKind::Area),
            "user" | "assignee" => return Some(RefKind::User),
            _ => {}
        }
    }

    None
}

fn trim_trailing_ws_and_comments(s: &str) -> &str {
    s.trim_end()
}

fn trailing_identifier(s: &str) -> &str {
    let start = s
        .bytes()
        .rposition(|b| !(b.is_ascii_alphanumeric() || b == b'_'))
        .map(|i| i + 1)
        .unwrap_or(0);
    &s[start..]
}

fn trailing_dotted_chain(s: &str) -> &str {
    let start = s
        .bytes()
        .rposition(|b| !(b.is_ascii_alphanumeric() || b == b'_' || b == b'.'))
        .map(|i| i + 1)
        .unwrap_or(0);
    &s[start..]
}

fn leading_dotted_chain(s: &str) -> &str {
    let end = s
        .bytes()
        .position(|b| !(b.is_ascii_alphanumeric() || b == b'_' || b == b'.'))
        .unwrap_or(s.len());
    &s[..end]
}

fn resolve_alias(source: &str, receiver: &str) -> String {
    if matches!(
        receiver,
        "ctx" | "event" | "event.task" | "event.occurred_at_local"
    ) {
        return receiver.to_string();
    }
    for line in source.lines() {
        let trimmed = line.trim();
        if let Some((lhs, rhs)) = trimmed.split_once('=')
            && !rhs.starts_with('=')
            && lhs.trim() == receiver
        {
            let target = rhs.trim();
            if matches!(target, "event.occurred_at_local" | "event.task") {
                return target.to_string();
            }
        }
    }
    receiver.to_string()
}

fn resolve_alias_chain(source: &str, symbol: &str) -> String {
    if let Some((first, rest)) = symbol.split_once('.') {
        let resolved_first = resolve_alias(source, first);
        if resolved_first != first {
            return format!("{resolved_first}.{rest}");
        }
    } else {
        let resolved = resolve_alias(source, symbol);
        if resolved != symbol {
            return resolved;
        }
    }
    symbol.to_string()
}

fn is_in_comment(source: &str, cursor_byte: usize) -> bool {
    let line_start = source[..cursor_byte]
        .rfind('\n')
        .map(|i| i + 1)
        .unwrap_or(0);
    let prefix = &source[line_start..cursor_byte];
    let bytes = prefix.as_bytes();
    let mut in_quote: Option<u8> = None;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = in_quote {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == q {
                in_quote = None;
            }
        } else if b == b'"' || b == b'\'' {
            in_quote = Some(b);
        } else if b == b'#' {
            return true;
        }
        i += 1;
    }
    false
}

fn identifier_span_at(source: &str, cursor_byte: usize) -> Option<(usize, usize)> {
    let bytes = source.as_bytes();
    let is_ident = |b: u8| b.is_ascii_alphanumeric() || b == b'_';

    let probe = if cursor_byte < bytes.len() && is_ident(bytes[cursor_byte]) {
        cursor_byte
    } else if cursor_byte > 0 && is_ident(bytes[cursor_byte - 1]) {
        cursor_byte - 1
    } else {
        return None;
    };

    let mut start = probe;
    while start > 0 && is_ident(bytes[start - 1]) {
        start -= 1;
    }
    let mut end = probe + 1;
    while end < bytes.len() && is_ident(bytes[end]) {
        end += 1;
    }
    Some((start, end))
}

fn walk_back_dotted_chain_start(source: &str, ident_start: usize) -> usize {
    let bytes = source.as_bytes();
    let mut pos = ident_start;
    while pos > 0 && bytes[pos - 1] == b'.' {
        let before_dot = pos - 1;
        if before_dot == 0 {
            break;
        }
        let mut seg_start = before_dot;
        while seg_start > 0
            && (bytes[seg_start - 1].is_ascii_alphanumeric() || bytes[seg_start - 1] == b'_')
        {
            seg_start -= 1;
        }
        if seg_start == before_dot {
            break;
        }
        pos = seg_start;
    }
    pos
}

// =============================================================================
// UTF-16 / Byte offset conversion helpers
// =============================================================================

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

pub(crate) fn position_to_byte_offset(source: &str, pos: Position) -> usize {
    let mut line_start_byte = 0usize;

    for (current_line, segment) in source.split_inclusive('\n').enumerate() {
        if current_line as u32 == pos.line {
            let line_content = segment.strip_suffix('\n').unwrap_or(segment);
            let line_content = line_content.strip_suffix('\r').unwrap_or(line_content);
            let mut utf16_col = 0u32;
            for (byte_idx, ch) in line_content.char_indices() {
                if utf16_col >= pos.character {
                    return line_start_byte + byte_idx;
                }
                utf16_col += ch.len_utf16() as u32;
            }
            return line_start_byte + line_content.len();
        }
        line_start_byte += segment.len();
    }

    source.len()
}

pub(crate) fn byte_offset_to_position(source: &str, target_byte: usize) -> Position {
    let clamped = target_byte.min(source.len());
    let mut line = 0u32;
    let mut col = 0u32;
    for (idx, ch) in source.char_indices() {
        if idx >= clamped {
            break;
        }
        if ch == '\n' {
            line += 1;
            col = 0;
        } else {
            col += ch.len_utf16() as u32;
        }
    }
    Position {
        line,
        character: col,
    }
}
