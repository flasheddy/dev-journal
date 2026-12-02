import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRadarPayload } from '../../src/lib/radar';
import type { Reporter } from './content';

export function checkRadarSnapshot(root: string, fail: Reporter): number {
  const file = join(root, 'src/data/events.json');
  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(
      `src/data/events.json: unable to read or parse JSON (${
        error instanceof Error ? error.message : String(error)
      })`,
    );
    return 0;
  }

  const result = parseRadarPayload(parsed);
  if (!result.ok) {
    for (const error of result.errors) {
      fail(`src/data/events.json: ${error}`);
    }
    return 0;
  }

  return result.payload.events.length;
}
