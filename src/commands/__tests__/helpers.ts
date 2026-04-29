import { vi } from 'vitest';

export const MESHTASTIC_NODE_ID = '677d3afe';
export const MESHCORE_NODE_ID = 'a'.repeat(64);

export function makeNode(overrides: Record<string, any> = {}) {
  return {
    id: 1,
    hexId: MESHTASTIC_NODE_ID,
    discordId: 'user-abc123',
    longName: 'Test Node',
    platform: 'meshtastic',
    ...overrides,
  };
}

export function makeInteraction(opts: {
  nodeId?: string | null;
  userId?: string;
  guildId?: string | null;
  strings?: Record<string, string | null>;
  valueOption?: string | number | boolean;
  guild?: any;
} = {}) {
  const reply = vi.fn().mockResolvedValue(undefined);
  return {
    user: {
      id: opts.userId ?? 'user-abc123',
      displayName: 'TestUser',
      avatarURL: vi.fn().mockReturnValue('https://cdn.example.com/avatar.png'),
    },
    guildId: opts.guildId ?? 'guild-123',
    guild: opts.guild ?? { id: 'guild-123' },
    options: {
      getString: vi.fn((key: string) => {
        if (key === 'nodeid') return opts.nodeId !== undefined ? opts.nodeId : null;
        return opts.strings?.[key] ?? null;
      }),
      get: vi.fn((key: string, _required?: boolean) => {
        if (key === 'value' && opts.valueOption !== undefined) return { value: opts.valueOption };
        return null;
      }),
      getUser: vi.fn(() => null),
    },
    reply,
  };
}
