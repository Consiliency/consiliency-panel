import { vi } from "vitest";

/** One stored submission. A write whose filters do not match it changes nothing, as in the database. */
export function makeSubmissionRow(
  metadata: Record<string, unknown>,
  status = "drafting",
  updateError: unknown = null,
) {
  const row: Record<string, unknown> = {
    id: "sub-1", product_key: "test", tier: "guest", status, metadata, known_facts: {},
  };
  const update = vi.fn();
  const read = (column: string) => {
    const [name, key] = column.split("->>");
    return key ? ((row[name] as Record<string, unknown>)[key] ?? null) : row[name];
  };
  const from = () => {
    let values: Record<string, unknown> | null = null;
    // Evaluated when the query runs, not when it is built.
    const filters: Array<() => boolean> = [];
    const run = () => {
      if (values && updateError) return { data: null, error: updateError };
      const matches = filters.every((filter) => filter());
      if (values && matches) { update(values); Object.assign(row, values); }
      return { data: matches ? { ...row } : null, error: null };
    };
    const where = (filter: () => boolean) => { filters.push(filter); return query; };
    const query = {
      select: () => query,
      insert: () => query,
      update: (v: Record<string, unknown>) => { values = v; return query; },
      eq: (column: string, value: unknown) => where(() => read(column) === value),
      is: (column: string, value: unknown) => where(() => read(column) === value),
      in: (column: string, allowed: unknown[]) => where(() => allowed.includes(read(column))),
      single: async () => run(),
      maybeSingle: async () => run(),
      then: (resolve: (result: unknown) => void) => resolve(run()),
    };
    return query;
  };
  return { supabase: { from } as never, update, row };
}
