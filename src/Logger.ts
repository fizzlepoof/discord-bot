import fs from 'fs';
import path from 'path';

const LOG_DIR = path.join(process.cwd(), 'logs');
const ERROR_LOG = path.join(LOG_DIR, 'error.log');
const COMMAND_LOG = path.join(LOG_DIR, 'commands.log');

export interface CommandLogEntry {
  type: 'slash' | 'modal' | 'selectMenu' | 'button' | 'message' | 'linkType' | 'operator';
  command: string;
  userId: string;
  userName: string | null;
  guildId: string | null;
}

fs.mkdirSync(LOG_DIR, { recursive: true });

function loggerDateString() {
  return new Date().toISOString() + " ";
}

function appendToErrorLog(line: string) {
  const timestamp = new Date().toISOString();
  try {
    fs.appendFileSync(ERROR_LOG, `${timestamp} ${line}\n`);
  } catch {
    // never let file I/O break the process
  }
}

class Logger {
  instanceId: string;
  logLevel: string;

  constructor() {
    this.instanceId = '';
    this.logLevel = 'DEBUG';
  }

  init(instanceId: string) {
    this.instanceId = instanceId;
  }

  setLogLevel(level: string) {
    this.logLevel = level;
  }

  log(level: string, message: any) {
    const levels = ["DEBUG", "INFO", "WARN", "ERROR"];
    if (levels.indexOf(level) >= levels.indexOf(this.logLevel)) {
      console.log(`${loggerDateString()}[${this.instanceId}] [${level}] ${message}`);
    }
  }

  debug(message: string) {
    this.log("DEBUG", message);
  }

  info(message: string) {
    this.log("INFO", message);
  }

  warn(message: string) {
    this.log("WARN", message);
  }

  command(entry: CommandLogEntry) {
    try {
      fs.appendFileSync(COMMAND_LOG, JSON.stringify({ timestamp: new Date().toISOString(), ...entry }) + '\n');
    } catch {
      // never let file I/O break the process
    }
  }

  error(message: any) {
    const levels = ["DEBUG", "INFO", "WARN", "ERROR"];
    if (levels.indexOf("ERROR") >= levels.indexOf(this.logLevel)) {
      const prefix = `[${this.instanceId}] [ERROR] `;
      const text = message instanceof Error
        ? (message.stack ?? message.message)
        : String(message);
      console.error(`${loggerDateString()}${prefix}${text}`);
      appendToErrorLog(`${prefix}${text}`);
    }
  }
}

const logger = new Logger();
export default logger;
