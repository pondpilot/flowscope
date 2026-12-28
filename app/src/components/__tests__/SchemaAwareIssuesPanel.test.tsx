/// <reference types="@testing-library/jest-dom" />
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentProject: {
    files: [{ name: 'query.sql', path: 'query.sql', content: 'SELECT * FROM users' }],
  },
  navigateToEditor: vi.fn(),
  onOpenSchemaEditor: vi.fn(),
  viewState: {
    viewStates: {
      project: {
        issues: { severity: 'all', codes: [], sourceFiles: [], showLintIssues: true },
      },
    },
  },
  lineageResult: null as unknown,
}));

vi.mock('@flowscope-react/store', () => ({
  useLineage: () => ({ state: { result: mocks.lineageResult } }),
}));

vi.mock('@/lib/navigation-context', () => ({
  useNavigation: () => ({ navigateToEditor: mocks.navigateToEditor }),
}));

vi.mock('@/lib/project-store', () => ({
  useProject: () => ({ currentProject: mocks.currentProject }),
}));

vi.mock('@/lib/view-state-store', () => ({
  useViewStateStore: (selector: (state: unknown) => unknown) => selector(mocks.viewState),
  getIssuesStateWithDefaults: (stored: unknown) => ({
    severity: 'all',
    codes: [],
    sourceFiles: [],
    showLintIssues: true,
    ...(stored as object | undefined),
  }),
}));

vi.mock('@/hooks', () => ({
  useIssueLocations: () => ({
    getIssueSourceName: (issue: { sourceName?: string }) => issue.sourceName,
    getIssueSpan: (issue: { span?: { start: number; end: number } }) => issue.span,
    getIssueLocationsMap: (
      issues: Array<{ sourceName?: string; span?: { start: number; end: number } }>
    ) =>
      new Map(
        issues.map((issue) => [
          issue,
          {
            sourceName: issue.sourceName,
            location: issue.span ? '1:1' : null,
            span: issue.span,
          },
        ])
      ),
  }),
}));

vi.mock('@/components/IssuesFilterBar', () => ({
  IssuesFilterBar: ({
    counts,
    onOpenSchemaEditor,
  }: {
    counts: { all: number };
    onOpenSchemaEditor: () => void;
  }) => (
    <div data-testid="filter-bar">
      <span>All {counts.all}</span>
      <button onClick={onOpenSchemaEditor}>Open schema</button>
    </div>
  ),
}));

vi.mock('react-window', async () => {
  const React = await vi.importActual<typeof import('react')>('react');
  return {
    useDynamicRowHeight: () => 112,
    List: ({
      rowCount,
      rowComponent: Row,
      rowProps,
    }: {
      rowCount: number;
      rowComponent: React.ComponentType<Record<string, unknown>>;
      rowProps: Record<string, unknown>;
    }) =>
      React.createElement(
        'div',
        { 'data-testid': 'issue-list' },
        Array.from({ length: rowCount }, (_, index) =>
          React.createElement(Row, {
            key: index,
            index,
            style: {},
            ariaAttributes: {
              role: 'listitem',
              'aria-posinset': index + 1,
              'aria-setsize': rowCount,
            },
            ...rowProps,
          })
        )
      ),
  };
});

import { SchemaAwareIssuesPanel } from '../SchemaAwareIssuesPanel';

describe('SchemaAwareIssuesPanel', () => {
  beforeEach(() => {
    mocks.navigateToEditor.mockReset();
    mocks.onOpenSchemaEditor.mockReset();
    mocks.viewState.viewStates.project.issues = {
      severity: 'all',
      codes: [],
      sourceFiles: [],
      showLintIssues: true,
    };
    mocks.lineageResult = null;
  });

  it('shows the empty states before and after analysis', () => {
    const { rerender } = render(
      <SchemaAwareIssuesPanel projectId="project" onOpenSchemaEditor={mocks.onOpenSchemaEditor} />
    );
    expect(screen.getByText('No data available')).toBeInTheDocument();

    mocks.lineageResult = { issues: [], statements: [] };
    rerender(
      <SchemaAwareIssuesPanel projectId="project" onOpenSchemaEditor={mocks.onOpenSchemaEditor} />
    );
    expect(screen.getByText('Analysis completed without issues')).toBeInTheDocument();
  });

  it('sorts and renders issue rows, resolves source locations and navigates on click', () => {
    mocks.lineageResult = {
      issues: [
        { severity: 'info', code: 'LINT_STYLE', message: 'Style issue' },
        {
          severity: 'warning',
          code: 'UNKNOWN_TABLE',
          message: 'Unknown table',
          sourceName: 'query.sql',
          span: { start: 14, end: 19 },
          statementIndex: 0,
        },
        {
          severity: 'error',
          code: 'PARSE_ERROR',
          message: 'Parse issue',
          sourceName: 'query.sql',
          span: { start: 0, end: 6 },
        },
      ],
      statements: [],
    };

    render(
      <SchemaAwareIssuesPanel projectId="project" onOpenSchemaEditor={mocks.onOpenSchemaEditor} />
    );
    expect(screen.getByTestId('filter-bar')).toHaveTextContent('All 3');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Schema')).toBeInTheDocument();
    expect(screen.getAllByText('query.sql:1:1')).toHaveLength(2);

    const errorRow = screen.getAllByRole('listitem')[0];
    fireEvent.click(within(errorRow).getByText('Parse issue'));
    expect(mocks.navigateToEditor).toHaveBeenCalledWith('query.sql', { start: 0, end: 6 });
  });

  it('reports an empty filtered result when lint issues are hidden', () => {
    mocks.viewState.viewStates.project.issues = {
      severity: 'all',
      codes: [],
      sourceFiles: [],
      showLintIssues: false,
    };
    mocks.lineageResult = {
      issues: [{ severity: 'info', code: 'LINT_STYLE', message: 'Style issue' }],
      statements: [],
    };

    render(
      <SchemaAwareIssuesPanel projectId="project" onOpenSchemaEditor={mocks.onOpenSchemaEditor} />
    );
    expect(screen.getByText('No issues match the current filters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open schema' }));
    expect(mocks.onOpenSchemaEditor).toHaveBeenCalledTimes(1);
  });
});
