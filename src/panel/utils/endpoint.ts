import type { GraphQLRequest } from '../../types/graphql';

// path segments that are ids (numbers, UUIDs, long hex, long tokens with digits) become :id,
// so /users/42 and /users/43 count as the same endpoint
const ID =
  /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|(?=[\w-]*\d)[\w-]{20,})$/i;

function endpointUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname.replace(/[^/]+/g, (s) => (ID.test(s) ? ':id' : s));
  } catch {
    return url.split(/[?#]/)[0]!;
  }
}

export interface Endpoint {
  key: string; // readable and stable: what Hide stores in settings
  label: string; // short name for lists
}

// requests are immutable (a change replaces the object), so this is computed once per request
const cache = new WeakMap<GraphQLRequest, Endpoint>();

/** "The same kind of call": a GraphQL operation (by name) at its endpoint, or a method on a REST path. */
export function endpointOf(r: GraphQLRequest): Endpoint {
  let e = cache.get(r);
  if (!e) {
    const url = endpointUrl(r.url);
    if (r.kind) {
      const key = `${r.method} ${url}`;
      e = { key, label: `${r.method} ${url.replace(/^\w+:\/\//, '')}` };
    } else {
      const names = r.operations.map((o) => o.name).join(' + ');
      e = { key: `${names} @ ${url}`, label: names };
    }
    cache.set(r, e);
  }
  return e;
}
