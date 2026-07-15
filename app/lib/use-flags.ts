/**
 * Client hook for reading resolved feature flags from the root loader.
 * Usage: `const on = useFlag("inducements");`
 */
import { useRouteLoaderData } from "react-router";

import type { FlagName } from "~/lib/flags.ts";

export function useFlags(): Partial<Record<FlagName, boolean>> {
  const data = useRouteLoaderData("root") as
    | { flags?: Record<FlagName, boolean> }
    | undefined;
  return data?.flags ?? {};
}

export function useFlag(name: FlagName): boolean {
  return useFlags()[name] ?? false;
}
