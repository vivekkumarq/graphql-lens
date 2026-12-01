import { describe, expect, it } from 'vitest';
import { decodeJwt, expiredAt, headerJwts, span } from '../src/network/jwt';
import { normalizeEntry } from '../src/network/normalizer';
import { endpointOf } from '../src/panel/utils/endpoint';
import { findRepeats, operationStats, searchTextFor } from '../src/panel/utils/insights';
import { filterRequests } from '../src/panel/utils/filter';
import { toAxios, toPython } from '../src/export/curl';
import { toPostman } from '../src/export/postman';
import { mockModule, toMocks } from '../src/export/mocks';
import { sanitizeSettings } from '../src/storage/settings';
import type { GraphQLRequest } from '../src/types/graphql';
import { entry, json, post } from './helpers';

const b64 = (o: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
    .replace(/=+$/, '')
    .replace(/[+]/g, '-')
    .replace(/[/]/g, '_');
const jwt = (claims: object) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.c2ln`;

let n = 0;
function gql(
  body: unknown,
  o: { response?: string; at?: number; headers?: { name: string; value: string }[] } = {},
) {
  const r = normalizeEntry(post(body, { headers: o.headers ?? [json] }), `g${n++}`)!;
  return finish(r, o);
}
function rest(
  method: string,
  url: string,
  o: { response?: string; at?: number; text?: string; status?: number } = {},
) {
  const r = normalizeEntry(entry({ method, url, text: o.text, status: o.status }), `r${n++}`, true)!;
  return finish(r, o);
}
function finish(r: GraphQLRequest, o: { response?: string; at?: number }): GraphQLRequest {
  return {
    ...r,
    timestamp: o.at ?? r.timestamp,
    response:
      o.response === undefined
        ? r.response
        : {
            state: 'loaded',
            body: o.response,
            truncated: false,
            summary: { kind: 'json', errorCount: o.response.includes('"errors"') ? 1 : 0, partCount: 1 },
          },
  };
}

describe('JWT', () => {
  it('decodes header and claims, including UTF-8', () => {
    const d = decodeJwt(jwt({ sub: '42', name: 'Zoë 名前', exp: 2000000000 }));
    expect(d?.alg).toBe('HS256');
    expect(d?.claims).toMatchObject({ sub: '42', name: 'Zoë 名前', exp: 2000000000 });
  });
  it('ignores values that are not JWTs', () => {
    for (const v of [
      'demo-secret-token',
      'a.b.c',
      'eyJ.eyJ',
      `${b64([1])}.${b64([2])}.x`,
      'eyJhbGciOi.payload.sig',
    ])
      expect(decodeJwt(v)).toBeUndefined();
  });
  it('finds JWTs in any request header, with or without a scheme', () => {
    const token = jwt({ sub: 'u' });
    const found = headerJwts([
      { name: 'Authorization', value: `Bearer ${token}` },
      { name: 'x-id-token', value: token },
      { name: 'Cookie', value: 'sid=abc' },
    ]);
    expect(found.map((j) => j.header)).toEqual(['Authorization', 'x-id-token']);
  });
  it('tells whether a token had expired when the request was sent', () => {
    const [j] = headerJwts([{ name: 'Authorization', value: `Bearer ${jwt({ exp: 1000 })}` }]);
    expect(expiredAt(j!, 999_000)).toBe(false);
    expect(expiredAt(j!, 1_000_000)).toBe(true);
    expect(expiredAt(headerJwts([{ name: 'a', value: jwt({}) }])[0]!, Date.now())).toBe(false); // no exp
  });
  it('formats spans', () => {
    expect([span(5000), span(-12 * 60000), span(3 * 3600000), span(3 * 86400000)]).toEqual([
      '5 s',
      '12 min',
      '3 h',
      '3 days',
    ]);
  });
});

describe('endpoints, hiding and stats', () => {
  it('groups REST paths with ids, and GraphQL by operation', () => {
    const a = rest('GET', 'https://api.x.com/users/42/posts?page=2');
    const b = rest('GET', 'https://api.x.com/users/43/posts');
    const c = rest('GET', 'https://api.x.com/users/9f8e7d6c-1a2b-4c3d-8e9f-001122334455/posts');
    const d = rest('POST', 'https://api.x.com/users/42/posts');
    const named = rest('GET', 'https://api.x.com/getNotificationPreferences');
    expect(endpointOf(a).key).toBe('GET https://api.x.com/users/:id/posts');
    expect(endpointOf(b).key).toBe(endpointOf(a).key);
    expect(endpointOf(c).key).toBe(endpointOf(a).key);
    expect(endpointOf(d).key).not.toBe(endpointOf(a).key);
    expect(endpointOf(named).key).toBe('GET https://api.x.com/getNotificationPreferences');
    expect(endpointOf(a).label).toBe('GET api.x.com/users/:id/posts');
    const q = gql({ query: 'query GetUser { u }' });
    expect(endpointOf(q)).toEqual({ key: 'GetUser @ https://api.example.com/graphql', label: 'GetUser' });
  });

  it('filters hidden endpoints out, and settings keep the list sane', () => {
    const track = rest('POST', 'https://x.com/track/1');
    const keep = rest('GET', 'https://x.com/items');
    const q = gql({ query: 'query Poll { p }' });
    const hidden = new Set([endpointOf(track).key, endpointOf(q).key]);
    expect(filterRequests([track, keep, q], { text: '', type: 'all', status: 'all', hidden })).toEqual([
      keep,
    ]);
    expect(sanitizeSettings({ hidden: ['a', 'a', 3, 'b'] }).hidden).toEqual(['a', 'b']);
    expect(sanitizeSettings({ hidden: 'nope' }).hidden).toEqual([]);
  });

  it('flags identical requests sent within 2 s of each other', () => {
    const body = { query: 'query Me { me }' };
    const runs = [
      gql(body, { at: 0 }),
      gql(body, { at: 900 }),
      gql(body, { at: 2500 }), // 1.6 s after the previous one: same run
      gql(body, { at: 9000 }), // alone
      gql({ ...body, variables: { x: 1 } }, { at: 100 }), // different body
      rest('GET', 'https://x.com/a', { at: 0 }),
      rest('GET', 'https://x.com/a', { at: 50 }),
    ];
    const rep = findRepeats(runs);
    expect(runs.map((r) => rep.get(r.id) ?? 0)).toEqual([3, 3, 3, 0, 0, 2, 2]);
  });

  it('counts calls, errors, time and size per operation', () => {
    const a1 = { ...gql({ query: 'query A { a }' }, { response: '{"data":{}}' }), duration: 100, size: 10 };
    const a2 = {
      ...gql({ query: 'query A { a }' }, { response: '{"errors":[{}]}' }),
      duration: 300,
      size: 30,
    };
    const r = rest('GET', 'https://x.com/users/7?q=1', { status: 500 });
    const [sa, sr] = operationStats([a1, a2, r]);
    expect(sa).toMatchObject({ label: 'A', calls: 2, errors: 1, total: 400, max: 300, bytes: 40 });
    expect(sr).toMatchObject({ calls: 1, errors: 1 });
    expect(searchTextFor(sa!)).toBe('A');
    expect(searchTextFor(sr!)).toBe('/users/'); // finds every /users/:id call
  });
});

describe('Python and axios snippets', () => {
  const r = gql(
    { query: 'query Q { é }', variables: { s: 'it\'s "quoted"\n' } },
    { headers: [json, { name: 'Authorization', value: 'Bearer secret' }] },
  );
  it('Python sends the exact body as UTF-8 bytes and redacts credentials', () => {
    const py = toPython(r, { includeCredentials: false });
    expect(py).toContain('requests.request(\n    "POST",\n    "https://api.example.com/graphql",');
    expect(py).toContain('"Authorization": "[redacted]"');
    expect(py).not.toContain('secret');
    const literal = /data=(".*")\.encode\(\)/.exec(py)![1]!;
    expect(JSON.parse(literal)).toBe(r.requestBody); // a JSON string literal is a Python string literal
  });
  it('axios passes JSON bodies as objects, other bodies as text', () => {
    const js = toAxios(r, { includeCredentials: true });
    const config = JSON.parse(js.slice(js.indexOf('axios(') + 6, js.indexOf(');\nconsole')));
    expect(config).toMatchObject({ method: 'post', data: { query: 'query Q { é }' } });
    expect(config.headers.Authorization).toBe('Bearer secret');
    const text = rest('POST', 'https://x.com/a', { text: '"just a string"' });
    expect(toAxios(text, { includeCredentials: false })).toContain('"data": "\\"just a string\\""');
  });
});

describe('Postman collection', () => {
  it('uses GraphQL mode for single operations and raw bodies otherwise', () => {
    const one = gql({ query: 'query A($id: ID) { a(id: $id) }', variables: { id: '1' } });
    const batch = gql([{ query: '{ a }' }, { query: '{ b }' }]);
    const r = rest('POST', 'https://x.com/api/save', { text: '{"x":1}' });
    const col = toPostman([one, batch, r], { includeCredentials: false });
    expect(col.info.schema).toContain('v2.1.0');
    const [a, b, c] = col.item as { name: string; request: { body?: Record<string, unknown> } }[];
    expect(a!.name).toBe('A');
    expect(a!.request.body).toMatchObject({ mode: 'graphql', graphql: { query: one.operations[0]!.query } });
    expect(JSON.parse((a!.request.body!.graphql as { variables: string }).variables)).toEqual({ id: '1' });
    expect(b!.request.body).toMatchObject({ mode: 'raw' });
    expect(c).toMatchObject({ name: 'POST /api/save', request: { body: { mode: 'raw', raw: '{"x":1}' } } });
  });
});

describe('test mocks', () => {
  const u1 = gql(
    { query: 'query GetUser($id: ID!) { user(id: $id) { name } }', variables: { id: '1' } },
    { response: '{"data":{"user":{"name":"One"}}}' },
  );
  const u2 = gql(
    { query: 'query GetUser($id: ID!) { user(id: $id) { name } }', variables: { id: '2' } },
    { response: '{"data":{"user":{"name":"Two"}}}' },
  );
  const items = rest('GET', 'https://x.com/api/items?page=1', { response: '[1,2]' });
  const empty = rest('DELETE', 'https://x.com/api/items/1', { response: '', status: 204 });
  const failed = gql({ query: 'query Lost { x }' }); // never loaded: no mock
  const all = [u1, u2, items, empty, failed];
  const body = (id: string) =>
    JSON.stringify({
      operationName: 'GetUser',
      query: 'query GetUser($id: ID!) { user(id: $id) { name } }',
      variables: { id },
    });

  it('keeps one mock per distinct call, the latest capture winning', () => {
    const again = {
      ...u1,
      id: 'again',
      response: { ...u1.response, body: '{"data":{"user":{"name":"Newer"}}}' },
    } as GraphQLRequest;
    const mocks = toMocks([...all, again]);
    expect(mocks).toHaveLength(4);
    expect(mocks[0]!.body).toContain('Newer');
  });

  it('Playwright: fulfils matching calls, prefers the same variables, lets others through', async () => {
    const { code, count } = mockModule(all, 'playwright');
    expect(count).toBe(4);
    const mockApi = new Function(
      `${code.replace('export async function', 'async function')}\nreturn mockApi;`,
    )();
    let handler: (route: unknown) => unknown = () => undefined;
    await mockApi({ route: (_: string, h: typeof handler) => void (handler = h) });
    const call = (method: string, url: string, post: string | null, origin?: string) => {
      let out: unknown = 'fallback';
      handler({
        request: () => ({
          method: () => method,
          url: () => url,
          postData: () => post,
          headers: () => (origin ? { origin } : {}),
        }),
        fulfill: (r: unknown) => void (out = r),
        fallback: () => undefined,
      });
      return out as { status: number; body: string; headers: Record<string, string> } | 'fallback';
    };
    const gqlUrl = 'https://api.example.com/graphql';
    expect(call('POST', gqlUrl, body('2'))).toMatchObject({
      status: 200,
      body: expect.stringContaining('Two'),
    });
    expect(call('POST', gqlUrl, body('1'), 'http://localhost:3000')).toMatchObject({
      body: expect.stringContaining('One'),
      headers: { 'access-control-allow-origin': 'http://localhost:3000' },
    });
    expect(call('POST', gqlUrl, body('99'))).toMatchObject({ body: expect.stringContaining('One') }); // same op, other vars
    expect(call('POST', gqlUrl, JSON.stringify({ query: 'query Other { x }' }))).toBe('fallback');
    expect(call('GET', 'https://x.com/api/items?page=1', null)).toMatchObject({ body: '[1,2]' });
    expect(call('GET', 'https://x.com/api/items?page=2', null)).toBe('fallback');
    expect(call('DELETE', 'https://x.com/api/items/1', null)).toMatchObject({ status: 204, body: '' });
  });

  it('MSW: returns a response for matches and nothing (passthrough) otherwise', async () => {
    const { code } = mockModule(all, 'msw');
    expect(code).toContain("import { http, HttpResponse } from 'msw';");
    class HttpResponse {
      constructor(
        public body: string | null,
        public init: { status: number },
      ) {}
    }
    const http = { all: (_: string, resolver: unknown) => resolver };
    const [resolve] = new Function(
      'http',
      'HttpResponse',
      `${code.replace(/^import .*$/m, '').replace('export const handlers', 'const handlers')}\nreturn handlers;`,
    )(http, HttpResponse) as ((a: { request: Request }) => Promise<HttpResponse | undefined>)[];
    const send = (url: string, init?: RequestInit) => resolve!({ request: new Request(url, init) });
    const hit = await send('https://api.example.com/graphql', { method: 'POST', body: body('2') });
    expect(hit?.body).toContain('Two');
    expect(await send('https://x.com/nothing')).toBeUndefined();
    const del = await send('https://x.com/api/items/1', { method: 'DELETE' });
    expect(del).toMatchObject({ body: null, init: { status: 204 } }); // a 204 must have no body
  });

  it('Cypress: replies to matches, including parsed JSON bodies', () => {
    const { code } = mockModule(all, 'cypress');
    let handler: (req: unknown) => void = () => undefined;
    const cy = { intercept: (_: unknown, h: typeof handler) => void (handler = h) };
    new Function('cy', `${code.replace('export function', 'function')}\nmockApi();`)(cy);
    const reply = (method: string, url: string, b: unknown) => {
      let out: unknown;
      handler({ method, url, body: b, reply: (r: unknown) => void (out = r) });
      return out as { statusCode: number; body: string } | undefined;
    };
    expect(reply('POST', 'https://api.example.com/graphql', JSON.parse(body('1')))?.body).toContain('One');
    expect(reply('GET', 'https://x.com/api/items?page=1', '')?.body).toBe('[1,2]');
    expect(reply('GET', 'https://x.com/other', '')).toBeUndefined();
  });
});
