# Horologia

**A calm, self-hosted household task manager with a deterministic recurrence
engine, embedded Starlark automation, and native mobile widgets.**

Built for real households rather than project managers or gamified phone-only
cleaning apps:

- **Ruthlessly simple daily surface.** One shared household, flat optional
  areas, one-off and recurring chores side by side, clear ownership and smart
  turn-taking without fairness-point clutter.
- **First-principles recurrence engine.** Typed schedules (`once`,
  `after_completion` with continuous dueness, and `calendar` with explicit
  `accumulate`, `sticky`, and `expire` miss policies) plus composable modifiers
  (preferred-day snapping, active seasons, lead time, skip/snooze, and vacation
  pauses)—all powered by one pure Rust kernel with live schedule previews.
- **Embedded Starlark & AI steward.** Complex chained or conditional routines
  live in pure, sandboxed Starlark scripts that can be simulated before enabling
  and authored in plain English via a built-in agent, with immutable revision
  history in SQLite.
- **Web + native-feeling iOS & Android mobile apps.** A calm React + Tailwind
  v4 + Radix UI web app paired with an Expo mobile app rendering real SwiftUI
  (iOS), Jetpack Compose Material 3 (Android), and native Home Screen
  widgets—all sharing one TypeSpec-generated API client against a single static
  Rust + SQLite binary.

## Quick Start

Requires [mise](https://mise.jdx.dev):

```sh
mise install
mise run api-gen
pnpm --filter @horologia/web run build

# Run the workspace test suite and checks
mise run test
mise run check

# Boot horologiad with the bundled web UI
cargo run --bin horologiad -- \
  --db ./horologia.db \
  --web-dir web/dist \
  --addr 127.0.0.1:8080
```

Open `http://127.0.0.1:8080` to complete initial household setup, or query via
`horoctl health`, `horoctl tasks list`, `horoctl rules check`, and
`horoctl simulate`.

## Architecture

Read the full vision and architecture in [`docs/vision.md`](./docs/vision.md).
