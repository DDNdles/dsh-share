export const SHARE_INSPECT_PATH = '/api/dsh-share/inspect';
export const SHARE_INSPECT_ROUTE = SHARE_INSPECT_PATH.slice(1);

export const SHARE_EXPORT_PATH = '/api/dsh-share/export';
export const SHARE_EXPORT_ROUTE = SHARE_EXPORT_PATH.slice(1);

export const SHARE_IMPORT_PATH = '/api/dsh-share/import';
export const SHARE_IMPORT_ROUTE = SHARE_IMPORT_PATH.slice(1);

export const DEFAULT_MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_ENTRY_BYTES = 256 * 1024 * 1024;
export const DEFAULT_MAX_TITLE_BYTES = 80;
export const DEFAULT_COMPRESSION_LEVEL = 6 as const;

export type ShareCompressionLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface ShareSettings {
  /** Intercept DSH's native "Download session log" menu action and /export to open the selective export dialog. */
  interceptNativeDownload: boolean;
  /** Default state of "Include subagent sessions" in the export dialog. */
  defaultIncludeDescendants: boolean;
  /** Automatically open the newly imported session in the main view after import completes. */
  openAfterImport: boolean;
  /** Use the customized or original session title in the exported ZIP filename when available. */
  titleInFilename: boolean;
}

export const DEFAULT_SHARE_SETTINGS: ShareSettings = {
  interceptNativeDownload: true,
  defaultIncludeDescendants: true,
  openAfterImport: true,
  titleInFilename: false,
};

export interface SessionHeaderData {
  readonly type?: 'session';
  readonly version: number;
  readonly id: string;
  readonly createdAt: number;
  readonly cwd?: string;
  readonly parentSession?: string;
  readonly isSeeded: boolean;
  readonly origin?: string;
  readonly delegationDepth?: number;
  readonly agentPreset?: string;
  readonly [key: string]: unknown;
}

export interface SessionEventRecord {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly data: unknown;
  readonly surfaceOp?: 'append' | { readonly op: 'replace'; readonly startSeq: number; readonly endSeq: number };
  readonly sourceEventSeqs?: readonly number[];
  readonly ignorable?: true;
}

export interface ParsedSessionLog {
  readonly header: SessionHeaderData;
  readonly events: readonly SessionEventRecord[];
}

export interface ImageAttachmentRefLike {
  readonly attachmentId: string;
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  readonly bytes?: number;
  readonly width?: number;
  readonly height?: number;
  readonly name?: string;
  readonly originalDimensions?: { readonly width: number; readonly height: number };
  readonly [key: string]: unknown;
}

export interface FileAttachmentRefLike {
  readonly attachmentId: string;
  readonly bytes?: number;
  readonly name: string;
  readonly [key: string]: unknown;
}

export type TurnEndKind = 'completed' | 'aborted' | 'error' | 'unknown';

export interface TurnSummary {
  /** 1-based ordinal index in this session's turn list. */
  readonly index: number;
  /** Original turn number from `turn/start` (or ordinal if synthesized). */
  readonly turnNumber: number;
  /** Inclusive start event index in the parsed events array. */
  readonly startEventIndex: number;
  /** Exclusive end event index in the parsed events array. */
  readonly endEventIndex: number;
  /** Timestamp (ms) of the turn start or user prompt. */
  readonly timestamp: number;
  /** Human user prompt preview text. */
  readonly promptPreview: string;
  /** Final assistant text preview. */
  readonly responsePreview: string;
  /** Total event count owned by this turn. */
  readonly eventCount: number;
  /** Number of tool calls executed during this turn. */
  readonly toolCallCount: number;
  /** Number of assistant steps in this turn. */
  readonly stepCount: number;
  /** Distinct image attachments referenced in this turn. */
  readonly imageCount: number;
  /** Distinct generic file attachments referenced in this turn. */
  readonly fileCount: number;
  /** How this turn ended. */
  readonly status: TurnEndKind;
  /** Whether a compaction occurred inside this turn. */
  readonly hasCompaction: boolean;
}

export interface SessionInspectResult {
  readonly sessionId: string;
  readonly title: string;
  readonly originalTitle: string | null;
  readonly createdAt: number;
  readonly cwd: string | null;
  readonly totalEvents: number;
  readonly turns: readonly TurnSummary[];
  readonly imageCount: number;
  readonly fileCount: number;
  readonly subagentCount: number;
  readonly subagentIds: readonly string[];
}

export interface ArchivePreviewResult {
  readonly format: 'zip' | 'jsonl';
  readonly filename: string;
  readonly bytes: number;
  readonly originalSessionId: string;
  readonly title: string;
  readonly originalTitle: string | null;
  readonly createdAt: number;
  readonly cwd: string | null;
  readonly totalEvents: number;
  readonly turns: readonly TurnSummary[];
  readonly imageCount: number;
  readonly fileCount: number;
  readonly subagentCount: number;
  readonly missingAttachments: readonly string[];
}

export interface ShareImportResult {
  readonly sessionId: string;
  readonly title: string | null;
  readonly workspaceId: string;
  readonly workspacePath: string;
  readonly turnCount: number;
  readonly eventCount: number;
  readonly subagentCount: number;
  readonly importedImages: number;
  readonly importedFiles: number;
  readonly warnings: readonly string[];
}

export type ShareImportFailureReason =
  | 'unauthorized'
  | 'busy'
  | 'too-large'
  | 'invalid-archive'
  | 'unsupported-version'
  | 'invalid-session'
  | 'workspace-not-found'
  | 'service-unavailable'
  | 'unknown';

export type ShareImportResponse =
  | { readonly ok: true; readonly value: ShareImportResult }
  | { readonly ok: false; readonly error: { readonly reason: ShareImportFailureReason; readonly message: string } };

export type ShareImportLine =
  | { readonly type: 'progress'; readonly stage: 'reading' | 'attachments' | 'writing' | 'attaching'; readonly done: number; readonly total: number }
  | { readonly type: 'outcome'; readonly outcome: ShareImportResponse };

export interface ShareLimits {
  readonly maxUploadBytes: number;
  readonly maxEntryBytes: number;
  readonly maxTitleBytes: number;
}
