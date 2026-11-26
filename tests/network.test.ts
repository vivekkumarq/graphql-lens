import { describe, expect, it, vi } from 'vitest';
import { normalizeEntry } from '../src/network/normalizer';
import { websocketRequests, type WsTracker } from '../src/network/websocket';
import { parseWebSocketMessages, type WsMessage } from '../src/graphql/subscription-parser';
import { responseStateFor, skipReason, startCapture } from '../src/network/capture';
import { entry, post } from './helpers';

describe('normalizeEntry', () => {
  it('builds the internal model', () => {
    const r = normalizeEntry(post({ query: 'query GetUsers { users { id } }' }), 'r1');
    expect(r).toMatchObject({
      id: 'r1',
      method: 'POST',
      status: 200,
      statusText: 'OK',
      transport: 'http',
      duration: 143.4,
      size: 512,
      isBatch: false,
      timestamp: Date.parse('2026-10-30T10:00:00.000Z'),
      response: { state: 'pending' },
      timings: { blocked: 1, send: 0.2, wait: 140, receive: 2.2 },
    });
    expect(r?.timings?.dns).toBeUndefined(); // -1 means "not applicable"
    expect(r?.operations[0]).toMatchObject({ name: 'GetUsers', operationType: 'query' });
  });

  it.each([
    [400, 'Bad Request'],
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [404, 'Not Found'],
    [500, 'Internal Server Error'],
    [0, 'Failed'],
  ])('keeps HTTP %i as "%s"', (status, text) => {
    const e = entry({ method: 'POST', text: '{"query":"{ a }"}', status });
    expect(normalizeEntry(e, 'x')).toMatchObject({ status, statusText: text });
  });

  it('marks batches and streaming transports', () => {
    expect(normalizeEntry(post([{ query: '{ a }' }, { query: '{ b }' }]), 'b')?.isBatch).toBe(true);
    const sse = entry({
      method: 'POST',
      text: '{"query":"subscription { a }"}',
      responseType: 'text/event-stream',
    });
    expect(normalizeEntry(sse, 's')?.transport).toBe('sse');
  });

  it('returns null for non-GraphQL traffic unless REST capture is on', () => {
    expect(normalizeEntry(post({ hello: 'world' }), 'n')).toBeNull();
    const fetchCall = {
      ...post({ query: 'shoes' }, { url: 'https://shop.test/api/search?q=1' }),
      _resourceType: 'fetch',
    };
    expect(normalizeEntry(fetchCall, 'r', true)).toMatchObject({
      kind: 'rest',
      method: 'POST',
      isBatch: false,
      operations: [{ index: 0, name: '/api/search' }],
    });
    // scripts, images and documents are never API calls
    expect(normalizeEntry({ ...fetchCall, _resourceType: 'script' }, 's', true)).toBeNull();
    // HARs from other browsers have no _resourceType: a JSON response counts
    expect(normalizeEntry(entry({ url: 'https://shop.test/api/items' }), 'h', true)?.kind).toBe('rest');
    expect(
      normalizeEntry(entry({ url: 'https://shop.test/', responseType: 'text/html' }), 'x', true),
    ).toBeNull();
    // GraphQL still wins when REST capture is on
    expect(
      normalizeEntry({ ...post({ query: '{ a }' }), _resourceType: 'fetch' }, 'g', true)?.kind,
    ).toBeUndefined();
  });
});

describe('responseStateFor', () => {
  it('summarises and enforces the size limit', async () => {
    const ok = await responseStateFor('{"errors":[{"message":"x"}]}', 'application/json', 1000);
    expect(ok).toMatchObject({ state: 'loaded', truncated: false, summary: { errorCount: 1 } });
    const big = await responseStateFor('x'.repeat(2000), 'application/json', 1000);
    expect(big).toMatchObject({ state: 'loaded', truncated: true });
    // an "errors" key in a REST body is data, not GraphQL errors
    const rest = await responseStateFor('{"errors":[{"message":"x"}]}', 'application/json', 1000, true);
    expect(rest).toMatchObject({ summary: { errorCount: 0 } });
  });
});

const msg = (type: 'send' | 'receive', data: unknown, time = 1): WsMessage => ({
  type,
  time,
  opcode: 1,
  data: JSON.stringify(data),
});

describe('GraphQL over WebSocket', () => {
  const transportWs: WsMessage[] = [
    msg('send', { type: 'connection_init' }),
    msg('receive', { type: 'connection_ack' }),
    msg('send', { id: '1', type: 'subscribe', payload: { query: 'subscription OnTick { tick }' } }, 1),
    msg('receive', { id: '1', type: 'next', payload: { data: { tick: 1 } } }, 2),
    msg('receive', { id: '1', type: 'next', payload: { data: { tick: 2 } } }, 3),
    { type: 'receive', time: 3, opcode: 1, data: 'not json' },
    msg('receive', { id: '1', type: 'complete' }, 4),
  ];

  it('groups graphql-transport-ws messages into subscriptions', () => {
    const [sub] = parseWebSocketMessages(transportWs);
    expect(sub).toMatchObject({
      id: '1',
      protocol: 'graphql-transport-ws',
      completed: true,
      startTime: 1000,
    });
    expect(sub?.events.map((e) => e.type)).toEqual(['next', 'next', 'complete']);
  });

  it('supports legacy subscriptions-transport-ws', () => {
    const [sub] = parseWebSocketMessages([
      msg('send', { id: 7, type: 'start', payload: { query: 'subscription { a }' } }),
      msg('receive', { id: 7, type: 'data', payload: { data: { a: 1 } } }),
      msg('receive', { id: 7, type: 'error', payload: [{ message: 'denied' }] }),
    ]);
    expect(sub).toMatchObject({ id: '7', protocol: 'subscriptions-transport-ws', completed: true });
  });

  it('waits for a real start time, then updates the row when the handshake completes', () => {
    const tracker: WsTracker = new Map();
    let n = 0;
    const id = () => `w${++n}`;
    const base = entry({ url: 'wss://chat.example.com/', status: 0 });
    // just created: Chrome reports a placeholder start time
    expect(websocketRequests({ ...base, startedDateTime: '1969-12-31T23:59:59.000Z' }, tracker, id)).toEqual(
      [],
    );
    const [pending] = websocketRequests(base, tracker, id);
    expect(pending).toMatchObject({ kind: 'ws', status: 0 });
    const done = { ...base, response: { ...base.response, status: 101 } };
    const [open] = websocketRequests(done, tracker, id);
    expect(open).toMatchObject({ id: pending?.id, status: 101 });
    expect(websocketRequests(done, tracker, id)).toEqual([]);
    expect(tracker.size).toBe(1); // one socket, one row
  });

  it('turns subscriptions into requests and only re-emits changed ones', () => {
    const tracker: WsTracker = new Map();
    let n = 0;
    const e = {
      ...entry({ url: 'wss://api.example.com/graphql', status: 101 }),
      _webSocketMessages: transportWs.slice(0, 4),
    };
    const [conn, first] = websocketRequests(e, tracker, () => `w${++n}`);
    // the socket itself, with every frame
    expect(conn).toMatchObject({ kind: 'ws', status: 101, operations: [{ name: '/graphql' }] });
    expect(conn?.frames).toHaveLength(4);
    expect(first).toMatchObject({
      transport: 'websocket',
      method: 'WS',
      status: 101,
      operations: [{ name: 'OnTick', operationType: 'subscription' }],
    });
    expect(websocketRequests(e, tracker, () => `w${++n}`)).toHaveLength(0);
    const [conn2, again] = websocketRequests(
      { ...e, _webSocketMessages: transportWs },
      tracker,
      () => `w${++n}`,
    );
    expect(conn2?.id).toBe(conn?.id);
    expect(conn2?.frames).toHaveLength(transportWs.length);
    expect(again?.id).toBe(first?.id);
    expect(again?.events).toHaveLength(3);
  });
});

describe('WebSocket HAR round-trip', () => {
  it('exports subscription frames so they can be imported again', async () => {
    const { toHar, harEntries } = await import('../src/export/har');
    const messages: WsMessage[] = [
      msg('send', { id: '9', type: 'subscribe', payload: { query: 'subscription OnTick { tick }' } }, 1),
      msg('receive', { id: '9', type: 'next', payload: { data: { tick: 1 } } }, 2),
      msg('receive', { id: '9', type: 'complete' }, 3),
    ];
    const e = { ...entry({ url: 'wss://x.dev/graphql', status: 101 }), _webSocketMessages: messages };
    const reqs = websocketRequests(e, new Map(), () => `w${Math.random()}`);
    const roundTrip = (rs: typeof reqs) =>
      harEntries(JSON.parse(JSON.stringify(toHar(rs, { includeCredentials: false })))).flatMap((x) =>
        websocketRequests(x, new Map(), () => `i${Math.random()}`),
      );
    // socket + subscription export as one HAR entry and come back as the same two rows
    const back = roundTrip(reqs);
    expect(back.map((r) => r.kind ?? 'graphql')).toEqual(['ws', 'graphql']);
    expect(back[0]?.frames).toHaveLength(3);
    expect(back[1]?.operations[0]?.name).toBe('OnTick');
    expect(back[1]?.events?.map((x) => x.type)).toEqual(['next', 'complete']);
    // a subscription exported on its own still round-trips
    const alone = roundTrip([reqs[1]!]);
    expect(alone.find((r) => !r.kind)?.events?.map((x) => x.type)).toEqual(['next', 'complete']);
  });
});

describe('WebSocket polling', () => {
  it('never polls getHAR outside the WS view, and every 2 s inside it', () => {
    vi.useFakeTimers();
    let calls = 0;
    const events = { addListener() {}, removeListener() {} };
    vi.stubGlobal('chrome', {
      devtools: {
        network: {
          getHAR: (cb: (log: { entries: [] }) => void) => (calls++, cb({ entries: [] })),
          onRequestFinished: events,
          onNavigated: events,
        },
      },
    });
    let watching = false;
    const stop = startCapture(
      { upsert() {}, patch() {}, navigated() {} },
      {
        isRecording: () => true,
        maxResponseBytes: () => 1e6,
        captureWebSockets: () => true,
        captureRest: () => true,
        isPanelVisible: () => true,
        isWatchingSockets: () => watching,
      },
    );
    const during = (ms: number) => {
      calls = 0;
      vi.advanceTimersByTime(ms);
      return calls;
    };
    try {
      expect(during(60_000)).toBe(0); // REST + GQL only: getHAR (which stalls DevTools) is never called
      watching = true;
      expect(during(20_000)).toBeGreaterThanOrEqual(9); // WS view open: about every 2 s
      watching = false;
      expect(during(20_000)).toBe(0);
    } finally {
      stop();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('keeping DevTools light', () => {
  const rest = (type: string) =>
    normalizeEntry(
      { ...entry({ url: 'https://x.test/file', responseType: type }), _resourceType: 'fetch' },
      'r',
      true,
    );

  it('does not list images, media segments or fonts fetched by script as REST calls', () => {
    expect(rest('application/json')?.kind).toBe('rest');
    for (const t of ['image/png', 'video/mp2t', 'audio/mpeg', 'font/woff2', 'application/vnd.apple.mpegurl'])
      expect(rest(t)).toBeNull();
  });

  it('skips binary REST bodies and any body over the size limit, without fetching it', () => {
    const r = rest('application/octet-stream')!;
    expect(skipReason(r, 'application/octet-stream', 10, 1e6)).toMatch(/Binary response/);
    expect(skipReason(r, 'application/json; charset=utf-8', 10, 1e6)).toBeUndefined();
    expect(skipReason(r, 'text/plain', 10, 1e6)).toBeUndefined();
    expect(skipReason(r, '', 10, 1e6)).toBeUndefined(); // unknown type: try it
    expect(skipReason(r, 'application/json', 5e6, 1e6)).toMatch(/over the 1\.0 MB limit/);
    const gql = normalizeEntry(post({ query: '{ a }' }), 'g')!;
    expect(skipReason(gql, 'application/octet-stream', 10, 1e6)).toBeUndefined(); // GraphQL is always read
  });
});
