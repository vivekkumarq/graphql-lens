import { useMemo, useState } from 'react';
import type { GraphQLRequest } from '../../types/graphql';
import { operationStats, searchTextFor, type OperationStats } from '../utils/insights';
import { formatBytes, formatDuration } from '../utils/format';
import { Dialog } from './Dialog';
import { TypeBadge } from './Badges';

type SortKey = 'label' | 'calls' | 'errors' | 'avg' | 'max' | 'total' | 'bytes';
const COLUMNS: { key: SortKey; label: string; title: string }[] = [
  {
    key: 'label',
    label: 'Operation',
    title: 'GraphQL operation, or method and path for REST (ids shown as :id)',
  },
  { key: 'calls', label: 'Calls', title: 'How many times it was called' },
  {
    key: 'errors',
    label: 'Errors',
    title: 'Calls that failed: HTTP 4xx/5xx, network errors or GraphQL errors',
  },
  { key: 'avg', label: 'Avg', title: 'Average time per call' },
  { key: 'max', label: 'Slowest', title: 'The slowest call' },
  { key: 'total', label: 'Total time', title: 'All calls added up: what this costs the page' },
  { key: 'bytes', label: 'Size', title: 'Bytes transferred by all calls' },
];
const value = (s: OperationStats, k: SortKey) => (k === 'avg' ? s.total / s.calls : k === 'label' ? 0 : s[k]);

/** Per-operation numbers for the requests that match the filters, slowest overall first. */
export function StatsDialog({
  requests,
  onClose,
  onPick,
}: {
  requests: GraphQLRequest[];
  onClose: () => void;
  onPick: (searchText: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'total', desc: true });
  const stats = useMemo(() => operationStats(requests), [requests]);
  const rows = useMemo(() => {
    const dir = sort.desc ? -1 : 1;
    return [...stats].sort((a, b) =>
      sort.key === 'label'
        ? dir * a.label.localeCompare(b.label)
        : dir * (value(a, sort.key) - value(b, sort.key)) || a.label.localeCompare(b.label),
    );
  }, [stats, sort]);

  return (
    <Dialog open onClose={onClose} title="Operation stats" wide>
      <p className="muted small">
        {requests.length} request{requests.length === 1 ? '' : 's'} matching the current filters, grouped into{' '}
        {stats.length} operation{stats.length === 1 ? '' : 's'}. Click a name to list its calls.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No requests yet.</p>
      ) : (
        <div className="stats-wrap">
          <table className="kv-table stats-table">
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className={c.key === 'label' ? '' : 'num'}
                    aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}
                  >
                    <button
                      title={c.title}
                      onClick={() =>
                        setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'label' }))
                      }
                    >
                      {c.label}
                      {sort.key === c.key ? (sort.desc ? ' ▾' : ' ▴') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.key}>
                  <th scope="row" title={s.key}>
                    <button className="stats-name" onClick={() => onPick(searchTextFor(s))}>
                      <TypeBadge
                        type={s.sample.operations[0]?.operationType}
                        persisted={!!s.sample.operations[0]?.persistedQueryHash}
                        kind={s.sample.kind}
                      />
                      <span>{s.label}</span>
                    </button>
                  </th>
                  <td className="num">{s.calls}</td>
                  <td className={`num ${s.errors ? 'tone-bad' : ''}`}>
                    {s.errors ? `${s.errors} (${Math.round((s.errors / s.calls) * 100)}%)` : '0'}
                  </td>
                  <td className="num">{formatDuration(s.total / s.calls)}</td>
                  <td className="num">{formatDuration(s.max)}</td>
                  <td className="num">{formatDuration(s.total)}</td>
                  <td className="num">{formatBytes(s.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
