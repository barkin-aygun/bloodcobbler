/**
 * Sticky-placeholder form helpers.
 *
 * The "sticky placeholder" pattern: a form shows a randomly-chosen default in a
 * name field's placeholder AND carries that same default in a hidden
 * `<field>__default` input. On submit, the action resolves the field against its
 * hidden default so that leaving the field blank accepts the shown value — and
 * the accepted value is exactly the one displayed (no server re-randomisation).
 *
 * Pure: works on anything with a FormData-like `get`, so it is unit-testable.
 */
import { resolveName } from "~/lib/names.ts";

export interface FieldSource {
  get(name: string): FormDataEntryValue | null;
}

/** Convention: the hidden input carrying a field's shown default. */
export function defaultFieldName(field: string): string {
  return `${field}__default`;
}

/**
 * Resolve a submitted name field against its hidden default (`<field>__default`).
 * Returns the trimmed input when the user typed something, else the shown default.
 */
export function resolveField(form: FieldSource, field: string): string {
  const input = form.get(field);
  const shown = form.get(defaultFieldName(field));
  return resolveName(
    typeof input === "string" ? input : null,
    typeof shown === "string" ? shown : "",
  );
}
