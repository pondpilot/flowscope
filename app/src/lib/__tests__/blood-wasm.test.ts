import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  analyzeSql,
  exportCsvArchive,
  exportHtml,
  exportJson,
  exportXlsx,
  initWasm,
} from '../../../../packages/core/src/index';
import { cleanupWasm } from '../../../../packages/core/src/wasm-loader';

const binary = readFileSync(
  resolve(__dirname, '../../../../packages/core/wasm/flowscope_wasm_bg.wasm')
);
const request = {
  sql: 'CREATE VIEW totals AS SELECT id FROM orders',
  dialect: 'postgres',
} as const;

describe('Blood web app', () => {
  afterEach(async () => {
    vi.unstubAllGlobals();
    await cleanupWasm();
  });

  it('uses one module for analysis and simultaneous exports', async () => {
    const load = vi.fn(async () => new Response(binary));
    vi.stubGlobal('fetch', load);
    await initWasm({ wasmUrl: '/engine.wasm' });
    const result = await analyzeSql(request);
    const [text, archive, sheet, html] = await Promise.all([
      exportJson(result),
      exportCsvArchive(result),
      exportXlsx(result),
      exportHtml(result, { projectName: 'R&D' }),
    ]);
    expect(JSON.parse(text)).toEqual(result);
    expect(strFromU8(unzipSync(archive)['tables.csv'])).toContain('orders');
    expect(strFromU8(unzipSync(sheet)['xl/workbook.xml'])).toContain('Column Mappings');
    expect(html).toContain('R&amp;D');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('retries a failed download and can immediately export', async () => {
    const load = vi
      .fn(async () => new Response(binary))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', load);
    await expect(initWasm({ wasmUrl: '/engine.wasm' })).rejects.toThrow('offline');
    await initWasm({ wasmUrl: '/engine.wasm' });
    const result = await analyzeSql(request);
    expect(JSON.parse(await exportJson(result))).toEqual(result);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
