import {
  SHARE_EXPORT_ROUTE,
  SHARE_IMPORT_ROUTE,
  SHARE_INSPECT_ROUTE,
  type SessionInspectResult,
  type ShareImportLine,
  type ShareImportResponse,
} from '../core/types.js';

export class RemoteCallError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RemoteCallError';
  }
}

export function unwrapRemote<T>(result: any): T {
  if (result && typeof result === 'object' && 'ok' in result) {
    if (result.ok) return result.value as T;
    const error = result.error ?? {};
    throw new RemoteCallError(
      error.code ?? 'share/error',
      error.message ?? 'Session share request failed',
      error.details,
    );
  }
  return result as T;
}

function remoteNamespace(ctx: any): any {
  try {
    const remote = (typeof ctx?.get === 'function' ? ctx.get('remote') : undefined) ?? ctx?.remote;
    return remote?.dshShare;
  } catch {
    return undefined;
  }
}

/**
 * Call a `dshShare` host RPC endpoint cleanly across Web and Desktop clients.
 */
export async function rpc<T = any>(
  ctx: any,
  endpoint: string,
  payload: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  const namespace = remoteNamespace(ctx);
  const method = namespace?.[endpoint];
  if (typeof method === 'function') {
    return unwrapRemote<T>(await method.call(namespace, payload, signal));
  }
  const response = await ctx.connection.rpc.call(
    '/api',
    'dshShare/call',
    { args: { endpoint, payload } },
    signal,
  );
  return unwrapRemote<T>(response);
}

type PageTransportFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

function getTransportCarrier(): PageTransportFetch | undefined {
  return (globalThis as { __DSH_TRANSPORT__?: { fetch?: PageTransportFetch } }).__DSH_TRANSPORT__?.fetch;
}

function resolveRouteUrl(route: string, params: Record<string, string | undefined>): URL {
  const base = typeof document !== 'undefined' && document.baseURI
    ? document.baseURI
    : (typeof location !== 'undefined' ? location.href : 'http://localhost/');
  const url = new URL(route, base);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, v);
  }
  return url;
}

export async function pageFetch(url: string | URL, init?: RequestInit): Promise<Response> {
  const carrier = getTransportCarrier();
  if (carrier) return carrier(url, init);
  return fetch(url, init);
}

/** Inspect a session's turns and metadata — tries Typert RPC first, falls back to HTTP route. */
export async function inspectSessionClient(
  ctx: any,
  sessionId: string,
  signal?: AbortSignal,
): Promise<SessionInspectResult> {
  try {
    return await rpc<SessionInspectResult>(ctx, 'inspectSession', { sessionId }, signal);
  } catch (rpcError) {
    if (signal?.aborted) throw rpcError;
    const url = resolveRouteUrl(SHARE_INSPECT_ROUTE, { sessionId });
    const res = await pageFetch(url.href, { method: 'GET', signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(text || `HTTP ${res.status}`);
    }
    return (await res.json()) as SessionInspectResult;
  }
}

function triggerAnchorDownload(href: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function filenameFromContentDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // fall through
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain?.[1] || fallback;
}

/**
 * Download a selectively exported session ZIP archive from the Host.
 * Supports both Web (direct document-relative `<a download>` after HEAD preflight) and
 * Electron Desktop shells (`__DSH_TRANSPORT__.fetch` blob fallback when custom carrier is active).
 */
export async function downloadSelectiveSessionZip(
  options: {
    readonly sessionId: string;
    readonly turnsSpec?: string;
    readonly title?: string;
    readonly includeDescendants: boolean;
    readonly titleInFilename?: boolean;
    readonly fallbackFilename: string;
  },
  signal?: AbortSignal,
): Promise<{ filename: string }> {
  const params: Record<string, string | undefined> = {
    sessionId: options.sessionId,
    includeDescendants: String(options.includeDescendants),
    ...(options.turnsSpec ? { turns: options.turnsSpec } : {}),
    ...(options.title !== undefined && options.title.trim() !== '' ? { title: options.title.trim() } : {}),
    ...(options.titleInFilename !== undefined ? { titleInFilename: String(options.titleInFilename) } : {}),
  };
  const url = resolveRouteUrl(SHARE_EXPORT_ROUTE, params);
  const carrier = getTransportCarrier();

  if (carrier) {
    // In shell-transport mode (e.g. Electron IPC fetch carrier), fetch the ZIP stream via the
    // carrier and trigger a local Blob download so authentication and headers always flow cleanly.
    const response = await carrier(url.href, { method: 'GET', signal });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Export failed: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`);
    }
    const filename = filenameFromContentDisposition(
      response.headers.get('content-disposition'),
      options.fallbackFilename,
    );
    const blob = await response.blob();
    signal?.throwIfAborted();
    const objectUrl = URL.createObjectURL(blob);
    try {
      triggerAnchorDownload(objectUrl, filename);
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    }
    return { filename };
  }

  // Standard Web / local HTTP server path (identical to official `dsh-session-log-export`).
  const head = await fetch(url.href, { method: 'HEAD', signal });
  if (!head.ok) {
    const detail = await head.text().catch(() => '');
    throw new Error(`Export failed: HTTP ${head.status}${detail ? ` — ${detail}` : ''}`);
  }
  signal?.throwIfAborted();
  const filename = filenameFromContentDisposition(
    head.headers.get('content-disposition'),
    options.fallbackFilename,
  );
  triggerAnchorDownload(url.href, filename);
  return { filename };
}

export type ImportUploadProgress =
  | { readonly phase: 'uploading'; readonly fraction: number }
  | { readonly phase: 'reading' }
  | { readonly phase: 'attachments'; readonly done: number; readonly total: number }
  | { readonly phase: 'writing'; readonly done: number; readonly total: number }
  | { readonly phase: 'attaching' };

export type ImportUploadAnswer =
  | ShareImportResponse
  | { readonly ok: false; readonly transport: string };

function parseNdjsonLine(raw: string): ShareImportLine | undefined {
  if (!raw.trim()) return undefined;
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object' && (obj.type === 'progress' || obj.type === 'outcome')) {
      return obj as ShareImportLine;
    }
  } catch {
    // invalid json
  }
  return undefined;
}

function createNdjsonCollector(onProgress: (p: ImportUploadProgress) => void) {
  let parsedOffset = 0;
  let outcome: ShareImportResponse | undefined;
  let invalid = false;

  return {
    take(fullText: string): boolean {
      for (let end = fullText.indexOf('\n', parsedOffset); end >= 0; end = fullText.indexOf('\n', parsedOffset)) {
        const slice = fullText.slice(parsedOffset, end);
        parsedOffset = end + 1;
        if (!slice.trim()) continue;
        const line = parseNdjsonLine(slice);
        if (!line) {
          invalid = true;
          return true;
        }
        if (line.type === 'progress') {
          if (line.stage === 'reading') onProgress({ phase: 'reading' });
          else if (line.stage === 'attachments') onProgress({ phase: 'attachments', done: line.done, total: line.total });
          else if (line.stage === 'writing') onProgress({ phase: 'writing', done: line.done, total: line.total });
          else if (line.stage === 'attaching') onProgress({ phase: 'attaching' });
        } else {
          outcome = line.outcome;
        }
      }
      return false;
    },
    finish(): ImportUploadAnswer {
      if (invalid) return { ok: false, transport: 'Invalid JSON response from host.' };
      if (outcome) return outcome;
      return { ok: false, transport: 'Host closed import stream without returning a result.' };
    },
  };
}

/**
 * Upload a `.zip` or `.jsonl` session log file to `/api/dsh-share/import` and stream NDJSON progress.
 * Works seamlessly in both Electron Desktop (`__DSH_TRANSPORT__.fetch`) and Web (`XMLHttpRequest`).
 */
export async function uploadSessionArchive(
  file: Blob,
  options: {
    readonly workspaceId: string;
    readonly title?: string;
    readonly turnsSpec?: string;
  },
  onProgress: (progress: ImportUploadProgress) => void,
  signal: AbortSignal,
): Promise<ImportUploadAnswer> {
  const url = resolveRouteUrl(SHARE_IMPORT_ROUTE, {
    workspaceId: options.workspaceId,
    ...(options.title !== undefined && options.title.trim() !== '' ? { title: options.title.trim() } : {}),
    ...(options.turnsSpec ? { turns: options.turnsSpec } : {}),
  });

  const carrier = getTransportCarrier();
  if (carrier) {
    onProgress({ phase: 'reading' });
    let response: Response;
    try {
      response = await carrier(url.href, {
        method: 'POST',
        body: file,
        headers: { 'content-type': 'application/octet-stream' },
        signal,
      });
    } catch (error) {
      if (signal.aborted) return { ok: false, transport: 'Import cancelled.' };
      return { ok: false, transport: error instanceof Error ? error.message : String(error) };
    }
    if (response.status !== 200) {
      return { ok: false, transport: `HTTP ${response.status}: ${await response.text().catch(() => '')}` };
    }
    const collector = createNdjsonCollector(onProgress);
    try {
      if (!response.body) {
        collector.take(await response.text());
      } else {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += value;
          if (collector.take(text)) {
            void reader.cancel();
            return collector.finish();
          }
        }
      }
    } catch (error) {
      if (signal.aborted) return { ok: false, transport: 'Import cancelled.' };
      return { ok: false, transport: error instanceof Error ? error.message : String(error) };
    }
    return collector.finish();
  }

  return new Promise<ImportUploadAnswer>((resolve) => {
    const xhr = new XMLHttpRequest();
    const collector = createNdjsonCollector(onProgress);
    let settled = false;
    const settle = (ans: ImportUploadAnswer) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(ans);
    };
    const onAbort = () => {
      xhr.abort();
      settle({ ok: false, transport: 'Import cancelled.' });
    };
    if (signal.aborted) {
      settle({ ok: false, transport: 'Import cancelled.' });
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    const consume = () => {
      if (settled) return;
      if (collector.take(xhr.responseText)) {
        xhr.abort();
        settle(collector.finish());
      }
    };

    xhr.open('POST', url.href);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress({ phase: 'uploading', fraction: ev.loaded / ev.total });
      }
    };
    xhr.upload.onload = () => onProgress({ phase: 'reading' });
    xhr.onprogress = () => {
      if (xhr.status === 200) consume();
    };
    xhr.onload = () => {
      if (settled) return;
      if (xhr.status !== 200) {
        settle({ ok: false, transport: `HTTP ${xhr.status}: ${xhr.responseText}` });
        return;
      }
      consume();
      settle(collector.finish());
    };
    xhr.onerror = () => settle({ ok: false, transport: 'Network error while uploading archive.' });
    xhr.onabort = () => settle({ ok: false, transport: 'Import cancelled.' });
    xhr.send(file);
  });
}
