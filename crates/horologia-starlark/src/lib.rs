//! Sandboxed Starlark automation engine and simulator for Horologia.

mod cascade;
mod runtime;
mod simulate;
mod types;

pub use cascade::{CascadeGuard, CascadeKey, MAX_CASCADE_DEPTH};
pub use horologia_core::model::{RuleSimulateResponse, SimulateTriggerKind, SimulatedRuleAction};
pub use runtime::{evaluate_hook, validate_script};
pub use simulate::simulate_script;
pub use types::{EvalContext, RuleAction, RuleHook, RuleTriggerEvent, StarlarkError};

#[cfg(test)]
mod tests;
