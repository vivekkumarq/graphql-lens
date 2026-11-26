import { Icon } from './Icon';

export function EmptyState({
  filtered,
  ws,
  recording,
  onReload,
  onImport,
  onResetFilters,
}: {
  filtered: boolean;
  ws?: 'waiting' | 'off'; // the WS view is open and has no sockets yet
  recording: boolean;
  onReload: () => void;
  onImport: () => void;
  onResetFilters: () => void;
}) {
  if (ws)
    return (
      <div className="empty">
        <p className="empty-title">
          {ws === 'off' ? 'WebSocket capture is turned off in Settings.' : 'No WebSocket connections yet.'}
        </p>
        <p className="muted">
          WebSockets are captured only while this WS view is open, so REST and GraphQL stay fast. Sockets the
          page has open appear here within a few seconds, and their messages refresh every 2 seconds.
        </p>
      </div>
    );
  if (filtered)
    return (
      <div className="empty">
        <p className="empty-title">No requests match the current filters.</p>
        <button className="btn" onClick={onResetFilters}>
          Reset filters
        </button>
      </div>
    );
  return (
    <div className="empty">
      <img src="icons/128.png" alt="" width="64" height="64" />
      <p className="empty-title">Open a page that calls a GraphQL or REST API to start inspecting traffic.</p>
      <p className="muted">
        {recording
          ? 'Requests sent before DevTools opened are not recorded. Reload the page to capture them.'
          : 'Recording is paused. Press the record button or Ctrl+E to resume.'}
      </p>
      <div className="empty-actions">
        <button className="btn primary" onClick={onReload}>
          <Icon name="reload" /> Reload page
        </button>
        <button className="btn" onClick={onImport}>
          <Icon name="upload" /> Import HAR file
        </button>
      </div>
      <p className="muted small">
        Detects GraphQL by payload (POST, GET, batching, persisted queries, uploads, SSE, WebSocket and
        @defer), not by URL. Every other fetch/XHR call is listed as REST.
      </p>
    </div>
  );
}
