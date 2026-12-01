import type { GraphQLRequest } from '../../types/graphql';
import { statusClass } from '../../shared/http-status';
import { endpointOf } from './endpoint';

export type TypeFilter =
  | 'all'
  | 'operation'
  | 'rest'
  | 'ws'
  | 'errors'
  | 'success'
  // the "More" dropdown
  | 'subscription'
  | 'persisted'
  | 'batch'
  | 'slow';

export const SLOW_MS = 1000;
export type StatusFilter = 'all' | '2xx' | '3xx' | '4xx' | '5xx';

export interface Filters {
  text: string;
  type: TypeFilter;
  status: StatusFilter;
  hidden?: ReadonlySet<string>; // endpoint keys hidden by the user
}

export const hasErrors = (r: GraphQLRequest): boolean =>
  r.status === 0 ||
  r.status >= 400 ||
  r.response.state === 'failed' ||
  (r.response.state === 'loaded' && r.response.summary.errorCount > 0);

export const isSuccess = (r: GraphQLRequest): boolean =>
  !hasErrors(r) &&
  (statusClass(r.status) === '2xx' || r.status === 101) &&
  (r.response.state === 'loaded' || r.response.state === 'skipped');

/** Sockets (and GraphQL subscriptions over them) live in their own WS view, apart from REST + GQL. */
export const isSocket = (r: GraphQLRequest): boolean => r.transport === 'websocket';

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matchesText(r: GraphQLRequest, re: RegExp): boolean {
  if (re.test(r.url) || (r.requestBody && re.test(r.requestBody))) return true;
  if (r.frames?.some((f) => re.test(f.data))) return true;
  for (const o of r.operations) {
    if (re.test(o.name) || (o.query && re.test(o.query))) return true;
    if (o.variables !== undefined && re.test(JSON.stringify(o.variables) ?? '')) return true;
  }
  // a case-insensitive regex avoids lower-casing (copying) multi-megabyte bodies on each keystroke
  return r.response.state === 'loaded' && re.test(r.response.body);
}

// Scanning bodies is the costly part of search, and it re-ran over every stored response each time a
// new request arrived. Requests are immutable (a change replaces the object), so each answer is
// remembered per search text and only new or changed requests are scanned.
let cachedText = '';
let cached = new WeakMap<GraphQLRequest, boolean>();
function matches(r: GraphQLRequest, re: RegExp, text: string): boolean {
  if (text !== cachedText) {
    cachedText = text;
    cached = new WeakMap();
  }
  let hit = cached.get(r);
  if (hit === undefined) cached.set(r, (hit = matchesText(r, re)));
  return hit;
}

/** Pure apart from the search cache above, so it's unit-tested and memoised by the list. */
export function filterRequests(requests: GraphQLRequest[], f: Filters): GraphQLRequest[] {
  const text = f.text.trim();
  const re = text ? new RegExp(escapeRegExp(text), 'i') : null;
  return requests.filter((r) => {
    if (isSocket(r) !== (f.type === 'ws')) return false;
    if (f.hidden?.size && f.hidden.has(endpointOf(r).key)) return false;
    if (f.status !== 'all' && statusClass(r.status) !== f.status) return false;
    switch (f.type) {
      case 'errors':
        if (!hasErrors(r)) return false;
        break;
      case 'success':
        if (!isSuccess(r)) return false;
        break;
      case 'all':
        break;
      case 'rest':
        if (r.kind !== 'rest') return false;
        break;
      case 'operation': // queries and mutations, plus persisted ones whose type is unknown
        if (r.kind || r.operations.every((o) => o.operationType === 'subscription')) return false;
        break;
      case 'subscription':
        if (r.kind || !r.operations.some((o) => o.operationType === 'subscription')) return false;
        break;
      case 'persisted':
        if (!r.operations.some((o) => o.persistedQueryHash)) return false;
        break;
      case 'batch':
        if (!r.isBatch) return false;
        break;
      case 'slow':
        if (r.duration < SLOW_MS) return false;
    }
    return !re || matches(r, re, text);
  });
}
