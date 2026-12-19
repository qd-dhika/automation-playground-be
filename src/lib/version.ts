import { readFileSync } from 'fs';
import path from 'path';

// From package.json, which sits one folder above src/ and dist/, so it is right however the server is started
const file = path.join(__dirname, '..', '..', 'package.json');
let cached: string | undefined;

export function appVersion(): string {
  cached ??= (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
  return cached;
}
