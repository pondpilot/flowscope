import { isDeepStrictEqual as equal } from 'node:util';

// Only values at this specific location are volatile. Missing or invalid
// timestamps, and any identically named metadata fields, must still differ.
function normalizeTime(result) {
  const tables = result.resolvedSchema?.tables;
  if (!Array.isArray(tables)) return result;
  return {
    ...result,
    resolvedSchema: {
      ...result.resolvedSchema,
      tables: tables.map((table) =>
        typeof table?.updatedAt === 'string' && Number.isFinite(Date.parse(table.updatedAt))
          ? { ...table, updatedAt: '1970-01-01T00:00:00Z' }
          : table
      ),
    },
  };
}

// These are collections, unlike statement order, column positions, ranked
// suggestions, occurrence metadata and the spans of individual SQL tokens.
const identity = new Map([
  ['$.nodes', (node) => node?.id],
  ['$.edges', (edge) => edge?.id],
  ['$.issues', (issue) => issue?.code],
  [
    '$.resolvedSchema.tables',
    (table) => JSON.stringify([table?.catalog, table?.schema, table?.name]),
  ],
]);

// Keep original indices for diagnostics. Consume one candidate per reference
// entry so duplicate IDs and repeated issues can never silently disappear.
function* pairEntries(left, right, key) {
  if (!key) {
    for (let i = 0; i < Math.max(left.length, right.length); i++) yield [i, i];
    return;
  }
  const remaining = new Map();
  for (const [i, value] of right.entries()) {
    const id = key(value);
    if (!remaining.has(id)) remaining.set(id, []);
    remaining.get(id).push(i);
  }
  for (const [i, value] of left.entries()) {
    const matches = remaining.get(key(value));
    if (!matches?.length) {
      yield [i, undefined];
      continue;
    }
    const match = matches.length > 1 ? matches.findIndex((j) => equal(value, right[j])) : 0;
    yield [i, matches.splice(Math.max(0, match), 1)[0]];
  }
  for (const indices of remaining.values()) for (const j of indices) yield [undefined, j];
}

function childPath(path, key) {
  return /^[a-zA-Z_$][\w$]*$/.test(key) ? path + '.' + key : path + '[' + JSON.stringify(key) + ']';
}

function* differences(rust, blood, path, bloodPath, semantic) {
  if (equal(rust, blood)) return;
  if (Array.isArray(rust) && Array.isArray(blood)) {
    const key = semantic && identity.get(path);
    if (rust.length !== blood.length) {
      yield* differences(
        rust.length,
        blood.length,
        path + '.length',
        bloodPath + '.length',
        semantic
      );
    }
    for (const [i, j] of pairEntries(rust, blood, key)) {
      const nested = differences(
        rust[i],
        blood[j],
        `${path}[${i ?? j}]`,
        `${bloodPath}[${j ?? i}]`,
        semantic
      );
      if (semantic && path === '$.issues') {
        const issueCode = rust[i]?.code ?? blood[j]?.code;
        for (const diff of nested) yield { ...diff, issueCode };
      } else {
        yield* nested;
      }
    }
  } else if (isObject(rust) && isObject(blood)) {
    for (const key of new Set([...Object.keys(rust), ...Object.keys(blood)])) {
      yield* differences(
        Object.hasOwn(rust, key) ? rust[key] : undefined,
        Object.hasOwn(blood, key) ? blood[key] : undefined,
        childPath(path, key),
        childPath(bloodPath, key),
        semantic
      );
    }
  } else {
    yield { path, ...(path !== bloodPath && { bloodPath }), rust, blood };
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Bound the diff for *each* top-level field. A large graph mismatch should
// never crowd out a second, independent mismatch in the same response.
export function compare(reference, candidate, limit = 3) {
  const rust = normalizeTime(reference);
  const blood = normalizeTime(candidate);
  const fields = [];
  let status = 'exact';
  for (const field of new Set([...Object.keys(rust), ...Object.keys(blood)])) {
    const a = Object.hasOwn(rust, field) ? rust[field] : undefined;
    const b = Object.hasOwn(blood, field) ? blood[field] : undefined;
    if (equal(a, b)) continue;
    const path = childPath('$', field);
    const diffs = [];
    for (const diff of differences(a, b, path, path, true)) {
      diffs.push(diff);
      if (diffs.length >= limit) break;
    }
    if (diffs.length) {
      status = 'different';
      fields.push({ field, status, diffs });
    } else {
      if (status === 'exact') status = 'order';
      fields.push({
        field,
        status: 'order',
        diffs: [differences(a, b, path, path, false).next().value],
      });
    }
  }
  return { status, fields };
}

function invoke(engine, method, input) {
  try {
    const raw = engine[method](input);
    if (typeof raw !== 'string') throw new Error('expected JSON text');
    const result = JSON.parse(raw);
    if (!isObject(result)) throw new Error('expected a JSON object');
    return { result };
  } catch (error) {
    // The legacy API intentionally throws strings for SQL parse failures.
    // Returning the same text as JSON is a different API outcome.
    if (method === 'analyze_sql' && typeof error === 'string' && error.startsWith('Parse error:')) {
      return { thrown: error };
    }
    return { error: String(error) };
  }
}

function compareResponses(a, b, limit) {
  if ('error' in a || 'error' in b) {
    const diffs = [{ path: '$', rust: a.error ?? 'ok', blood: b.error ?? 'ok' }];
    return { status: 'error', fields: [{ field: 'runtime', status: 'error', diffs }] };
  }
  if ('thrown' in a || 'thrown' in b) return compare(a, b, limit);
  return compare(a.result, b.result, limit);
}

function endpoints(edge) {
  return JSON.stringify([edge.from, edge.to]);
}

// A diagnostic only. Parallel edges may trade generated IDs when Rust drains
// a hash map. Preserve every other property, including endpoints, statement
// memberships and multiplicity. Never award parity on this evidence alone.
function edgeIdDifferences(a, b, fields, limit) {
  if (fields.some(({ field, status }) => status === 'different' && field !== 'edges')) return;
  for (const graph of [a, b]) {
    if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.edges)) return;
    const nodes = new Set(graph.nodes.map((node) => node?.id));
    if (
      nodes.size !== graph.nodes.length ||
      [...nodes].some((id) => typeof id !== 'string' || !id)
    ) {
      return;
    }
    const edgeIds = new Set();
    for (const edge of graph.edges) {
      if (typeof edge?.id !== 'string' || !edge.id || edgeIds.has(edge.id)) return;
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) return;
      edgeIds.add(edge.id);
    }
  }
  if (a.edges.length !== b.edges.length) return;
  const noId = ({ id: _id, ...edge }) => edge;
  const left = a.edges.map(noId);
  const right = b.edges.map(noId);
  const diffs = [];
  for (const [i, j] of pairEntries(left, right, endpoints)) {
    if (!equal(left[i], right[j])) return;
    if (diffs.length < limit && a.edges[i].id !== b.edges[j].id) {
      diffs.push({
        path: `$.edges[${i}].id`,
        ...(i !== j && { bloodPath: `$.edges[${j}].id` }),
        rust: a.edges[i].id,
        blood: b.edges[j].id,
      });
    }
  }
  return diffs.length ? diffs : undefined;
}

// On a graph with many independent ID collisions, a particular assignment
// across the entire graph may be very rare. Track which complete parallel
// edge groups (IDs included) Rust reproduced, without changing the verdict.
function groupEdges(edges) {
  const groups = new Map();
  for (const edge of edges) {
    const key = endpoints(edge);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(edge);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return groups;
}

function observeGroups(pending, edges) {
  if (pending.size && Array.isArray(edges) && edges.every(isObject)) {
    const observed = groupEdges(edges);
    for (const [key, group] of pending) {
      if (equal(observed.get(key), group)) pending.delete(key);
    }
  }
  return pending.size;
}

export function compareCall(reference, candidate, method, request, options = {}) {
  const { limit = 3, oracle = reference, repeats = 0 } = options;
  const input = typeof request === 'string' ? request : JSON.stringify(request);
  const first = invoke(reference, method, input);
  const actual = invoke(candidate, method, input);
  const result = compareResponses(first, actual, limit);
  if (result.status === 'exact' || result.status === 'error') return result;
  if (result.status === 'different') {
    const ids = edgeIdDifferences(first.result, actual.result, result.fields, limit);
    if (ids) {
      result.edgeIdsOnly = true;
      result.fields.find(({ field }) => field === 'edges').diffs = ids;
    }
  }
  if (!repeats) return result;

  // Compare entire responses from the same request. Combining individually
  // observed field values would allow variants that Rust never produced.
  const evidence = { calls: 0, changes: {} };
  result.oracle = evidence;
  const pending = result.edgeIdsOnly && groupEdges(actual.result.edges);
  if (pending) {
    const total = pending.size;
    const changed = observeGroups(pending, first.result.edges);
    evidence.edgeGroups = { total, changed, unseen: changed };
  }
  for (let i = 0; i < repeats; i++) {
    const next = invoke(oracle, method, input);
    evidence.calls++;
    if ('error' in next) {
      evidence.error = next.error;
      result.status = 'error';
      result.fields.push(...compareResponses(next, actual, 1).fields);
      break;
    }
    const change = compareResponses(first, next, 1);
    if (change.status === 'exact') continue;
    for (const { field, status } of change.fields) {
      if (evidence.changes[field] !== 'different') evidence.changes[field] = status;
    }
    if (result.status === 'order') break;
    if (change.status === 'order') continue;
    if (pending && next.result) {
      evidence.edgeGroups.unseen = observeGroups(pending, next.result.edges);
    }
    const match = compareResponses(next, actual, 1);
    if (match.status === 'exact' || match.status === 'order') {
      result.status = 'variant';
      evidence.match = match.status;
      break;
    }
  }
  return result;
}
