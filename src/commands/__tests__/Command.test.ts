import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeInteraction, makeNode, MESHTASTIC_NODE_ID } from '@/commands/__tests__/helpers';

const { mockNodeFindFirst } = vi.hoisted(() => ({
  mockNodeFindFirst: vi.fn(),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { findFirst: mockNodeFindFirst } } },
}));

vi.mock('Config', () => ({
  default: { getMallaURL: vi.fn().mockReturnValue('malla.nashme.sh') },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('errors/NodeError', async (importOriginal) => importOriginal());

// Concrete subclass so we can instantiate the abstract Command
import Command from '@/commands/Command';
class StubCommand extends Command {
  constructor() { super('stub'); }
  async handle() {}
}

describe('Command (base class)', () => {
  let command: StubCommand;

  beforeEach(() => {
    vi.clearAllMocks();
    command = new StubCommand();
  });

  describe('fetchNodeId', () => {
    it('returns validated hex ID from options', () => {
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
      expect(command.fetchNodeId(interaction as any)).toBe(MESHTASTIC_NODE_ID);
    });

    it('strips malla URL prefix before validating', () => {
      const interaction = makeInteraction({ nodeId: 'https://malla.nashme.sh/node/677d3afe' });
      expect(command.fetchNodeId(interaction as any)).toBe(MESHTASTIC_NODE_ID);
    });

    it('strips ! prefix', () => {
      const interaction = makeInteraction({ nodeId: '!677d3afe' });
      expect(command.fetchNodeId(interaction as any)).toBe(MESHTASTIC_NODE_ID);
    });

    it('returns null when nodeid option is not provided', () => {
      const interaction = makeInteraction({ nodeId: null });
      expect(command.fetchNodeId(interaction as any)).toBeNull();
    });

    it('returns null for a short non-hex string', () => {
      const interaction = makeInteraction({ nodeId: 'xy' });
      expect(command.fetchNodeId(interaction as any)).toBeNull();
    });
  });

  describe('nodeBelongsToUser', () => {
    it('returns true when discordId matches interaction user', () => {
      const node = makeNode({ discordId: 'user-abc123' });
      const interaction = makeInteraction({ userId: 'user-abc123' });
      expect(command.nodeBelongsToUser(node as any, interaction as any)).toBe(true);
    });

    it('returns false when discordId belongs to a different user', () => {
      const node = makeNode({ discordId: 'user-other' });
      const interaction = makeInteraction({ userId: 'user-abc123' });
      expect(command.nodeBelongsToUser(node as any, interaction as any)).toBe(false);
    });
  });

  describe('nodeHasOwner', () => {
    it('returns true when node has a discordId', () => {
      expect(command.nodeHasOwner(makeNode() as any)).toBe(true);
    });

    it('returns false when discordId is null', () => {
      expect(command.nodeHasOwner(makeNode({ discordId: null }) as any)).toBe(false);
    });
  });

  describe('getNode', () => {
    it('queries DB by hexId and returns the node', async () => {
      const node = makeNode();
      mockNodeFindFirst.mockResolvedValue(node);
      const result = await (command as any).getNode(MESHTASTIC_NODE_ID);
      expect(mockNodeFindFirst).toHaveBeenCalledWith({ where: { hexId: MESHTASTIC_NODE_ID } });
      expect(result).toEqual(node);
    });

    it('returns null when node is not in DB', async () => {
      mockNodeFindFirst.mockResolvedValue(null);
      expect(await (command as any).getNode(MESHTASTIC_NODE_ID)).toBeNull();
    });
  });

  describe('performAPICall', () => {
    it('returns callback result on success', async () => {
      const interaction = makeInteraction();
      const result = await command.performAPICall(interaction as any, async () => 'ok');
      expect(result).toBe('ok');
      expect(interaction.reply).not.toHaveBeenCalled();
    });

    it('replies with error message when callback throws an Error', async () => {
      const interaction = makeInteraction();
      await command.performAPICall(interaction as any, async () => { throw new Error('something broke'); });
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'something broke' }));
    });

    it('replies with fallback message on non-Error throw', async () => {
      const interaction = makeInteraction();
      await command.performAPICall(interaction as any, async () => { throw 'raw string'; });
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'An unknown error has occured' }));
    });
  });
});
