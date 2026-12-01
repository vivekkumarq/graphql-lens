import { useState } from 'react';
import type { GraphQLRequest } from '../../types/graphql';
import { toHar, toJSONExport } from '../../export/har';
import { toPostman } from '../../export/postman';
import { mockModule, type MockTarget } from '../../export/mocks';
import { downloadFile, fileStamp } from '../utils/format';
import { toast } from '../utils/toast';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

type Scope = 'active' | 'selected' | 'visible' | 'all';
type Format = 'har' | 'json' | 'postman' | MockTarget;

const FORMATS: { id: Format; label: string; hint: string }[] = [
  { id: 'har', label: 'HAR 1.2', hint: "Opens in any browser's DevTools and can be imported back here" },
  {
    id: 'json',
    label: 'GraphQL JSON',
    hint: 'Operations, variables and parsed responses, easy to read or diff',
  },
  {
    id: 'postman',
    label: 'Postman collection',
    hint: 'Import in Postman or Insomnia; GraphQL keeps its query and variables',
  },
  { id: 'playwright', label: 'Playwright mocks', hint: 'page.route() serving these responses in your tests' },
  { id: 'msw', label: 'MSW handlers', hint: 'Mock Service Worker 2 handlers serving these responses' },
  {
    id: 'cypress',
    label: 'Cypress intercepts',
    hint: 'cy.intercept() serving these responses in your tests',
  },
];
const isMock = (f: Format): f is MockTarget => f === 'playwright' || f === 'msw' || f === 'cypress';

export function ExportDialog({
  open,
  onClose,
  active,
  selected,
  visible,
  all,
}: {
  open: boolean;
  onClose: () => void;
  active?: GraphQLRequest;
  selected: GraphQLRequest[];
  visible: GraphQLRequest[];
  all: GraphQLRequest[];
}) {
  const scopes: { id: Scope; label: string; items: GraphQLRequest[] }[] = [
    ...(active
      ? [{ id: 'active' as const, label: `This request (${active.operations[0]?.name})`, items: [active] }]
      : []),
    ...(selected.length > 1
      ? [{ id: 'selected' as const, label: `Selected requests (${selected.length})`, items: selected }]
      : []),
    { id: 'visible', label: `Requests matching the filters (${visible.length})`, items: visible },
    { id: 'all', label: `All captured requests (${all.length})`, items: all },
  ];
  const [scope, setScope] = useState<Scope>(selected.length > 1 ? 'selected' : active ? 'active' : 'visible');
  const [format, setFormat] = useState<Format>('har');
  const [credentials, setCredentials] = useState(false);
  const chosen = scopes.find((s) => s.id === scope) ?? scopes[0]!;

  const run = () => {
    const opts = { includeCredentials: credentials };
    if (isMock(format)) {
      const { code, count } = mockModule(chosen.items, format);
      if (!count) return toast('None of these requests has a loaded response to mock', 'error');
      downloadFile(`graphql-lens-${format}-mocks-${fileStamp()}.js`, code, 'text/javascript');
      toast(`Exported ${count} mocked response(s)`);
      return onClose();
    }
    const doc =
      format === 'har'
        ? toHar(chosen.items, opts)
        : format === 'postman'
          ? toPostman(chosen.items, opts)
          : toJSONExport(chosen.items, opts);
    const ext = format === 'har' ? 'har' : format === 'postman' ? 'postman_collection.json' : 'json';
    downloadFile(`graphql-lens-${fileStamp()}.${ext}`, JSON.stringify(doc, null, 2));
    toast(`Exported ${chosen.items.length} request(s)`);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Export requests"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={run} disabled={!chosen.items.length}>
            <Icon name="download" /> Export {chosen.items.length}
          </button>
        </>
      }
    >
      <fieldset>
        <legend>What</legend>
        {scopes.map((s) => (
          <label key={s.id} className="setting">
            <input type="radio" name="scope" checked={scope === s.id} onChange={() => setScope(s.id)} />
            <span>{s.label}</span>
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Format</legend>
        {FORMATS.map((f) => (
          <label key={f.id} className="setting">
            <input type="radio" name="format" checked={format === f.id} onChange={() => setFormat(f.id)} />
            <span>
              {f.label} <small>{f.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="setting">
        <input
          type="checkbox"
          checked={credentials && !isMock(format)}
          disabled={isMock(format)}
          onChange={(e) => setCredentials(e.target.checked)}
        />
        <span>
          Include credentials
          <small>
            {isMock(format)
              ? 'Mocks hold responses only, never request headers'
              : credentials
                ? '⚠ Authorization, Cookie and API-key values will be in the file. Do not share it.'
                : 'Sensitive header values are replaced with [redacted]'}
          </small>
        </span>
      </label>
    </Dialog>
  );
}
