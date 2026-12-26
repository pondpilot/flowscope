import { beforeEach, describe, expect, it, vi } from 'vitest';

const initExport = vi.hoisted(() => vi.fn());
vi.mock('../../../../packages/core/wasm/flowscope_wasm.js', () => ({
  default: initExport,
  export_json: (input: string) => 'json ' + input,
  export_xlsx: () => new Uint8Array([1, 2]),
}));

describe('Blood web adapter', () => {
  beforeEach(() => {
    vi.resetModules();
    initExport.mockReset();
  });

  it('keeps analysis and completion on Blood and shares a lazy exporter', async () => {
    const adapter = await import('../blood-wasm');
    const blood = await import('../../../../blood/wasm.mjs');
    expect(adapter.default).toBe(blood.default);
    expect(adapter.analyze_sql_json).toBe(blood.analyze_sql_json);
    expect(adapter.completion_items_json).toBe(blood.completion_items_json);
    expect(adapter.split_statements_json).toBe(blood.split_statements_json);
    expect(initExport).not.toHaveBeenCalled();

    const results = await Promise.all([adapter.export_json('a'), adapter.export_xlsx('b')]);
    expect(results).toEqual(['json a', new Uint8Array([1, 2])]);
    expect(initExport).toHaveBeenCalledTimes(1);
  });

  it('retries export initialization after a failed load', async () => {
    const adapter = await import('../blood-wasm');
    initExport.mockRejectedValueOnce(new Error('unavailable'));
    await expect(adapter.export_json('a')).rejects.toThrow('unavailable');
    await expect(adapter.export_json('b')).resolves.toBe('json b');
    expect(initExport).toHaveBeenCalledTimes(2);
  });
});
