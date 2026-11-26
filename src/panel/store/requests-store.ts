import type { GraphQLRequest, ResponseState } from '../../types/graphql';
import type { CaptureSink } from '../../network/capture';

const NOTIFY_MS = 50; // coalesce bursts (e.g. 500 requests on load) into a few renders
export const BODY_BUDGET = 100 * 1048576; // response text kept in memory, newest first
const DROPPED: ResponseState = {
  state: 'skipped',
  message:
    'This response was dropped to keep memory low: GraphQL Lens keeps the newest 100 MB of responses. Open it in the Network panel.',
};

/** Keep bodies newest-first until the budget is spent; older requests keep their row but lose the body. */
export function dropOldBodies(list: GraphQLRequest[], budget = BODY_BUDGET): GraphQLRequest[] {
  let used = 0;
  let out: GraphQLRequest[] | undefined;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i]!;
    if (r.response.state !== 'loaded') continue;
    const first = used === 0; // the newest body always stays, whatever its size
    used += r.response.body.length || 1;
    if (first || used <= budget) continue;
    out ??= list.slice();
    out[i] = { ...r, response: DROPPED };
  }
  return out ?? list;
}

/**
 * Framework-free store for captured requests. Bounded by maxRequests (oldest dropped first) and by
 * BODY_BUDGET of response text, so a long session can't grow memory without limit. React reads it
 * via useSyncExternalStore.
 */
export class RequestStore implements CaptureSink {
  private requests: GraphQLRequest[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  maxRequests = 500;
  preserveLog = false;
  onChange?: (requests: GraphQLRequest[]) => void;

  getSnapshot = (): GraphQLRequest[] => this.requests;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private commit(next: GraphQLRequest[]) {
    this.requests = dropOldBodies(
      next.length > this.maxRequests ? next.slice(next.length - this.maxRequests) : next,
    );
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      for (const l of this.listeners) l();
      this.onChange?.(this.requests);
    }, NOTIFY_MS);
  }

  upsert(req: GraphQLRequest) {
    const i = this.requests.findIndex((r) => r.id === req.id);
    if (i === -1) return this.commit([...this.requests, req]);
    const next = this.requests.slice();
    next[i] = req;
    this.commit(next);
  }

  patch(id: string, patch: Partial<GraphQLRequest>) {
    const i = this.requests.findIndex((r) => r.id === id);
    if (i === -1) return; // already evicted or cleared
    const next = this.requests.slice();
    next[i] = { ...next[i]!, ...patch };
    this.commit(next);
  }

  remove(ids: Set<string>) {
    this.commit(this.requests.filter((r) => !ids.has(r.id)));
  }

  replaceAll(requests: GraphQLRequest[]) {
    this.commit(requests);
  }

  clear() {
    this.commit([]);
  }

  navigated() {
    if (!this.preserveLog) this.clear();
  }

  setMax(max: number) {
    this.maxRequests = max;
    this.commit(this.requests);
  }
}
