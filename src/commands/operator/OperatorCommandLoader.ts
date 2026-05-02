import path from 'path';
import { fileURLToPath } from 'url';
import OperatorCommand from '@/commands/operator/OperatorCommand';
import logger from '@/Logger';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function loadOperatorCommand(name: string): Promise<OperatorCommand | null> {
  const fileName = name.charAt(0).toUpperCase() + name.slice(1) + 'Command';
  const filePath = path.join(__dirname, `${fileName}.ts`);

  try {
    const mod = await import(filePath);
    const CommandClass = mod.default;
    return new CommandClass() as OperatorCommand;
  } catch {
    logger.info(`[operator] unknown command: ${name}`);
    return null;
  }
}
