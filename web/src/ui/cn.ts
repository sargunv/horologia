import { twMerge } from "tailwind-merge";

export function cn(
  ...classes: Array<string | false | null | undefined>
): string {
  return twMerge(
    classes.filter((value): value is string => Boolean(value)).join(" "),
  );
}
