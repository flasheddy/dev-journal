import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { slugifyTag } from './tags';

export const RADAR_URL =
  'https://raw.githubusercontent.com/flasheddy/tech-event-radar/main/data/events.json';
export const RADAR_FALLBACK_PATH = 'src/data/events.json';
export const RADAR_FETCH_TIMEOUT_MS = 2500;

export const RADAR_TOPICS = [
  { slug: 'ai-agents', label: 'AI Agents' },
  { slug: 'data-engineering', label: 'Data Engineering' },
  { slug: 'backend-systems', label: 'Backend Systems' },
] as const;

export type RadarEvent = {
  id: string;
  title: string;
  start: string;
  source_url: string;
  topics: string[];
  format: string;
  is_online: boolean;
  venue_name?: string;
  address?: string;
};

export type RadarPayload = {
  generated_at: string;
  events: RadarEvent[];
};

export type RadarValidationResult =
  { ok: true; payload: RadarPayload } | { ok: false; errors: string[] };

export type RadarScope = 'online-hybrid' | 'all';
export type RadarLoadSource = 'remote' | 'fallback';
export type RadarFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type RadarLoadResult = {
  generatedAt: string;
  events: RadarEvent[];
  source: RadarLoadSource;
};

export type RadarLoadOptions = {
  mode?: 'remote' | 'snapshot';
  fetcher?: RadarFetcher;
  timeoutMs?: number;
  fallbackText?: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isParsableDate(value: string, allowDateOnly: boolean): boolean {
  if (allowDateOnly && ISO_DATE.test(value)) {
    return !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`));
  }
  if (!ISO_DATETIME.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

function isAllowedSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeFormat(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

function readTopics(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const topics: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) return undefined;
    const topic = item.trim();
    const slug = slugifyTag(topic);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    topics.push(topic);
  }

  return topics;
}

function readOptionalString(value: unknown, label: string, errors: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isNonEmptyString(value)) {
    errors.push(`${label} must be a non-empty string when present`);
    return undefined;
  }
  return value.trim();
}

export function parseRadarPayload(value: unknown): RadarValidationResult {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { ok: false, errors: ['payload must be an object'] };
  }

  const generatedAt = value.generated_at;
  if (!isNonEmptyString(generatedAt) || !isParsableDate(generatedAt, false)) {
    errors.push('generated_at must be an ISO 8601 date-time with a timezone');
  }

  const rawEvents = value.events;
  if (!Array.isArray(rawEvents)) {
    errors.push('events must be an array');
    return { ok: false, errors };
  }
  if (rawEvents.length === 0) {
    errors.push('events must contain at least one event');
    return { ok: false, errors };
  }

  const events: RadarEvent[] = [];
  const ids = new Set<string>();

  rawEvents.forEach((rawEvent, index) => {
    const label = `events[${index}]`;
    const eventErrors: string[] = [];

    if (!isRecord(rawEvent)) {
      errors.push(`${label} must be an object`);
      return;
    }

    const id = isNonEmptyString(rawEvent.id) ? rawEvent.id.trim() : undefined;
    if (!id) eventErrors.push(`${label}.id must be a non-empty string`);
    if (id && ids.has(id)) eventErrors.push(`${label}.id duplicates ${JSON.stringify(id)}`);

    const title = isNonEmptyString(rawEvent.title) ? rawEvent.title.trim() : undefined;
    if (!title) eventErrors.push(`${label}.title must be a non-empty string`);

    const start = isNonEmptyString(rawEvent.start) ? rawEvent.start.trim() : undefined;
    if (!start || !isParsableDate(start, true)) {
      eventErrors.push(`${label}.start must be an ISO 8601 date or date-time`);
    }

    const sourceUrl =
      isNonEmptyString(rawEvent.source_url) && isAllowedSourceUrl(rawEvent.source_url.trim())
        ? rawEvent.source_url.trim()
        : undefined;
    if (!sourceUrl) {
      eventErrors.push(`${label}.source_url must be an absolute http(s) URL`);
    }

    const topics = readTopics(rawEvent.topics);
    if (!topics) {
      eventErrors.push(`${label}.topics must be an array of non-empty strings`);
    }

    const format = isNonEmptyString(rawEvent.format) ? normalizeFormat(rawEvent.format) : undefined;
    if (!format) eventErrors.push(`${label}.format must be a non-empty string`);

    const isOnline = rawEvent.is_online;
    if (typeof isOnline !== 'boolean') {
      eventErrors.push(`${label}.is_online must be a boolean`);
    }

    const venueName = readOptionalString(rawEvent.venue_name, `${label}.venue_name`, eventErrors);
    const address = readOptionalString(rawEvent.address, `${label}.address`, eventErrors);

    if (eventErrors.length > 0) {
      errors.push(...eventErrors);
      return;
    }

    if (id && title && start && sourceUrl && topics && format && typeof isOnline === 'boolean') {
      events.push({
        id,
        title,
        start,
        source_url: sourceUrl,
        topics,
        format,
        is_online: isOnline,
        ...(venueName ? { venue_name: venueName } : {}),
        ...(address ? { address } : {}),
      });
      ids.add(id);
    }
  });

  if (errors.length > 0) return { ok: false, errors };

  if (!isNonEmptyString(generatedAt)) {
    return { ok: false, errors: ['generated_at must be a non-empty ISO date-time'] };
  }

  return {
    ok: true,
    payload: {
      generated_at: generatedAt.trim(),
      events,
    },
  };
}

export function radarTopicSlug(topic: string): string {
  return slugifyTag(topic);
}

export function radarTopicLabel(topic: string): string {
  const normalized = radarTopicSlug(topic);
  const known = RADAR_TOPICS.find((entry) => entry.slug === normalized);
  if (known) return known.label;

  return topic
    .trim()
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function isDefaultRadarEvent(event: RadarEvent): boolean {
  return event.is_online || event.format === 'hybrid';
}

export function formatRadarDate(start: string, month: 'short' | 'long' = 'short'): string {
  const datePart = start.slice(0, 10);
  if (!ISO_DATE.test(datePart)) return start;

  const date = new Date(`${datePart}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf())) return start;

  return new Intl.DateTimeFormat('en-US', {
    month,
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function selectRadarEvents(
  events: readonly RadarEvent[],
  filters: { scope?: RadarScope; topic?: string } = {},
): RadarEvent[] {
  const scope = filters.scope ?? 'online-hybrid';
  const topic = filters.topic ?? 'all';

  return events.filter((event) => {
    const scopeMatches = scope === 'all' || isDefaultRadarEvent(event);
    const topicMatches =
      topic === 'all' || event.topics.some((entry) => radarTopicSlug(entry) === topic);
    return scopeMatches && topicMatches;
  });
}

function sortRadarEvents(events: readonly RadarEvent[]): RadarEvent[] {
  return [...events].sort((a, b) => {
    const byStart = Date.parse(a.start) - Date.parse(b.start);
    return byStart !== 0 ? byStart : a.id.localeCompare(b.id);
  });
}

function defaultMode(): 'remote' | 'snapshot' {
  if (process.env.RADAR_SNAPSHOT === '1') return 'snapshot';
  if (process.env.RADAR_LIVE === '1') return 'remote';
  return import.meta.env?.PROD ? 'remote' : 'snapshot';
}

function readFallbackText(): string {
  const path = resolve(process.cwd(), RADAR_FALLBACK_PATH);
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(
      `Unable to read radar fallback ${RADAR_FALLBACK_PATH}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function loadFallback(options: RadarLoadOptions): RadarLoadResult {
  const text = options.fallbackText ?? readFallbackText();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Radar fallback ${RADAR_FALLBACK_PATH} is invalid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const result = parseRadarPayload(parsed);
  if (!result.ok) {
    throw new Error(
      `Radar fallback ${RADAR_FALLBACK_PATH} failed validation: ${result.errors.join('; ')}`,
    );
  }

  return {
    generatedAt: result.payload.generated_at,
    events: sortRadarEvents(result.payload.events),
    source: 'fallback',
  };
}

async function fetchRemote(fetcher: RadarFetcher, timeoutMs: number): Promise<RadarPayload> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetcher(RADAR_URL, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`live feed returned HTTP ${response.status}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await response.text());
    } catch {
      throw new Error('live feed is not valid JSON');
    }

    const result = parseRadarPayload(parsed);
    if (!result.ok) {
      throw new Error(`live feed failed validation: ${result.errors.slice(0, 3).join('; ')}`);
    }

    return result.payload;
  } finally {
    clearTimeout(timeout);
  }
}

export async function loadRadarEvents(options: RadarLoadOptions = {}): Promise<RadarLoadResult> {
  const mode = options.mode ?? defaultMode();
  if (mode === 'snapshot') {
    return loadFallback(options);
  }

  try {
    const payload = await fetchRemote(
      options.fetcher ?? fetch,
      options.timeoutMs ?? RADAR_FETCH_TIMEOUT_MS,
    );

    return {
      generatedAt: payload.generated_at,
      events: sortRadarEvents(payload.events),
      source: 'remote',
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[radar] ${reason}; falling back to ${RADAR_FALLBACK_PATH}`);
    return loadFallback(options);
  }
}
