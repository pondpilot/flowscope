/** The five core operations use UTF-8 JSON at the WebAssembly boundary. */
export interface FlowScopeExports extends WebAssembly.Exports {
  readonly memory: WebAssembly.Memory;
  readonly flowscope_export: FlowScopeExports['flowscope_request'];
  readonly blood_alloc: (size: number, alignment: number) => number;
  readonly blood_free: (pointer: number, size: number) => void;
  readonly flowscope_request: (
    operation: number,
    nowNs: bigint,
    input: number,
    inputLength: number,
    output: number,
    outputLength: number
  ) => bigint;
}

type ModuleSource = WebAssembly.Module | BufferSource;
type InitSource = ModuleSource | string | URL | Request | Response;
type InitInput = InitSource | PromiseLike<InitSource>;

export default function init(
  input?: InitInput | { module_or_path: InitInput }
): Promise<FlowScopeExports>;
export function initSync(input: ModuleSource | { module: ModuleSource }): FlowScopeExports;
export function get_version(): string;
/** First response allocation in bytes for an analysis request or its JSON. */
export function analysis_buffer_size(bytes: number, source: object | string): number;
/** The optional original request provides sizing hints only. */
export function analyze_sql_json(request: string, shape?: object): string;
export function completion_context_json(request: string): string;
export function completion_items_json(request: string): string;
export function split_statements_json(request: string): string;
/** The legacy table extractor takes raw SQL and throws a string on parse failure. */
export function analyze_sql(sql: string): string;
export function enable_tracing(): void;
export function set_panic_hook(): void;
export function cleanup(): void;
export function export_to_duckdb_sql(request: string): string;
/** Compact JSON generally fits in a buffer as large as the input. */
export function export_json(request: string, shape?: { compact?: boolean }): string;
export function export_mermaid(request: string): string;
export function export_html(request: string): string;
export function export_csv_bundle(request: string): Uint8Array;
export function export_xlsx(request: string): Uint8Array;
export function export_filename(request: string): string;
export function analyze_and_export_sql(request: string): string;
