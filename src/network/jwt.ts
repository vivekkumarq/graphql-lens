import type { Header } from '../types/graphql';

export interface HeaderJwt {
  header: string; // the request header it was sent in
  alg?: string;
  claims: Record<string, unknown>;
}

// three base64url parts; the header is a JSON object, so it starts with "eyJ" ('{"')
const JWT = /^eyJ[\w-]*\.[\w-]+\.[\w-]*$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function base64UrlJson(part: string): unknown {
  const b = atob(
    part
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(part.length / 4) * 4, '='),
  );
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
}

/** Header and claims of a JWT. The signature is not checked: this is for reading, not trusting. */
export function decodeJwt(token: string): { alg?: string; claims: Record<string, unknown> } | undefined {
  if (!JWT.test(token)) return undefined;
  try {
    const [head, body] = token.split('.');
    const h = base64UrlJson(head!);
    const claims = base64UrlJson(body!);
    if (!isObject(h) || !isObject(claims)) return undefined;
    return { alg: typeof h.alg === 'string' ? h.alg : undefined, claims };
  } catch {
    return undefined;
  }
}

/** Every request header whose value is a JWT, with or without a scheme such as "Bearer". */
export const headerJwts = (headers: Header[]): HeaderJwt[] =>
  headers.flatMap((h) => {
    const jwt = decodeJwt(h.value.trim().replace(/^[A-Za-z][\w-]*\s+(?=\S)/, ''));
    return jwt ? [{ header: h.name, ...jwt }] : [];
  });

/** A NumericDate claim (seconds) as epoch ms. */
export const claimTime = (claims: Record<string, unknown>, name: 'exp' | 'iat' | 'nbf') =>
  typeof claims[name] === 'number' ? (claims[name] as number) * 1000 : undefined;

/** "12 min", "3 h", "2 days" */
export function span(ms: number): string {
  const s = Math.abs(ms) / 1000;
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} days`;
}

/** True when the token had already expired at `at` (epoch ms), e.g. when the request was sent. */
export const expiredAt = (jwt: HeaderJwt, at: number): boolean => {
  const exp = claimTime(jwt.claims, 'exp');
  return exp !== undefined && exp <= at;
};
