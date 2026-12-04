export function readStorageString(key: string): string | null {
  try {
    const val = window.localStorage.getItem(key);
    return val !== null && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function writeStorageString(key: string, value: string | null): void {
  try {
    if (value === null || value === "") {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function readStorageMap(key: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeStorageMap(
  key: string,
  map: Record<string, string>,
): void {
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(map));
    }
  } catch {
    // Ignore storage failures.
  }
}
