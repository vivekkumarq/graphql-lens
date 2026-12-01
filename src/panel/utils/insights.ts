import type { GraphQLRequest } from '../../types/graphql';
import { hasErrors } from './filter';
import { endpointOf, type Endpoint } from './endpoint';

export const REPEAT_MS = 2000;

/**
 * Identical requests (same method, URL and body) each sent within 2 s of the previous one: a likely
 * duplicate fetch. Returns the size of its run for every request in a run of 2 or more.
 */
export function findRepeats(requests: GraphQLRequest[]): Map<string, number> {
  // keyed by "method url", then by body: bodies are never concatenated into a key, so no copies
  const open = new Map<string, Map<string, { last: number; ids: string[] }>>();
  const runs: string[][] = [];
  for (const r of requests) {
    if (r.transport === 'websocket') continue;
    const key = `${r.method} ${r.url}`;
    let byBody = open.get(key);
    if (!byBody) open.set(key, (byBody = new Map()));
    const body = r.requestBody ?? '';
    const run = byBody.get(body);
    if (run && Math.abs(r.timestamp - run.last) <= REPEAT_MS) {
      run.ids.push(r.id);
      run.last = r.timestamp;
    } else {
      const ids = [r.id];
      runs.push(ids);
      byBody.set(body, { last: r.timestamp, ids });
    }
  }
  const out = new Map<string, number>();
  for (const ids of runs) if (ids.length > 1) for (const id of ids) out.set(id, ids.length);
  return out;
}

export interface OperationStats extends Endpoint {
  sample: GraphQLRequest; // the first call, for its badge and search text
  calls: number;
  errors: number;
  total: number; // ms
  max: number; // ms
  bytes: number;
}

/** Calls, errors, time and size per operation (GraphQL) or endpoint (REST). */
export function operationStats(requests: GraphQLRequest[]): OperationStats[] {
  const byKey = new Map<string, OperationStats>();
  for (const r of requests) {
    const e = endpointOf(r);
    let s = byKey.get(e.key);
    if (!s) byKey.set(e.key, (s = { ...e, sample: r, calls: 0, errors: 0, total: 0, max: 0, bytes: 0 }));
    s.calls++;
    if (hasErrors(r)) s.errors++;
    const ms = Number.isFinite(r.duration) && r.duration > 0 ? r.duration : 0;
    s.total += ms;
    s.max = Math.max(s.max, ms);
    s.bytes += r.size > 0 ? r.size : 0;
  }
  return [...byKey.values()];
}

/** Search text that finds an endpoint's calls: the operation name, or the REST path up to its first id. */
export function searchTextFor(s: OperationStats): string {
  if (!s.sample.kind) return s.sample.operations[0]?.name ?? '';
  try {
    const path = new URL(s.sample.url).pathname;
    const cut = s.key
      .replace(/^\S+ /, '')
      .replace(/^\w+:\/\/[^/]+/, '')
      .indexOf(':id');
    return cut < 0 ? path : path.slice(0, cut);
  } catch {
    return s.sample.url;
  }
}
