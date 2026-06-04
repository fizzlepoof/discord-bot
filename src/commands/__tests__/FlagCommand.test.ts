import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeInteraction, makeNode, MESHTASTIC_NODE_ID } from '@/commands/__tests__/helpers';

const { mockNodeFindFirst, mockNodeFindMany, mockFlagFindMany } = vi.hoisted(() => ({
  mockNodeFindFirst: vi.fn(),
  mockNodeFindMany: vi.fn(),
  mockFlagFindMany: vi.fn(),
}));

vi.mock('MeshDB', () => ({
  default: {
    client: {
      node: { findFirst: mockNodeFindFirst, findMany: mockNodeFindMany },
      flag: { findMany: mockFlagFindMany },
    },
  },
}));

vi.mock('Config', () => ({
  default: { getMallaURL: vi.fn().mockReturnValue('malla.nashme.sh') },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('errors/NodeError', async (importOriginal) => importOriginal());

import FlagCommand from '@/commands/FlagCommand';
import { NodeError } from '@/errors/NodeError';

const linkedNode = makeNode({ discordId: 'user-abc123' });

describe('FlagCommand', () => {
  let command: FlagCommand;

  beforeEach(() => {
    vi.clearAllMocks();
    command = new FlagCommand();
    mockNodeFindFirst.mockResolvedValue(linkedNode);
    mockNodeFindMany.mockResolvedValue([linkedNode]);
    mockFlagFindMany.mockResolvedValue([]);
  });

  describe('handle() routing', () => {
    it('throws NodeError when node is not in DB', async () => {
      mockNodeFindFirst.mockResolvedValue(null);
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
      await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(NodeError);
    });

    it('throws NodeError when node belongs to a different user', async () => {
      mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: 'user-other' }));
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID, userId: 'user-abc123' });
      await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(NodeError);
    });
  });

  describe('no nodeId — node picker', () => {
    it('replies with no linked nodes message when user has no nodes', async () => {
      mockNodeFindMany.mockResolvedValue([]);
      const interaction = makeInteraction({ nodeId: null });
      await command.handle(interaction as any);
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('no linked nodes'),
      }));
    });

    it('shows flags panel when user has exactly one node', async () => {
      mockNodeFindMany.mockResolvedValue([linkedNode]);
      const interaction = makeInteraction({ nodeId: null });
      await command.handle(interaction as any);
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        embeds: expect.any(Array),
        components: expect.any(Array),
      }));
    });

    it('shows node selector when user has multiple nodes', async () => {
      const node2 = makeNode({ hexId: 'aabbccdd', longName: 'Node 2' });
      mockNodeFindMany.mockResolvedValue([linkedNode, node2]);
      const interaction = makeInteraction({ nodeId: null });
      await command.handle(interaction as any);
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('Select a node'),
        components: expect.any(Array),
      }));
    });
  });

  describe('with nodeId', () => {
    it('shows flags panel for a valid nodeId', async () => {
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
      await command.handle(interaction as any);
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        embeds: expect.any(Array),
        components: expect.any(Array),
        flags: expect.any(Number),
      }));
    });

    it('panel embed title includes the node name', async () => {
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
      await command.handle(interaction as any);
      const replyArg = (interaction.reply as any).mock.calls[0][0];
      expect(replyArg.embeds[0].data.title).toContain('Test Node');
    });

    it('panel reflects a stored flag value', async () => {
      mockFlagFindMany.mockResolvedValue([{ id: 1, key: 'showPosition', value: true, nodeId: 1 }]);
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
      await command.handle(interaction as any);
      const replyArg = (interaction.reply as any).mock.calls[0][0];
      const field = replyArg.embeds[0].data.fields.find((f: any) => f.name === 'showPosition');
      expect(field?.value).toBe('true');
    });
  });
});
