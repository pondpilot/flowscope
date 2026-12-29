import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useIssueLocations } from '../useIssueLocations';

describe('useIssueLocations', () => {
  const files = [
    { name: 'query.sql', path: 'sql/query.sql', content: 'SELECT\n  name\nFROM users' },
  ];
  const statements = [
    {
      statementIndex: 0,
      statementType: 'SELECT',
      sourceName: 'query.sql',
      span: { start: 0, end: 25 },
      joinCount: 0,
      complexityScore: 1,
    },
  ];

  it('indexes files and resolves issue and statement locations', () => {
    const { result } = renderHook(() => useIssueLocations(files, statements));
    const issue = {
      severity: 'error',
      code: 'PARSE_ERROR',
      message: 'bad',
      span: { start: 9, end: 13 },
    } as const;
    const statementIssue = {
      severity: 'warning',
      code: 'UNKNOWN_TABLE',
      message: 'missing',
      statementIndex: 0,
    } as const;

    expect(result.current.fileMap.get('query.sql')).toBe(files[0]);
    expect(result.current.fileMap.get('sql/query.sql')).toBe(files[0]);
    expect(result.current.getIssueSourceName(issue)).toBeUndefined();
    expect(result.current.getIssueSourceName(statementIssue)).toBe('query.sql');
    expect(result.current.getIssueSpan(statementIssue)).toEqual({ start: 0, end: 25 });
    expect(result.current.getIssueLocation(issue, 'query.sql')).toBe('2:3');
    expect(result.current.getIssueLocation(issue, undefined)).toBeNull();
    expect(result.current.getIssueLocation(issue, 'missing.sql')).toBeNull();

    const locations = result.current.getIssueLocationsMap([issue, statementIssue]);
    expect(locations.get(issue)).toEqual({
      sourceName: undefined,
      location: null,
      span: { start: 9, end: 13 },
    });
    expect(locations.get(statementIssue)).toEqual({
      sourceName: 'query.sql',
      location: '1:1',
      span: { start: 0, end: 25 },
    });
  });

  it('prefers explicit issue source names and spans', () => {
    const { result } = renderHook(() => useIssueLocations(files, statements));
    const issue = {
      severity: 'info',
      code: 'LINT_TEST',
      message: 'lint',
      sourceName: 'sql/query.sql',
      span: { start: 16, end: 20 },
    } as const;

    expect(result.current.getIssueSourceName(issue)).toBe('sql/query.sql');
    expect(result.current.getIssueSpan(issue)).toEqual({ start: 16, end: 20 });
    expect(result.current.getIssueLocation(issue, 'sql/query.sql')).toBe('3:3');
  });
});
