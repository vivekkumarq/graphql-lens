import type { GraphQLRequest } from '../types/graphql';
import { copyableHeaders, type SnippetOptions } from './curl';
import { APP_VERSION } from '../shared/constants';

const isJson = (s: string) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

/** Postman collection v2.1 (File → Import). Single GraphQL operations use Postman's GraphQL body mode. */
export function toPostman(requests: GraphQLRequest[], opts: SnippetOptions) {
  return {
    info: {
      name: `GraphQL Lens export ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      description: `Exported by GraphQL Lens ${APP_VERSION}`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: requests
      .filter((r) => r.transport !== 'websocket')
      .map((r) => {
        const op = r.operations[0];
        const graphql = !r.kind && !r.isBatch && r.method === 'POST' && op?.query;
        let path = r.url;
        try {
          path = new URL(r.url).pathname;
        } catch {
          /* keep the URL */
        }
        return {
          name: r.kind ? `${r.method} ${path}` : r.operations.map((o) => o.name).join(' + '),
          request: {
            method: r.method,
            header: copyableHeaders(r.requestHeaders, opts).map((h) => ({ key: h.name, value: h.value })),
            url: r.url,
            ...(graphql
              ? {
                  body: {
                    mode: 'graphql',
                    graphql: { query: op.query, variables: JSON.stringify(op.variables ?? {}, null, 2) },
                  },
                }
              : r.requestBody
                ? {
                    body: {
                      mode: 'raw',
                      raw: r.requestBody,
                      options: { raw: { language: isJson(r.requestBody) ? 'json' : 'text' } },
                    },
                  }
                : {}),
          },
        };
      }),
  };
}
