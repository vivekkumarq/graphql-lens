import { parse, print } from 'graphql';

const formatted = new Map<string, string>(); // the same documents are opened again and again

/** Canonical formatting via the reference printer. Comments are dropped by the printer, so callers keep the original too. */
export function formatQuery(query: string): string {
  let out = formatted.get(query);
  if (out !== undefined) return out;
  try {
    out = print(parse(query));
  } catch {
    out = query;
  }
  if (formatted.size >= 100) formatted.delete(formatted.keys().next().value!);
  formatted.set(query, out);
  return out;
}

export function prettyJSON(value: unknown): string {
  if (value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Pretty-print a string that may or may not be JSON. */
export function prettyMaybeJSON(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
