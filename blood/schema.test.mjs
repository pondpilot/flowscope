import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { cases } from './differential/cases.mjs';
import { analyze_sql_json, initSync } from '../packages/core/wasm/flowscope_wasm.js';

// Use the schema validator declared by the package consuming these results.
const require = createRequire(new URL('../packages/core/package.json', import.meta.url));
const Ajv = require('ajv');

test('Blood accepts the public request contract and returns schema-valid results', (t) => {
  const { AnalyzeRequest, AnalyzeResult } = JSON.parse(
    readFileSync(new URL('../docs/api_schema.json', import.meta.url), 'utf8')
  );
  const ajv = new Ajv({ allErrors: true, strict: false });
  const unsigned = (n) => Number.isInteger(n) && n >= 0;
  ajv.addFormat('uint', { type: 'number', validate: unsigned });
  ajv.addFormat('uint8', { type: 'number', validate: (n) => unsigned(n) && n <= 255 });
  const validateRequest = ajv.compile(AnalyzeRequest);
  const validate = ajv.compile(AnalyzeResult);
  initSync({
    module: readFileSync(new URL('../packages/core/wasm/flowscope_wasm_bg.wasm', import.meta.url)),
  });

  const invalid = new Set([
    'analyze/invalid/malformed',
    'analyze/invalid/dialect',
    'analyze/invalid/encoding',
    'analyze/invalid/missing-sql',
  ]);
  let checked = 0;
  for (const { id, request } of cases()) {
    if (!id.startsWith('analyze/')) continue;
    const input = typeof request === 'string' ? request : JSON.stringify(request);
    const result = JSON.parse(analyze_sql_json(input));
    const reject = invalid.delete(id);
    assert.equal(
      validateRequest(request),
      !reject,
      id + ' ' + ajv.errorsText(validateRequest.errors)
    );
    // Empty SQL is structurally valid for file requests. The engine also
    // checks that at least one source actually supplies SQL.
    assert.equal(
      result.issues.some((issue) => issue.code === 'INVALID_REQUEST'),
      reject || id === 'analyze/validation/empty',
      id
    );
    if (!validate(result)) assert.fail(`${id} — ${ajv.errorsText(validate.errors)}`);
    checked++;
  }
  assert.equal(invalid.size, 0);
  assert.ok(checked > 0);
  t.diagnostic(`Validated ${checked} analysis requests and responses, including errors`);
});
