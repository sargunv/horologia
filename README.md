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
- **Web + native iOS & Android apps.** A calm React + Tailwind v4 + Radix UI web
  app paired with Kotlin Multiplatform shared ViewModels driving pure Jetpack
  Compose Material 3 Expressive + Glance on Android and SwiftUI (via
  ComposeSwiftUI) + WidgetKit on iOS against a single static Rust + SQLite
  binary.

## Download (Android)

Get the APK from [Releases](https://github.com/sargunv/horologia/releases).
`android-v*` tags publish Android releases (decoupled from server `v*` tags),
and `nightly` is the latest build of `main`.

To get updates to releases:

- F-Droid client: open
  [Horologia's repo](https://code.sargunv.dev/horologia/repo) on your device, or
  scan its QR code with F-Droid:

  <a href="https://code.sargunv.dev/horologia/repo"><img src="https://code.sargunv.dev/horologia/repo/index.png" width="160" alt="QR code that adds Horologia's F-Droid repo"></a>

- Obtainium:
  [add Horologia](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22dev.sargunv.horologia%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fsargunv%2Fhorologia%22%2C%22author%22%3A%22sargunv%22%2C%22name%22%3A%22Horologia%22%2C%22preferredApkIndex%22%3A0%2C%22additionalSettings%22%3A%22%7B%5C%22includePrereleases%5C%22%3Afalse%2C%5C%22fallbackToOlderReleases%5C%22%3Atrue%2C%5C%22releaseTitleAsVersion%5C%22%3Atrue%2C%5C%22versionDetection%5C%22%3Atrue%2C%5C%22apkFilterRegEx%5C%22%3A%5C%22%5EHorologia-.*%5C%5C%5C%5C.apk%24%5C%22%2C%22autoApkFilterByArch%5C%22%3Atrue%2C%5C%22trackOnly%5C%22%3Afalse%7D%22%2C%22overrideSource%22%3Anull%7D).

## Quick Start

Requires [mise](https://mise.jdx.dev):

```sh
mise install
mise deps  # pnpm install + generated API client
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
