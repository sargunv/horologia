import createClient, { type ClientOptions } from "openapi-fetch";

import type { components, paths } from "./gen/api.d.ts";

export type { components, paths };

export type ApiSchemas = components["schemas"];

export function createHorologiaClient(options?: ClientOptions) {
  return createClient<paths>({
    baseUrl: "",
    credentials: "include",
    ...options,
  });
}

export type HorologiaClient = ReturnType<typeof createHorologiaClient>;
