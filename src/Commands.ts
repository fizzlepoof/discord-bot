import { ApplicationCommandOptionType } from "discord.js";
import LinkNodeCommand from "@/commands/LinkNodeCommand";
import Command from "@/commands/Command"
import UnlinkNodeCommand from "@/commands/UnlinkNodeCommand";
import NodesCommand from "@/commands/NodesCommand";
import CommandMessage from "@/commands/message/CommandMessage";
import MqttCommand from "@/commands/message/MqttCommand";
// import TestCommand from "@/commands/TestCommand";
import WhoisCommand from "@/commands/WhoisCommand";
import WhoisMessageCommand from "@/commands/message/WhoisMessageCommand";
// import AnalyticsCommand from "@/commands/AnalyticsCommand";
// import MallaCommand from "@commands/malla/MallaCommand";
// import PositionCommand from "@commands/PositionCommand";
import { Flags } from "Flags";
import FlagCommand from "@commands/FlagCommand";
import LinksCommand from "@commands/LinksCommand";

export type CommandType = {
  name: string;
  description: string;
  class: Command;
  options: OptionType[];
};

export type CommandMessageType = {
  name: string;
  description: string;
  class: CommandMessage;
};

export type OptionType = {
  name: string;
  type?: ApplicationCommandOptionType;
  description: string;
  required?: boolean;
  autocomplete?: boolean;
  choices?: { name: string; value: string }[];
  options?: OptionType[];
}

export const messageCommands: CommandMessageType[] = [
  {
    name: "mqtt",
    description: "View MQTT details",
    class: new MqttCommand
  },
  {
    name: "whois",
    description: "View information for a node that has been seen by an MQTT gateway",
    class: new WhoisMessageCommand
  },
];

export const commands: CommandType[] = [
  {
    name: "linknode",
    description: "Claim a node you own, and only ones you own, and link it to your discord",
    class: new LinkNodeCommand,
    options: [
      {
        name: "nodeid",
        type: ApplicationCommandOptionType.String,
        description: "Meshtastic: 8-char hex (677d3afe) or Meshcore: 64-char public key",
        required: false,
        autocomplete: true,
      },
    ],
  },
  {
    name: "unlinknode",
    description: "Unlink a node from your discord",
    class: new UnlinkNodeCommand,
    options: [
      {
        name: "nodeid",
        type: ApplicationCommandOptionType.String,
        description: "Meshtastic: 8-char hex (677d3afe) or Meshcore: 64-char public key",
        required: false,
      },
    ],
  },
  {
    name: "whois",
    description: "View information for a node that has been seen by an MQTT gateway",
    class: new WhoisCommand,
    options: [
      {
        name: "nodeid",
        type: ApplicationCommandOptionType.String,
        description: "The hex or integer node ID to view",
        required: true,
      },
    ],
  },
  {
    name: "nodes",
    description: "View information for a node that has been seen by an MQTT gateway",
    class: new NodesCommand,
    options: [
      {
        name: "user",
        type: ApplicationCommandOptionType.User,
        description: "The user to lookup nodes for",
        required: false,
      },
    ],
  },
  {
    name: "links",
    description: "Manage and browse saved link types",
    class: new LinksCommand,
    options: [
      {
        name: "list",
        type: ApplicationCommandOptionType.Subcommand,
        description: "List all available link types",
      },
      {
        name: "show",
        type: ApplicationCommandOptionType.Subcommand,
        description: "Show links for a type",
        options: [
          {
            name: "type",
            type: ApplicationCommandOptionType.String,
            description: "The link type to show",
            required: false,
          },
        ],
      },
      {
        name: "add",
        type: ApplicationCommandOptionType.Subcommand,
        description: "Add one or more links",
        options: [
          {
            name: "type",
            type: ApplicationCommandOptionType.String,
            description: "Link type(s), comma-separated (e.g. antenna,cable)",
            required: false,
          },
        ],
      },
      {
        name: "remove",
        type: ApplicationCommandOptionType.Subcommand,
        description: "Remove links from a type",
        options: [
          {
            name: "type",
            type: ApplicationCommandOptionType.String,
            description: "Link type(s), comma-separated (e.g. antenna,cable)",
            required: false,
          },
        ],
      },
    ],
  },
  {
    name: "flags",
    description: "Set flags for your nodes",
    class: new FlagCommand,
    options: [
      {
        name: "nodeid",
        type: ApplicationCommandOptionType.String,
        description: "Meshtastic: 8-char hex (677d3afe) or Meshcore: 64-char public key",
        required: true,
      },
      {
        name: "command",
        type: ApplicationCommandOptionType.String,
        description: "The flag command to perform",
        required: true,
        choices: [
          {
            name: 'set',
            value: 'set'
          },
          {
            name: 'get',
            value: 'get'
          },
          {
            name: 'list',
            value: 'list'
          },
        ],
      },
      {
        name: "key",
        type: ApplicationCommandOptionType.String,
        description: "The flag key to manage",
        required: false,
        choices: Flags.getFlags().map((properties) => {
          return {
            name: properties.key,
            value: properties.key
          }
        })
      },
      {
        name: "value",
        type: ApplicationCommandOptionType.String,
        description: "The value for the flag key",
        required: false,
      },
    ],
  }
];

export function findClassForCommand(name: string): Command | null
{
    for (let command of commands) {
        if (command.name == name) {
            return command.class;
        }
    }

    return null;
}