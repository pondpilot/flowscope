import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { cases } from './differential/cases.mjs';
import { analyze_sql_json, initSync } from './wasm.mjs';

// Use the schema validator declared by the package consuming these results.
const require = createRequire(new URL('../packages/core/package.json', import.meta.url));
const Ajv = require('ajv');

test('Blood analysis responses conform to the generated Rust API schema', (t) => {
  const { AnalyzeResult } = JSON.parse(
    readFileSync(new URL('../docs/api_schema.json', import.meta.url), 'utf8')
  );
  const ajv = new Ajv({ allErrors: true, strict: false });
  const unsigned = (n) => Number.isInteger(n) && n >= 0;
  ajv.addFormat('uint', { type: 'number', validate: unsigned });
  ajv.addFormat('uint8', { type: 'number', validate: (n) => unsigned(n) && n <= 255 });
  const validate = ajv.compile(AnalyzeResult);
  initSync({ module: readFileSync(new URL('./flowscope.wasm', import.meta.url)) });

  let checked = 0;
  for (const { id, request } of cases()) {
    if (!id.startsWith('analyze/')) continue;
    const input = typeof request === 'string' ? request : JSON.stringify(request);
    const result = JSON.parse(analyze_sql_json(input));
    if (!validate(result)) assert.fail(`${id} — ${ajv.errorsText(validate.errors)}`);
    checked++;
  }
  assert.ok(checked > 0);
  t.diagnostic(`Validated ${checked} analysis responses, including error responses`);
});
