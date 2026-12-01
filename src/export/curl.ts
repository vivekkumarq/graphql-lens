import type { GraphQLRequest, Header } from '../types/graphql';
import { isSensitiveHeader, isTransportHeader, REDACTED } from '../network/headers';

export interface SnippetOptions {
  includeCredentials: boolean;
}

/** POSIX shell single-quoting: close, escaped quote, reopen. */
export const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

export function copyableHeaders(headers: Header[], { includeCredentials }: SnippetOptions): Header[] {
  return headers
    .filter((h) => !isTransportHeader(h.name))
    .map((h) => (!includeCredentials && isSensitiveHeader(h.name) ? { name: h.name, value: REDACTED } : h));
}

export const hasCredentials = (req: GraphQLRequest): boolean =>
  req.requestHeaders.some((h) => isSensitiveHeader(h.name));

export function toCurl(req: GraphQLRequest, opts: SnippetOptions): string {
  const lines = [`curl ${shellQuote(req.url)}`];
  if (req.method !== 'GET' && !(req.method === 'POST' && req.requestBody)) lines.push(`-X ${req.method}`);
  for (const h of copyableHeaders(req.requestHeaders, opts))
    lines.push(`-H ${shellQuote(`${h.name}: ${h.value}`)}`);
  if (req.requestBody) lines.push(`--data-raw ${shellQuote(req.requestBody)}`);
  if (req.requestHeaders.some((h) => h.name.toLowerCase() === 'accept-encoding')) lines.push('--compressed');
  return lines.join(' \\\n  ');
}

export function toFetch(req: GraphQLRequest, opts: SnippetOptions): string {
  const headers = Object.fromEntries(copyableHeaders(req.requestHeaders, opts).map((h) => [h.name, h.value]));
  const init: Record<string, unknown> = { method: req.method, headers };
  if (req.requestBody) init.body = req.requestBody;
  return `await fetch(${JSON.stringify(req.url)}, ${JSON.stringify(init, null, 2)});`;
}

const headerObject = (req: GraphQLRequest, opts: SnippetOptions) =>
  Object.fromEntries(copyableHeaders(req.requestHeaders, opts).map((h) => [h.name, h.value]));

/** Python `requests`. JSON string literals are valid Python string literals, and a dict of strings is valid JSON. */
export function toPython(req: GraphQLRequest, opts: SnippetOptions): string {
  const lines = [
    'import requests',
    '',
    'response = requests.request(',
    `    ${JSON.stringify(req.method)},`,
    `    ${JSON.stringify(req.url)},`,
    `    headers=${JSON.stringify(headerObject(req, opts), null, 4).replace(/\n/g, '\n    ')},`,
  ];
  // bytes, not str: requests would encode a str body as Latin-1 and fail on other characters
  if (req.requestBody) lines.push(`    data=${JSON.stringify(req.requestBody)}.encode(),`);
  lines.push(')', 'print(response.status_code)', 'print(response.text)');
  return lines.join('\n');
}

/** axios, with a JSON body passed as an object so it stays readable. */
export function toAxios(req: GraphQLRequest, opts: SnippetOptions): string {
  const config: Record<string, unknown> = {
    method: req.method.toLowerCase(),
    url: req.url,
    headers: headerObject(req, opts),
  };
  if (req.requestBody) {
    let data: unknown = req.requestBody;
    try {
      const parsed: unknown = JSON.parse(req.requestBody);
      if (typeof parsed === 'object' && parsed !== null) data = parsed; // a JSON string or number stays raw
    } catch {
      /* not JSON: send as is */
    }
    config.data = data;
  }
  return `import axios from 'axios';\n\nconst response = await axios(${JSON.stringify(config, null, 2)});\nconsole.log(response.data);`;
}
