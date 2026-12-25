import { beforeEach, describe, expect, it, vi } from 'vitest';

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

describe('api client behavior', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it('throws ApiError and triggers unauthorized handler on 401 json errors', async () => {
		const api = await import('$lib/api');
		const onUnauthorized = vi.fn();
		api.setUnauthorizedHandler(onUnauthorized);

		const fetcher = vi.fn(async () => jsonResponse({ message: 'Unauthorized' }, 401));
		await expect(api.getWorkouts(fetcher as unknown as typeof fetch)).rejects.toMatchObject({
			name: 'ApiError',
			status: 401,
			message: 'Unauthorized'
		});
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it('uses text error body when json is unavailable', async () => {
		const { getBackups } = await import('$lib/api');
		const fetcher = vi.fn(
			async () =>
				new Response('backup endpoint down', {
					status: 503,
					headers: { 'content-type': 'text/plain' }
				})
		);

		await expect(getBackups(fetcher as unknown as typeof fetch)).rejects.toMatchObject({
			name: 'ApiError',
			status: 503,
			message: 'backup endpoint down'
		});
	});

	it('returns undefined for 204 responses', async () => {
		const { cancelWorkout } = await import('$lib/api');
		const fetcher = vi.fn(async () => new Response(null, { status: 204 }));

		await expect(cancelWorkout(9, fetcher as unknown as typeof fetch)).resolves.toBeUndefined();
	});

	it('treats empty success bodies as void but rejects non-empty non-JSON (F-LOW-3)', async () => {
		const { authLogout } = await import('$lib/api');

		// A non-empty, non-JSON 2xx (e.g. an intercepting proxy's HTML/text page)
		// must throw — it did not come from the backend, so callers (like the
		// reconnect sync) must not treat it as a completed write.
		const textFetcher = vi.fn(
			async () =>
				new Response('ok', {
					status: 200,
					headers: { 'content-type': 'text/plain' }
				})
		);
		await expect(authLogout(textFetcher as unknown as typeof fetch)).rejects.toThrow();

		// A genuinely empty body (any content-type) is an acceptable void success.
		const emptyTextFetcher = vi.fn(
			async () =>
				new Response('', {
					status: 200,
					headers: { 'content-type': 'text/plain' }
				})
		);
		await expect(authLogout(emptyTextFetcher as unknown as typeof fetch)).resolves.toBeUndefined();

		const emptyJsonFetcher = vi.fn(
			async () =>
				new Response('', {
					status: 200,
					headers: { 'content-type': 'application/json' }
				})
		);
		await expect(authLogout(emptyJsonFetcher as unknown as typeof fetch)).resolves.toBeUndefined();
	});

	it('sends the session to leave out and what is tracked, on a browser without URLSearchParams.size too', async () => {
		const { getExerciseStanding } = await import('$lib/api');
		const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size');
		// Safari before 17 has no `size`.
		Reflect.deleteProperty(URLSearchParams.prototype, 'size');
		const seen: string[] = [];
		const fetcher = vi.fn(async (input: URL | RequestInfo) => {
			seen.push(String(input));
			return jsonResponse({ sessions: 0 });
		});

		try {
			await getExerciseStanding(
				'Bench & Press/5',
				{ excludeWorkoutId: 9, tracks: 'reps,weight' },
				fetcher as unknown as typeof fetch
			);
			await getExerciseStanding('Plank', {}, fetcher as unknown as typeof fetch);
		} finally {
			if (size) Object.defineProperty(URLSearchParams.prototype, 'size', size);
		}

		expect(seen[0]).toMatch(
			/\/api\/exercises\/standing\/Bench%20%26%20Press%2F5\?exclude_workout_id=9&tracks=reps%2Cweight$/
		);
		expect(seen[1]).toMatch(/\/api\/exercises\/standing\/Plank$/);
	});

	it('encodes exercise type params and maps the response for getLastExerciseData', async () => {
		const { getLastExerciseData, getVolumeStats, getExerciseProgress, getProgressOverview } =
			await import('$lib/api');
		const seenUrls: string[] = [];

		const fetcher = vi.fn(async (input: URL | RequestInfo) => {
			seenUrls.push(String(input));
			return jsonResponse({
				exercise: {
					id: 4,
					workout_id: 1,
					exercise_type: 'Bench & Press/5',
					start_time: '2026-01-01T10:00:00.000Z',
					end_time: '2026-01-01T10:20:00.000Z'
				},
				sets: [{ id: 7, exercise_id: 4, reps: 5, weight: 80 }]
			});
		});

		const exerciseType = 'Bench & Press/5';
		const result = await getLastExerciseData(
			exerciseType,
			{ excludeWorkoutId: 99 },
			fetcher as unknown as typeof fetch
		);
		expect(result?.exercise.exercise_type).toBe(exerciseType);
		expect(result?.sets).toHaveLength(1);

		const encoded = encodeURIComponent(exerciseType);
		expect(seenUrls[0]).toContain(`/api/exercises/last/${encoded}`);
		expect(seenUrls[0]).toContain('exclude_workout_id=99');

		const volumeFetcher = vi.fn(async (input: URL | RequestInfo) => {
			seenUrls.push(String(input));
			return jsonResponse({
				weekly_volume: [],
				monthly_volume: [],
				personal_records: { all_time_max_weight: 0, max_volume: 0, estimated_max_1rm: 0 }
			});
		});
		await getVolumeStats(
			exerciseType,
			{ excludeWorkoutId: 42 },
			volumeFetcher as unknown as typeof fetch
		);
		expect(seenUrls[1]).toContain(`exercise_type=${encoded}`);
		expect(seenUrls[1]).toContain('exclude_workout_id=42');

		const progressFetcher = vi.fn(async (input: URL | RequestInfo) => {
			seenUrls.push(String(input));
			return jsonResponse([]);
		});
		await getExerciseProgress(exerciseType, progressFetcher as unknown as typeof fetch);
		expect(seenUrls[2]).toContain(`/api/progress/exercise/${encoded}`);

		const overviewFetcher = vi.fn(async (input: URL | RequestInfo) => {
			seenUrls.push(String(input));
			return jsonResponse({ last_7_days: {}, last_30_days: {}, recent_prs: [], recent_bests: [] });
		});
		await getProgressOverview(overviewFetcher as unknown as typeof fetch);
		expect(seenUrls[3]).toContain('/api/progress/overview?timezone_offset_minutes=');
	});

	it('creates, lists, rotates, and revokes MCP personal tokens through the API client', async () => {
		const { createMcpToken, getMcpTokens, rotateMcpToken, revokeMcpToken } =
			await import('$lib/api');
		const seen: Array<{ url: string; init?: RequestInit }> = [];
		const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
			seen.push({ url: String(input), init });
			if (seen.length === 1) {
				return jsonResponse(
					{
						id: 4,
						token: 'smcp_test',
						name: 'Claude Desktop',
						scopes: ['workouts.read', 'progress.read'],
						expires_at: '2026-02-01T00:00:00.000Z'
					},
					201
				);
			}
			if (seen.length === 2) {
				return jsonResponse([
					{
						id: 4,
						name: 'Claude Desktop',
						scopes: ['workouts.read', 'progress.read'],
						expires_at: '2026-02-01T00:00:00.000Z',
						revoked_at: null,
						last_used_at: null,
						created_at: '2026-01-01T00:00:00.000Z'
					}
				]);
			}
			if (seen.length === 3) {
				return jsonResponse(
					{
						id: 5,
						token: 'smcp_rotated',
						name: 'Claude Desktop',
						scopes: ['workouts.read', 'progress.read'],
						expires_at: '2026-03-01T00:00:00.000Z'
					},
					201
				);
			}
			return new Response(null, { status: 204 });
		});

		await expect(
			createMcpToken(
				{
					name: 'Claude Desktop',
					scopes: ['workouts.read', 'progress.read'],
					expires_in_days: 30
				},
				fetcher as unknown as typeof fetch
			)
		).resolves.toMatchObject({
			token: 'smcp_test',
			name: 'Claude Desktop'
		});
		await expect(getMcpTokens(fetcher as unknown as typeof fetch)).resolves.toHaveLength(1);
		await expect(rotateMcpToken(4, fetcher as unknown as typeof fetch)).resolves.toMatchObject({
			token: 'smcp_rotated',
			id: 5
		});
		await expect(revokeMcpToken(4, fetcher as unknown as typeof fetch)).resolves.toBeUndefined();

		expect(seen[0].url).toContain('/api/mcp/tokens');
		expect(seen[0].init?.method).toBe('POST');
		expect(seen[1].url).toContain('/api/mcp/tokens');
		expect(seen[2].url).toContain('/api/mcp/tokens/4/rotate');
		expect(seen[2].init?.method).toBe('POST');
		expect(seen[3].url).toContain('/api/mcp/tokens/4/revoke');
		expect(seen[3].init?.method).toBe('POST');
	});
});
