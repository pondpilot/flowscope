// Only the Blood Vite mode resolves the core loader to this module.
export { default } from '../../../blood/wasm.mjs';
export * from '../../../blood/wasm.mjs';

// Formats live in flowscope-export. Load its bindings on the first export in
// each realm, keeping the Rust binary off the analysis and completion paths.
type ExportModule = typeof import('../../../packages/core/wasm/flowscope_wasm.js');
let exporter: Promise<ExportModule> | undefined;

function loadExporter(): Promise<ExportModule> {
  exporter ??= import('../../../packages/core/wasm/flowscope_wasm.js')
    .then(async (bindings) => {
      await bindings.default();
      return bindings;
    })
    .catch((error) => {
      exporter = undefined;
      throw error;
    });
  return exporter;
}

// The public TypeScript export functions are asynchronous.
export const export_to_duckdb_sql = async (input: string) =>
  (await loadExporter()).export_to_duckdb_sql(input);
export const export_json = async (input: string) => (await loadExporter()).export_json(input);
export const export_mermaid = async (input: string) => (await loadExporter()).export_mermaid(input);
export const export_html = async (input: string) => (await loadExporter()).export_html(input);
export const export_csv_bundle = async (input: string) =>
  (await loadExporter()).export_csv_bundle(input);
export const export_xlsx = async (input: string) => (await loadExporter()).export_xlsx(input);
export const export_filename = async (input: string) =>
  (await loadExporter()).export_filename(input);
