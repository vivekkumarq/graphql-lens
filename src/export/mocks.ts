import type { GraphQLRequest } from '../types/graphql';
import { headerValue } from '../network/headers';
import { APP_VERSION } from '../shared/constants';

export type MockTarget = 'playwright' | 'msw' | 'cypress';

export interface Mock {
  method: string;
  url: string;
  operation: string | null; // GraphQL operation name(s), comma-joined; null for REST
  variables: string | null; // JSON of a single operation's variables
  status: number;
  contentType: string;
  body: string;
}

/** Captured responses as mocks, one per distinct call; a later capture of the same call wins. */
export function toMocks(requests: GraphQLRequest[]): Mock[] {
  const byCall = new Map<string, Mock>();
  for (const r of requests) {
    if (r.response.state !== 'loaded' || r.transport === 'websocket' || r.status < 200) continue;
    const graphql = !r.kind;
    const mock: Mock = {
      method: r.method,
      url: r.url,
      operation: graphql ? r.operations.map((o) => o.operationName ?? '').join(',') : null,
      variables: graphql && !r.isBatch ? JSON.stringify(r.operations[0]?.variables ?? null) : null,
      status: r.status,
      contentType: headerValue(r.responseHeaders, 'content-type') ?? (r.mimeType || 'application/json'),
      body: r.response.body,
    };
    const key = graphql
      ? `${mock.method} ${mock.url.split('?')[0]} ${mock.operation} ${mock.variables}`
      : `${mock.method} ${mock.url}`;
    byCall.set(key, mock);
  }
  return [...byCall.values()];
}

// Shared by every target. Plain JavaScript, so the file runs as .js or .ts (with allowJs) unchanged.
const MATCHER = `
const path = (url) => url.split(/[?#]/)[0];

// The GraphQL operations in a request body (POST) or query string (GET), or null if it has none.
function operationsOf(url, body) {
  let payload;
  try {
    payload = body ? JSON.parse(body) : Object.fromEntries(new URL(url).searchParams);
  } catch {
    return null;
  }
  const list = Array.isArray(payload) ? payload : [payload];
  if (!list.every((p) => p && typeof p === 'object' && (p.query || p.operationName || p.extensions))) return null;
  return list.map((p) => {
    let variables = p.variables ?? null;
    if (typeof variables === 'string') {
      try {
        variables = JSON.parse(variables);
      } catch {
        /* keep the string */
      }
    }
    const name = p.operationName || /\\b(?:query|mutation|subscription)\\s+(\\w+)/.exec(p.query ?? '')?.[1] || '';
    return { name, variables: JSON.stringify(variables) };
  });
}

// GraphQL: same endpoint and operation name, preferring the same variables. REST: same method and URL.
function findMock(method, url, body) {
  const ops = operationsOf(url, body);
  let fallback;
  for (const m of mocks) {
    if (m.method !== method) continue;
    if (m.operation === null) {
      if (m.url === url) return m;
      continue;
    }
    if (!ops || path(m.url) !== path(url) || ops.map((o) => o.name).join(',') !== m.operation) continue;
    if (ops.length > 1 || ops[0].variables === m.variables) return m;
    fallback ??= m;
  }
  return fallback;
}
`;

const GLUE: Record<MockTarget, { usage: string; code: string }> = {
  playwright: {
    usage: `Playwright: import { mockApi } from './this-file.js' and call await mockApi(page) before page.goto().`,
    code: `
export async function mockApi(page) {
  await page.route('**/*', (route) => {
    const request = route.request();
    const m = findMock(request.method(), request.url(), request.postData());
    if (!m) return route.fallback();
    const origin = request.headers()['origin'];
    return route.fulfill({
      status: m.status,
      headers: {
        'content-type': m.contentType,
        ...(origin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {}),
      },
      body: m.body,
    });
  });
}
`,
  },
  msw: {
    usage: `MSW 2: import { handlers } from './this-file.js' and pass them to setupWorker(...handlers) or setupServer(...handlers).`,
    code: `
import { http, HttpResponse } from 'msw';

export const handlers = [
  http.all('*', async ({ request }) => {
    const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.clone().text();
    const m = findMock(request.method, request.url, body);
    if (!m) return undefined; // not mocked: goes to the network
    return new HttpResponse(m.body === '' ? null : m.body, {
      status: m.status,
      headers: { 'content-type': m.contentType },
    });
  }),
];
`,
  },
  cypress: {
    usage: `Cypress: import { mockApi } from './this-file.js' and call mockApi() in beforeEach(), before cy.visit().`,
    code: `
export function mockApi() {
  cy.intercept({ url: /.*/ }, (req) => {
    const body =
      req.body === undefined || req.body === null || req.body === ''
        ? null
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body);
    const m = findMock(req.method, req.url, body);
    if (m) req.reply({ statusCode: m.status, headers: { 'content-type': m.contentType }, body: m.body });
  });
}
`,
  },
};

/** A ready-to-use module that serves the captured responses in tests; unmatched requests go to the network. */
export function mockModule(requests: GraphQLRequest[], target: MockTarget): { code: string; count: number } {
  const mocks = toMocks(requests);
  const code = `// Generated by GraphQL Lens ${APP_VERSION}: ${mocks.length} captured response(s) as test mocks.
// ${GLUE[target].usage}
// GraphQL calls match on endpoint + operation name (same variables preferred); REST calls on method + URL.
// Requests with no mock are not touched.
${target === 'msw' ? GLUE.msw.code : ''}
const mocks = ${JSON.stringify(mocks, null, 2)};
${MATCHER}${target === 'msw' ? '' : GLUE[target].code}`;
  return { code, count: mocks.length };
}
