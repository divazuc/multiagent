import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../out');
