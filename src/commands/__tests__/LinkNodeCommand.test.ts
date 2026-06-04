import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeInteraction, makeNode, MESHTASTIC_NODE_ID, MESHCORE_NODE_ID } from '@/commands/__tests__/helpers';
import { NodeError } from 'errors/NodeError';

const { mockNodeFindFirst, mockNodeUpsert, mockNodeUpdate, mockFlagDeleteMany } = vi.hoisted(() => ({
  mockNodeFindFirst: vi.fn(),
  mockNodeUpsert: vi.fn(),
  mockNodeUpdate: vi.fn(),
  mockFlagDeleteMany: vi.fn(),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { findFirst: mockNodeFindFirst, upsert: mockNodeUpsert } } },
}));

vi.mock('../MeshDB', () => ({
  default: { client: { node: { findFirst: mockNodeFindFirst, upsert: mockNodeUpsert } } },
}));

vi.mock('Config', () => ({
  default: { getMallaURL: vi.fn().mockReturnValue('malla.nashme.sh') },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('NodeUtils', async (importOriginal) => importOriginal());
vi.mock('errors/NodeError', async (importOriginal) => importOriginal());

import LinkNodeCommand from '@/commands/LinkNodeCommand';
import UnlinkNodeCommand from '@/commands/UnlinkNodeCommand';

describe('LinkNodeCommand', () => {
  let command: LinkNodeCommand;

  beforeEach(() => {
    vi.clearAllMocks();
    command = new LinkNodeCommand();
  });

  it('throws INVALID_NODE_PROVIDED when nodeId is not valid hex', async () => {
    const interaction = makeInteraction({ nodeId: 'INVALID' });
    await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(NodeError);
    await expect(command.handle(interaction as any)).rejects.toThrow('hex-formatted');
  });

  it('throws NODE_NOT_FOUND when node is not in DB', async () => {
    mockNodeFindFirst.mockResolvedValue(null);
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
    await expect(command.handle(interaction as any)).rejects.toThrow('not found in the database');
  });

  it('throws NODE_IS_ALREADY_LINKED_TO_USER when user already owns the node', async () => {
    mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: 'user-abc123' }));
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID, userId: 'user-abc123' });
    await expect(command.handle(interaction as any)).rejects.toThrow('already linked to your account');
  });

  it('throws NODE_IS_ALREADY_LINKED when node is owned by someone else', async () => {
    mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: 'user-other' }));
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID, userId: 'user-abc123' });
    await expect(command.handle(interaction as any)).rejects.toThrow('already linked to an account');
  });

  it('upserts node and replies with embed on success (meshtastic)', async () => {
    mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: null }));
    mockNodeUpsert.mockResolvedValue(makeNode({ discordId: 'user-abc123' }));
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID, userId: 'user-abc123' });

    await command.handle(interaction as any);

    expect(mockNodeUpsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ discordId: expect.objectContaining({ set: 'user-abc123' }) }),
      where: { hexId: MESHTASTIC_NODE_ID },
    }));
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
      embeds: expect.any(Array),
    }));
  });

  it('upserts node with meshcore platform for 64-char hex IDs', async () => {
    mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: null, hexId: MESHCORE_NODE_ID }));
    mockNodeUpsert.mockResolvedValue(makeNode({ discordId: 'user-abc123', hexId: MESHCORE_NODE_ID }));
    const interaction = makeInteraction({ nodeId: MESHCORE_NODE_ID, userId: 'user-abc123' });

    await command.handle(interaction as any);

    expect(mockNodeUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ platform: 'meshcore' }),
    }));
  });
});

describe('UnlinkNodeCommand', () => {
  let command: UnlinkNodeCommand;

  beforeEach(() => {
    vi.clearAllMocks();
    command = new UnlinkNodeCommand();
    mockNodeUpdate.mockResolvedValue({});
    mockFlagDeleteMany.mockResolvedValue({});
  });

  it('throws INVALID_NODE_PROVIDED when nodeId is not valid hex', async () => {
    const interaction = makeInteraction({ nodeId: 'INVALID' });
    await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(NodeError);
  });

  it('throws NODE_NOT_FOUND when node is not in DB', async () => {
    mockNodeFindFirst.mockResolvedValue(null);
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
    await expect(command.handle(interaction as any)).rejects.toThrow('not found in the database');
  });

  it('throws NODE_IS_NOT_LINKED when node has no owner', async () => {
    mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: null }));
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID });
    await expect(command.handle(interaction as any)).rejects.toThrow('not linked to anyone');
  });

  it('throws NODE_DOES_NOT_BELONG_TO_USER when node belongs to someone else', async () => {
    mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: 'user-other' }));
    const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID, userId: 'user-abc123' });
    await expect(command.handle(interaction as any)).rejects.toThrow('belongs to another account');
  });
});
