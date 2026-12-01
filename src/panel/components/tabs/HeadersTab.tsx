import { useMemo, useState } from 'react';
import type { GraphQLRequest, Header } from '../../../types/graphql';
import type { Settings } from '../../../storage/settings';
import { isSensitiveHeader } from '../../../network/headers';
import { claimTime, expiredAt, headerJwts, span, type HeaderJwt } from '../../../network/jwt';
import { prettyJSON } from '../../../graphql/formatter';
import { Icon } from '../Icon';
import { CopyButton } from '../CopyButton';

function HeaderTable({ title, headers, reveal }: { title: string; headers: Header[]; reveal: boolean }) {
  const [shown, setShown] = useState<Set<string>>(new Set());
  const sorted = [...headers].sort((a, b) => a.name.localeCompare(b.name));
  const text = (h: Header) =>
    reveal || shown.has(h.name) || !isSensitiveHeader(h.name) ? h.value : '••••••••';
  return (
    <section className="kv">
      <h3>
        {title} <span className="muted">({headers.length})</span>
        <span className="spacer" />
        <CopyButton
          label={`Copy ${title.toLowerCase()}`}
          text={() =>
            sorted
              .map((h) => `${h.name}: ${isSensitiveHeader(h.name) && !reveal ? '[redacted]' : h.value}`)
              .join('\n')
          }
        />
      </h3>
      {headers.length === 0 ? (
        <p className="muted">None captured.</p>
      ) : (
        <table className="kv-table">
          <tbody>
            {sorted.map((h, i) => {
              const sensitive = isSensitiveHeader(h.name);
              const visible = reveal || shown.has(h.name);
              return (
                <tr key={`${h.name}-${i}`}>
                  <th scope="row">{h.name}</th>
                  <td className={`mono ${sensitive && !visible ? 'masked' : ''}`}>
                    {text(h)}
                    {sensitive && !reveal && (
                      <button
                        className="icon-btn inline"
                        aria-label={visible ? `Hide ${h.name}` : `Reveal ${h.name}`}
                        title={visible ? 'Hide value' : 'Reveal value'}
                        onClick={() => {
                          const next = new Set(shown);
                          if (visible) next.delete(h.name);
                          else next.add(h.name);
                          setShown(next);
                        }}
                      >
                        <Icon name={visible ? 'eyeOff' : 'eye'} size={12} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

const when = (ms: number) => new Date(ms).toLocaleString();

/** The claims of a JWT sent with the request: who it is for and whether it had expired. */
function JwtSection({ jwt, sentAt }: { jwt: HeaderJwt; sentAt: number }) {
  const exp = claimTime(jwt.claims, 'exp');
  const iat = claimTime(jwt.claims, 'iat');
  const [now] = useState(Date.now); // when the tab was opened
  const rows: [string, string][] = [];
  const text = (k: string) => {
    const v = jwt.claims[k];
    return v === undefined ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
  };
  for (const [k, label] of [
    ['sub', 'Subject'],
    ['email', 'Email'],
    ['name', 'Name'],
    ['iss', 'Issuer'],
    ['aud', 'Audience'],
    ['scope', 'Scope'],
    ['roles', 'Roles'],
  ] as const) {
    const v = text(k);
    if (v) rows.push([label, v]);
  }
  if (iat !== undefined) rows.push(['Issued', `${when(iat)} (${span(now - iat)} ago)`]);
  if (jwt.alg) rows.push(['Algorithm', jwt.alg]);
  const expired = expiredAt(jwt, sentAt);
  return (
    <section className="kv jwt">
      <h3>
        JSON Web Token <span className="muted">in {jwt.header}</span>
        <span className="spacer" />
        <CopyButton label="Copy decoded claims" text={() => prettyJSON(jwt.claims)} />
      </h3>
      {exp !== undefined && (
        <p className={`jwt-exp ${expired ? 'tone-bad' : exp <= now ? 'tone-warn' : 'tone-good'}`}>
          <Icon name={expired ? 'error' : exp <= now ? 'alert' : 'check'} size={12} />{' '}
          {expired
            ? `Had expired ${span(sentAt - exp)} before this request was sent (${when(exp)})`
            : exp <= now
              ? `Valid when sent; expired ${span(now - exp)} ago (${when(exp)})`
              : `Expires in ${span(exp - now)} (${when(exp)})`}
        </p>
      )}
      <table className="kv-table">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{k}</th>
              <td className="mono">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>All claims</summary>
        <pre className="mono jwt-claims">{prettyJSON(jwt.claims)}</pre>
      </details>
    </section>
  );
}

export function HeadersTab({ req, settings }: { req: GraphQLRequest; settings: Settings }) {
  const reveal = settings.showSensitiveHeaders;
  const jwts = useMemo(() => headerJwts(req.requestHeaders), [req.requestHeaders]);
  const general: Header[] = [
    { name: 'Request URL', value: req.url },
    { name: 'Request method', value: req.method },
    { name: 'Status code', value: `${req.status} ${req.statusText}`.trim() },
    ...(req.httpVersion ? [{ name: 'Protocol', value: req.httpVersion }] : []),
    ...(req.mimeType ? [{ name: 'Content type', value: req.mimeType }] : []),
    ...(req.wsProtocol ? [{ name: 'Subprotocol', value: req.wsProtocol }] : []),
  ];
  return (
    <div className="headers">
      {!reveal && (
        <p className="muted small">
          <Icon name="eyeOff" size={12} /> Credentials (Authorization, Cookie, API keys, tokens) are masked.
          Reveal one with the eye button, or turn masking off in Settings.
        </p>
      )}
      <section className="kv">
        <h3>General</h3>
        <table className="kv-table">
          <tbody>
            {general.map((h) => (
              <tr key={h.name}>
                <th scope="row">{h.name}</th>
                <td className="mono">{h.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {jwts.map((j) => (
        <JwtSection key={j.header} jwt={j} sentAt={req.timestamp} />
      ))}
      <HeaderTable title="Request headers" headers={req.requestHeaders} reveal={reveal} />
      <HeaderTable title="Response headers" headers={req.responseHeaders} reveal={reveal} />
    </div>
  );
}
