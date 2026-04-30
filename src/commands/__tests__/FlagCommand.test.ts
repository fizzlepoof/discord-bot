import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeInteraction, makeNode, MESHTASTIC_NODE_ID } from '@/commands/__tests__/helpers';

const { mockNodeFindFirst, mockFlagFindFirst, mockFlagUpsert, mockFlagFindMany } = vi.hoisted(() => ({
  mockNodeFindFirst: vi.fn(),
  mockFlagFindFirst: vi.fn(),
  mockFlagUpsert: vi.fn(),
  mockFlagFindMany: vi.fn(),
}));

vi.mock('MeshDB', () => ({
  default: {
    client: {
      node: { findFirst: mockNodeFindFirst },
      flag: { findFirst: mockFlagFindFirst, upsert: mockFlagUpsert, findMany: mockFlagFindMany },
    },
  },
}));

vi.mock('Config', () => ({
  default: { getMallaURL: vi.fn().mockReturnValue('malla.nashme.sh') },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('pagination.djs', () => ({
  Pagination: vi.fn().mockImplementation(function () {
    return {
      setFields: vi.fn().mockReturnThis(),
      setTitle: vi.fn().mockReturnThis(),
      paginateFields: vi.fn().mockReturnThis(),
      setEphemeral: vi.fn().mockReturnThis(),
      render: vi.fn().mockResolvedValue(undefined),
    };
  }),
}));

vi.mock('errors/NodeError', async (importOriginal) => importOriginal());

import FlagCommand from '@/commands/FlagCommand';
import { FlagError } from '@/commands/errors/FlagError';

const linkedNode = makeNode({ discordId: 'user-abc123' });

function makeFlag(key: string, value: any) {
  return { id: 1, key, value, nodeId: 1 };
}

describe('FlagCommand', () => {
  let command: FlagCommand;

  beforeEach(() => {
    vi.clearAllMocks();
    command = new FlagCommand();
    mockNodeFindFirst.mockResolvedValue(linkedNode);
    mockFlagFindFirst.mockResolvedValue(null);
    mockFlagFindMany.mockResolvedValue([]);
    mockFlagUpsert.mockResolvedValue(makeFlag('showPosition', false));
  });

  describe('handle() routing', () => {
    it('throws NO_COMMAND_PROVIDED when command option is null', async () => {
      const interaction = makeInteraction({ nodeId: MESHTASTIC_NODE_ID, strings: { command: null } });
      await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(FlagError);
    });

    it('throws NO_COMMAND_KEY_PROVIDED when key is required but missing', async () => {
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'set', key: null },
      });
      await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(FlagError);
    });

    it('throws INVALID_NODE_PROVIDED when nodeId is null', async () => {
      const interaction = makeInteraction({
        nodeId: null,
        strings: { command: 'get', key: 'showPosition' },
      });
      await expect(command.handle(interaction as any)).rejects.toThrow();
    });

    it('throws NODE_NOT_SEEN_BY_MQTT when node is not in DB', async () => {
      mockNodeFindFirst.mockResolvedValue(null);
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'get', key: 'showPosition' },
      });
      await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(FlagError);
    });

    it('throws NODE_DOES_NOT_BELONG_TO_USER for a different user', async () => {
      mockNodeFindFirst.mockResolvedValue(makeNode({ discordId: 'user-other' }));
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        userId: 'user-abc123',
        strings: { command: 'get', key: 'showPosition' },
      });
      await expect(command.handle(interaction as any)).rejects.toBeInstanceOf(FlagError);
    });
  });

  describe('get', () => {
    it('replies with default value when no flag is stored', async () => {
      mockFlagFindFirst.mockResolvedValue(null);
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'get', key: 'showPosition' },
      });

      await command.handle(interaction as any);

      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('false'),
      }));
    });

    it('replies with stored value when flag exists', async () => {
      mockFlagFindFirst.mockResolvedValue(makeFlag('showPosition', true));
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'get', key: 'showPosition' },
      });

      await command.handle(interaction as any);

      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('true'),
      }));
    });

    it('replies with flag does not exist for unknown flag key', async () => {
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'get', key: 'unknownFlag' },
      });

      await command.handle(interaction as any);

      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining("does not exist"),
      }));
    });
  });

  describe('set', () => {
    it('sets a valid boolean flag', async () => {
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'set', key: 'showPosition' },
        valueOption: 'true',
      });

      await command.handle(interaction as any);

      expect(mockFlagUpsert).toHaveBeenCalledWith(expect.objectContaining({
        update: { value: true },
      }));
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('true'),
      }));
    });

    it('rejects an invalid boolean string', async () => {
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'set', key: 'showPosition' },
        valueOption: 'maybe',
      });

      await command.handle(interaction as any);

      expect(mockFlagUpsert).not.toHaveBeenCalled();
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('true'),
      }));
    });

    it('replies when flag is already set to the same value', async () => {
      mockFlagFindFirst.mockResolvedValue(makeFlag('showPosition', true));
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'set', key: 'showPosition' },
        valueOption: 'true',
      });

      await command.handle(interaction as any);

      expect(mockFlagUpsert).not.toHaveBeenCalled();
      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('already set'),
      }));
    });

    it('replies when flag key does not exist', async () => {
      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'set', key: 'unknownFlag' },
        valueOption: 'true',
      });

      await command.handle(interaction as any);

      expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.stringContaining('does not exist'),
      }));
    });
  });

  describe('list', () => {
    it('renders a paginated list of flags', async () => {
      const { Pagination } = await import('pagination.djs');
      mockFlagFindMany.mockResolvedValue([makeFlag('showPosition', true)]);

      const interaction = makeInteraction({
        nodeId: MESHTASTIC_NODE_ID,
        strings: { command: 'list', key: null },
      });

      await command.handle(interaction as any);

      expect(Pagination).toHaveBeenCalledWith(interaction);
    });
  });
});
