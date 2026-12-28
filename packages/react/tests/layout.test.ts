import { describe, expect, it } from 'vitest';
import type { Node } from '@xyflow/react';
import { getFastLayoutedNodes, getLayoutedElements } from '../src/utils/layout';

interface TestNodeData extends Record<string, unknown> {
  columns?: { id: string }[];
  filters?: { expression: string }[];
  isCollapsed?: boolean;
}

function node(id: string, data: TestNodeData): Node<TestNodeData> {
  return { id, type: 'table', position: { x: 0, y: 0 }, data };
}

describe('layout node dimensions', () => {
  it('carries dimensions through the fast layout used before worker completion', () => {
    const [expanded, collapsed] = getFastLayoutedNodes(
      [
        node('expanded', { columns: [{ id: 'id' }, { id: 'name' }] }),
        node('collapsed', { columns: [{ id: 'id' }], isCollapsed: true }),
      ],
      'LR'
    );

    expect(expanded.width).toBeGreaterThan(0);
    expect(expanded.height).toBeGreaterThan(collapsed.height!);
    expect(collapsed.width).toBe(expanded.width);
  });

  it('carries dimensions through the Dagre layout used by fitView', () => {
    const { nodes } = getLayoutedElements(
      [node('source', { columns: [{ id: 'id' }] }), node('target', { isCollapsed: true })],
      [{ id: 'edge', source: 'source', target: 'target' }],
      'LR',
      'dagre'
    );

    expect(nodes).toHaveLength(2);
    expect(nodes.every((layoutNode) => layoutNode.width && layoutNode.height)).toBe(true);
  });
});
