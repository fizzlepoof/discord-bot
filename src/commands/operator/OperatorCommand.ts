import { Message } from 'discord.js';

export default abstract class OperatorCommand {
  protected name: string;

  constructor(name: string) {
    this.name = name;
  }

  abstract handle(args: string[], message: Message): Promise<void>;
}
