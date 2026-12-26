/** The five core operations use UTF-8 JSON at the WebAssembly boundary. */
export interface FlowScopeExports extends WebAssembly.Exports {
  readonly memory: WebAssembly.Memory;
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
export function analyze_sql_json(request: string): string;
export function completion_context_json(request: string): string;
export function completion_items_json(request: string): string;
export function split_statements_json(request: string): string;
/** The legacy table extractor takes raw SQL and throws a string on parse failure. */
export function analyze_sql(sql: string): string;
