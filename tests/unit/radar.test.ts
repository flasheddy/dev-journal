import { describe, expect, spyOn, test } from 'bun:test';
import {
  formatRadarDate,
  isDefaultRadarEvent,
  loadRadarEvents,
  parseRadarPayload,
  radarTopicLabel,
  selectRadarEvents,
  type RadarEvent,
} from '../../src/lib/radar';

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'event:one',
    title: 'Event one',
    start: '2026-12-03T00:00:00-08:00',
    source_url: 'https://example.com/event-one',
    topics: ['data-engineering'],
    format: 'online',
    is_online: true,
    ...overrides,
  };
}

function payload(events: readonly Record<string, unknown>[] = [event()]): Record<string, unknown> {
  return {
    generated_at: '2026-12-02T00:00:00Z',
    events,
  };
}

function parsedEvents(): RadarEvent[] {
  const result = parseRadarPayload(
    payload([
      event(),
      event({
        id: 'event:two',
        title: 'Event two',
        start: '2026-12-09T00:00:00+01:00',
        source_url: 'https://example.com/event-two',
        topics: ['ai-agents'],
        format: 'in_person',
        is_online: false,
      }),
      event({
        id: 'event:three',
        title: 'Event three',
        start: '2026-12-11T00:00:00+01:00',
        source_url: 'https://example.com/event-three',
        topics: ['data-engineering', 'ai-agents'],
        format: 'hybrid',
        is_online: false,
      }),
    ]),
  );

  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.payload.events;
}

describe('parseRadarPayload', () => {
  test('accepts http and https URLs and normalizes formats', () => {
    const result = parseRadarPayload(
      payload([
        event({
          source_url: 'http://example.com/event-one',
          format: 'in_person',
          venue_name: null,
        }),
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.events[0]?.source_url).toBe('http://example.com/event-one');
    expect(result.payload.events[0]?.format).toBe('in-person');
    expect(result.payload.events[0]?.venue_name).toBeUndefined();
  });

  test('ignores unknown upstream fields', () => {
    const result = parseRadarPayload(payload([event({ description: 'ignored', end: null })]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.events).toHaveLength(1);
  });

  test('rejects non-object payloads and empty event lists', () => {
    expect(parseRadarPayload([]).ok).toBe(false);
    expect(parseRadarPayload(payload([])).ok).toBe(false);
  });

  test('rejects malformed required fields', () => {
    const result = parseRadarPayload(
      payload([
        event({
          title: '',
          start: 'not-a-date',
          topics: [7],
          format: '',
          is_online: 'yes',
        }),
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((error) => error.includes('title'))).toBe(true);
    expect(result.errors.some((error) => error.includes('start'))).toBe(true);
    expect(result.errors.some((error) => error.includes('topics'))).toBe(true);
    expect(result.errors.some((error) => error.includes('format'))).toBe(true);
    expect(result.errors.some((error) => error.includes('is_online'))).toBe(true);
  });

  test('rejects unsafe URLs and duplicate ids', () => {
    const unsafe = parseRadarPayload(payload([event({ source_url: 'javascript:alert(1)' })]));
    expect(unsafe.ok).toBe(false);
    if (!unsafe.ok) {
      expect(unsafe.errors.some((error) => error.includes('source_url'))).toBe(true);
    }

    const duplicate = parseRadarPayload(
      payload([event(), event({ id: 'event:one', title: 'Duplicate' })]),
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.errors.some((error) => error.includes('duplicates'))).toBe(true);
    }
  });

  test('rejects invalid generated_at timestamps', () => {
    const data = payload();
    data.generated_at = '2026-12-02';

    const result = parseRadarPayload(data);
    expect(result.ok).toBe(false);
  });
});

describe('radar filtering and display helpers', () => {
  test('defaults to online and hybrid events', () => {
    const events = parsedEvents();

    expect(events.filter(isDefaultRadarEvent).map((entry) => entry.id)).toEqual([
      'event:one',
      'event:three',
    ]);
    expect(selectRadarEvents(events).map((entry) => entry.id)).toEqual([
      'event:one',
      'event:three',
    ]);
    expect(selectRadarEvents(events, { scope: 'all' })).toHaveLength(3);
  });

  test('filters by topic and combines with scope', () => {
    const events = parsedEvents();

    expect(selectRadarEvents(events, { topic: 'ai-agents' }).map((entry) => entry.id)).toEqual([
      'event:three',
    ]);
    expect(
      selectRadarEvents(events, { scope: 'all', topic: 'ai-agents' }).map((entry) => entry.id),
    ).toEqual(['event:two', 'event:three']);
  });

  test('formats dates from the ISO calendar prefix', () => {
    expect(formatRadarDate('2026-12-09T00:00:00+01:00')).toBe('Dec 9, 2026');
    expect(formatRadarDate('2026-12-09T00:00:00-08:00')).toBe('Dec 9, 2026');
  });

  test('labels known and unknown topics', () => {
    expect(radarTopicLabel('ai-agents')).toBe('AI Agents');
    expect(radarTopicLabel('edge-computing')).toBe('Edge Computing');
  });
});

describe('loadRadarEvents', () => {
  const fallbackText = JSON.stringify(payload());

  test('loads a valid remote payload', async () => {
    const remote = payload([event({ id: 'remote:event', title: 'Remote event' })]);
    const result = await loadRadarEvents({
      mode: 'remote',
      fallbackText,
      fetcher: async () => new Response(JSON.stringify(remote), { status: 200 }),
    });

    expect(result.source).toBe('remote');
    expect(result.events[0]?.id).toBe('remote:event');
  });

  test('falls back on non-OK responses and invalid payloads', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const failed = await loadRadarEvents({
        mode: 'remote',
        fallbackText,
        fetcher: async () => new Response('unavailable', { status: 503 }),
      });
      expect(failed.source).toBe('fallback');
      expect(failed.events).toHaveLength(1);

      const invalid = await loadRadarEvents({
        mode: 'remote',
        fallbackText,
        fetcher: async () =>
          new Response(JSON.stringify({ generated_at: '2026-12-02T00:00:00Z', events: [] })),
      });
      expect(invalid.source).toBe('fallback');
    } finally {
      warn.mockRestore();
    }
  });

  test('does not fetch in snapshot mode', async () => {
    let fetched = false;
    const result = await loadRadarEvents({
      mode: 'snapshot',
      fallbackText,
      fetcher: async () => {
        fetched = true;
        return new Response('{}');
      },
    });

    expect(fetched).toBe(false);
    expect(result.source).toBe('fallback');
  });

  test('throws when the fallback snapshot is invalid', async () => {
    let error: unknown;
    try {
      await loadRadarEvents({ mode: 'snapshot', fallbackText: '{}' });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error instanceof Error ? error.message : String(error)).toMatch(/fallback/);
  });
});
