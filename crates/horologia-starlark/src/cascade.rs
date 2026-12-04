use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::types::{RuleAction, RuleHook, StarlarkError};

/// Maximum number of rule cascade hops permitted for a single originating event.
pub const MAX_CASCADE_DEPTH: usize = 4;

/// Unique key identifying a single `(rule_id, task_slug, hook)` evaluation in a cascade.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CascadeKey {
    pub rule_id: String,
    pub task_slug: String,
    pub hook: RuleHook,
}

/// Guards rule execution against runaway cascades, cycles, and duplicate idempotent actions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CascadeGuard {
    max_depth: usize,
    depth: usize,
    visited: HashSet<CascadeKey>,
}

impl Default for CascadeGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl CascadeGuard {
    /// Creates a new guard using [`MAX_CASCADE_DEPTH`].
    pub fn new() -> Self {
        Self::with_max_depth(MAX_CASCADE_DEPTH)
    }

    /// Creates a new guard with a custom depth limit.
    pub fn with_max_depth(max_depth: usize) -> Self {
        Self {
            max_depth,
            depth: 0,
            visited: HashSet::new(),
        }
    }

    /// Current cascade depth (number of hops entered so far).
    pub const fn depth(&self) -> usize {
        self.depth
    }

    /// Configured maximum cascade depth.
    pub const fn max_depth(&self) -> usize {
        self.max_depth
    }

    /// Attempts to enter `(rule_id, task_slug, hook)`, enforcing max depth and cycle detection.
    pub fn enter(
        &mut self,
        rule_id: impl Into<String>,
        task_slug: impl Into<String>,
        hook: RuleHook,
    ) -> Result<(), StarlarkError> {
        if self.depth >= self.max_depth {
            return Err(StarlarkError::CascadeLimitExceeded {
                max_depth: self.max_depth,
            });
        }

        let rule_id = rule_id.into();
        let task_slug = task_slug.into();
        let key = CascadeKey {
            rule_id: rule_id.clone(),
            task_slug: task_slug.clone(),
            hook,
        };

        if !self.visited.insert(key) {
            return Err(StarlarkError::CycleDetected {
                rule_id,
                task_slug,
                hook,
            });
        }

        self.depth += 1;
        Ok(())
    }

    /// Clones this guard and enters a child hop without mutating the parent branch.
    pub fn enter_child(
        &self,
        rule_id: impl Into<String>,
        task_slug: impl Into<String>,
        hook: RuleHook,
    ) -> Result<Self, StarlarkError> {
        let mut child = self.clone();
        child.enter(rule_id, task_slug, hook)?;
        Ok(child)
    }

    /// Builds a deterministic, collision-resistant idempotency key for a rule action.
    ///
    /// `trigger_ref` should uniquely identify the triggering occurrence (for example,
    /// an event ID or a civil date like `"2026-06-15"` for `on_day_tick`).
    pub fn idempotency_key(
        rule_id: &str,
        hook: RuleHook,
        trigger_ref: &str,
        action: &RuleAction,
    ) -> String {
        let mut hasher = Sha256::new();
        hasher.update(rule_id.as_bytes());
        hasher.update(b"\x1f");
        hasher.update(hook.fn_name().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(trigger_ref.as_bytes());
        hasher.update(b"\x1f");
        let action_json = serde_json::to_string(action).unwrap_or_default();
        hasher.update(action_json.as_bytes());
        let digest = hex::encode(hasher.finalize());
        format!(
            "horo:{}:{}:{}:{}",
            rule_id,
            hook.fn_name(),
            action.action_kind(),
            &digest[..24]
        )
    }

    /// Builds a clock-independent idempotency key for the `slot`-th action emitted by
    /// `(rule_id, hook, trigger_ref)`.
    ///
    /// Because this omits volatile action fields (such as timestamps computed from `ctx.now()`),
    /// reevaluating a rule after a crash produces the same key and avoids duplicating actions.
    pub fn action_slot_key(
        rule_id: &str,
        hook: RuleHook,
        trigger_ref: &str,
        slot: usize,
        action_kind: &str,
    ) -> String {
        let mut hasher = Sha256::new();
        hasher.update(rule_id.as_bytes());
        hasher.update(b"\x1f");
        hasher.update(hook.fn_name().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(trigger_ref.as_bytes());
        hasher.update(b"\x1f");
        hasher.update(slot.to_string().as_bytes());
        hasher.update(b"\x1f");
        hasher.update(action_kind.as_bytes());
        let digest = hex::encode(hasher.finalize());
        format!(
            "horo-slot:{}:{}:{}:{}:{}",
            rule_id,
            hook.fn_name(),
            slot,
            action_kind,
            &digest[..24]
        )
    }
}
