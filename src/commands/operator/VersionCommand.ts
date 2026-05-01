import { Message } from 'discord.js';
import OperatorCommand from '@/commands/operator/OperatorCommand';

export default class VersionCommand extends OperatorCommand {
  constructor() {
    super('version');
  }

  async handle(args: string[], message: Message): Promise<void> {
    const version = process.env.APP_VERSION ?? 'dev';
    await message.reply(`Version: \`${version}\``);
  }
}
