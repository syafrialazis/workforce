import { join } from 'node:path';

// Child CLIs load dotenv independently of Vitest. Use an unused path inside
// the caller's private temporary directory and pass only OS settings.
export function testProcessEnv(directory: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    DOTENV_CONFIG_PATH: join(directory, 'no-env'),
  };
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(PATH|SystemRoot|TEMP|TMP|HOME|USERPROFILE|LOCALAPPDATA)$/i.test(key)) env[key] = value;
  }
  return env;
}
