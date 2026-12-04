import ruffWasmUrl from "@wasm-fmt/ruff_fmt/wasm?url";
import initRuff, {
  format as formatRuff,
  type Config as RuffConfig,
} from "@wasm-fmt/ruff_fmt/web";

/** Shared by the Ruff formatter and the editor's column ruler. */
export const FORMAT_LINE_WIDTH = 80;

/** Starlark indents with four spaces, matching Ruff. */
export const STARLARK_INDENT = 4;

export const STARLARK_RUFF_CONFIG: RuffConfig = {
  indent_style: "space",
  indent_width: STARLARK_INDENT,
  line_width: FORMAT_LINE_WIDTH,
  line_ending: "lf",
  quote_style: "double",
};

let ruffReady: Promise<void> | undefined;

function ensureRuffReady(): Promise<void> {
  if (ruffReady !== undefined) return ruffReady;
  const pending = initRuff(ruffWasmUrl).then(() => undefined);
  // Drop a failed load so a transient network error can recover on retry.
  pending.catch(() => {
    ruffReady = undefined;
  });
  ruffReady = pending;
  return pending;
}

export type FormatOutcome =
  | { status: "formatted"; text: string; changed: boolean }
  | { status: "error"; text: string; message: string };

/**
 * Formats Starlark with Ruff's WASM formatter at 4 spaces, 80 columns,
 * double quotes and LF. Starlark is a syntactic subset of Python, so it is
 * passed as `rule.py`. Never throws: on a syntax error the original text
 * comes back with the message.
 */
export async function formatStarlark(text: string): Promise<FormatOutcome> {
  try {
    await ensureRuffReady();
    const formatted = formatRuff(text, "rule.py", STARLARK_RUFF_CONFIG);
    return {
      status: "formatted",
      text: formatted,
      changed: formatted !== text,
    };
  } catch (err) {
    return {
      status: "error",
      text,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
