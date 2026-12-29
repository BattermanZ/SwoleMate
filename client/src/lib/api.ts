import { needsIdentityCheck, redirectIfAccountChanged } from './auth/scope';
import type {
	Workout,
	Exercise,
	Set,
	CreateWorkoutRequest,
	UpdateWorkoutRequest,
	UpdateWorkoutTimesRequest,
	CreateExerciseRequest,
	UpdateExerciseRequest,
	CreateSetRequest,
	CreateWorkoutTemplateRequest,
	ExerciseList,
	ExercisePage,
	ExerciseStanding,
	StartWorkoutFromTemplateRequest,
	UpdateWorkoutTemplateRequest,
	RestTime,
	SessionPlan,
	WorkoutTemplate,
	WorkoutTemplateDetail
} from './types';
import { config } from './config';

const API_BASE = config.apiUrl;
type Fetcher = typeof fetch;

export class ApiError extends Error {
	readonly status: number;
	/** The JSON the server answered with, when it sent any: a refusal can say more than its message. */
	readonly body: unknown;

	constructor(status: number, message: string, body: unknown = null) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.body = body;
	}
}

export function isApiError(e: unknown): e is ApiError {
	return e instanceof ApiError;
}

export function isUnauthorized(e: unknown): boolean {
	return isApiError(e) && e.status === 401;
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
	unauthorizedHandler = handler;
}

// Ceiling on any single request. A fetch against a dead socket (common the
// instant connectivity flaps back) can otherwise hang indefinitely and wedge the
// reconnect sync loop / stall writes (F-MED-7). Generous enough for normal API
// calls; callers needing longer (or none) can pass their own signal.
const REQUEST_TIMEOUT_MS = 30_000;

function requestTimeoutSignal(): AbortSignal | undefined {
	if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
		return AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	}
	return undefined;
}

// JSON headers plus an optional Idempotency-Key so a retried offline-sync create
// (whose original response was lost) is deduped server-side instead of creating a
// duplicate workout/exercise (F-HIGH-3).
function idempotencyHeaders(idempotencyKey?: string): Record<string, string> {
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
	return headers;
}

// A login cookie can change before another tab publishes its account.
export async function sendWrite(fetcher: Fetcher, url: string, init: RequestInit) {
	if (redirectIfAccountChanged()) throw new Error('Account changed.');
	if (needsIdentityCheck()) {
		const user = await authMe(fetcher);
		if (redirectIfAccountChanged(user.id)) throw new Error('Account changed.');
	}
	return fetcher(url, init);
}

function withCredentials(init: RequestInit | undefined): RequestInit {
	if (redirectIfAccountChanged()) throw new Error('Account changed.');
	const base: RequestInit = { credentials: 'include', ...init };
	if (!base.signal) {
		const signal = requestTimeoutSignal();
		if (signal) base.signal = signal;
	}
	return base;
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		const contentType = response.headers.get('content-type') ?? '';
		let message = `HTTP error! status: ${response.status}`;
		let body: unknown = null;

		if (contentType.includes('application/json')) {
			const error = (await response.json().catch(() => null)) as {
				message?: string;
				error?: string;
			} | null;
			message = error?.message || error?.error || message;
			body = error;
		} else {
			const text = await response.text().catch(() => '');
			if (text.trim()) message = text;
		}

		if (response.status === 401 && !redirectIfAccountChanged()) unauthorizedHandler?.();
		throw new ApiError(response.status, message, body);
	}

	if (response.status === 204) {
		return undefined as T;
	}

	const contentType = response.headers.get('content-type') ?? '';
	const text = await response.text().catch(() => '');

	if (!contentType.includes('application/json')) {
		// A 2xx carrying a non-empty, non-JSON body (e.g. an intercepting proxy's
		// HTML page) never reached the backend as a real write. Reject it instead of
		// reporting a successful no-payload write, so callers like the reconnect sync
		// don't delete their retry copy after a write that didn't actually happen
		// (F-LOW-3). A genuinely empty body stays an acceptable void success.
		if (text.trim()) {
			throw new ApiError(
				response.status,
				`Unexpected non-JSON response (content-type: ${contentType || 'none'})`
			);
		}
		return undefined as T;
	}

	// Defensive: some endpoints may return an empty body with 200/201.
	if (!text.trim()) return undefined as T;
	return JSON.parse(text) as T;
}

export async function createWorkout(
	workout: CreateWorkoutRequest,
	fetcher: Fetcher = fetch,
	idempotencyKey?: string
): Promise<{ id: number }> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/workouts`,
		withCredentials({
			method: 'POST',
			headers: idempotencyHeaders(idempotencyKey),
			body: JSON.stringify(workout)
		})
	);
	return handleResponse(response);
}

export async function saveWorkoutNotes(id: number, notes: string): Promise<void> {
	const response = await sendWrite(
		fetch,
		`${API_BASE}/api/workouts/${id}/notes`,
		withCredentials({
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ notes })
		})
	);
	return handleResponse(response);
}

export async function endWorkout(
	id: number,
	endTime: UpdateWorkoutRequest,
	fetcher: Fetcher = fetch
): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/workouts/${id}/end`,
		withCredentials({
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(endTime)
		})
	);
	return handleResponse(response);
}

export async function updateWorkoutTimes(
	id: number,
	times: UpdateWorkoutTimesRequest,
	fetcher: Fetcher = fetch
): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/workouts/${id}/times`,
		withCredentials({
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(times)
		})
	);
	return handleResponse(response);
}

export async function getWorkout(
	id: number,
	fetcher: Fetcher = fetch
): Promise<{
	workout: Workout;
	exercises: Array<{ exercise: Exercise; sets: Set[] }>;
	/** The plan the session was started from. Absent for a session started without one. */
	plan?: SessionPlan;
}> {
	const response = await fetcher(`${API_BASE}/api/workouts/${id}`, withCredentials(undefined));
	return handleResponse(response);
}

export async function createExercise(
	workoutId: number,
	exercise: CreateExerciseRequest,
	fetcher: Fetcher = fetch,
	idempotencyKey?: string
): Promise<{ id: number }> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/workouts/${workoutId}/exercises`,
		withCredentials({
			method: 'POST',
			headers: idempotencyHeaders(idempotencyKey),
			body: JSON.stringify(exercise)
		})
	);
	return handleResponse(response);
}

export async function endExercise(
	id: number,
	endTime: UpdateExerciseRequest,
	fetcher: Fetcher = fetch
): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/exercises/${id}/end`,
		withCredentials({
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(endTime)
		})
	);
	return handleResponse(response);
}

export async function createSet(
	exerciseId: number,
	set: CreateSetRequest,
	fetcher: Fetcher = fetch
): Promise<Set> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/exercises/${exerciseId}/sets`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(set)
		})
	);
	return handleResponse(response);
}

export async function replaceSets(
	exerciseId: number,
	sets: CreateSetRequest[],
	fetcher: Fetcher = fetch
): Promise<Set[]> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/exercises/${exerciseId}/sets`,
		withCredentials({
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(sets)
		})
	);
	return handleResponse(response);
}

export async function getWorkouts(fetcher: Fetcher = fetch): Promise<Workout[]> {
	const response = await fetcher(`${API_BASE}/api/workouts`, withCredentials(undefined));
	return handleResponse(response);
}

export async function getWorkoutTemplates(fetcher: Fetcher = fetch): Promise<WorkoutTemplate[]> {
	const response = await fetcher(`${API_BASE}/api/templates`, withCredentials(undefined));
	return handleResponse(response);
}

export async function getWorkoutTemplate(
	id: number,
	fetcher: Fetcher = fetch
): Promise<WorkoutTemplateDetail> {
	const response = await fetcher(`${API_BASE}/api/templates/${id}`, withCredentials(undefined));
	return handleResponse(response);
}

/**
 * Saves a new plan. Under a key the server makes one plan however often the
 * request arrives, and answers each time with the plan the first one made.
 */
export async function createWorkoutTemplate(
	template: CreateWorkoutTemplateRequest,
	fetcher: Fetcher = fetch,
	idempotencyKey?: string
): Promise<WorkoutTemplateDetail> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/templates`,
		withCredentials({
			method: 'POST',
			headers: idempotencyHeaders(idempotencyKey),
			body: JSON.stringify(template)
		})
	);
	return handleResponse(response);
}

export async function updateWorkoutTemplate(
	id: number,
	template: UpdateWorkoutTemplateRequest,
	fetcher: Fetcher = fetch
): Promise<WorkoutTemplateDetail> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/templates/${id}`,
		withCredentials({
			method: 'PUT',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(template)
		})
	);
	return handleResponse(response);
}

export async function deleteWorkoutTemplate(id: number, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/templates/${id}`,
		withCredentials({
			method: 'DELETE',
			headers: {
				'Content-Type': 'application/json'
			}
		})
	);
	return handleResponse(response);
}

/**
 * Starts a session from a plan. The server takes its copy of the plan and
 * creates no exercise. With a key, a start sent again is the same session.
 */
export async function startWorkoutFromTemplate(
	id: number,
	payload: StartWorkoutFromTemplateRequest,
	fetcher: Fetcher = fetch,
	idempotencyKey?: string
): Promise<{ id: number }> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/templates/${id}/start`,
		withCredentials({
			method: 'POST',
			headers: idempotencyHeaders(idempotencyKey),
			body: JSON.stringify(payload)
		})
	);
	return handleResponse(response);
}

export async function getExerciseTypes(fetcher: Fetcher = fetch): Promise<string[]> {
	const response = await fetcher(`${API_BASE}/api/exercises/types`, withCredentials(undefined));
	return handleResponse(response);
}

export interface LastExerciseData {
	/** Of the session, which can be changed afterwards. The exercise keeps the time it was logged at. */
	session_start: string;
	exercise: Exercise;
	sets: Set[];
}

export async function getLastExerciseData(
	exerciseType: string,
	options: { excludeWorkoutId?: number } = {},
	fetcher: Fetcher = fetch
): Promise<LastExerciseData | null> {
	const query =
		options.excludeWorkoutId != null ? `?exclude_workout_id=${options.excludeWorkoutId}` : '';
	const response = await fetcher(
		`${API_BASE}/api/exercises/last/${encodeURIComponent(exerciseType)}${query}`,
		withCredentials(undefined)
	);
	return handleResponse<LastExerciseData | null>(response);
}

/**
 * Where an exercise stands before the session `excludeWorkoutId`. `tracks` is
 * what the exercise tracks in that session, as its tracking setting reads.
 */
export async function getExerciseStanding(
	exerciseType: string,
	options: { excludeWorkoutId?: number; tracks?: string } = {},
	fetcher: Fetcher = fetch
): Promise<ExerciseStanding> {
	const query = new URLSearchParams();
	if (options.excludeWorkoutId != null) {
		query.set('exclude_workout_id', String(options.excludeWorkoutId));
	}
	if (options.tracks) query.set('tracks', options.tracks);
	// Not `query.size`: Safari before 17 has none, and the whole query was lost.
	const text = query.toString();
	const suffix = text ? `?${text}` : '';
	const response = await fetcher(
		`${API_BASE}/api/exercises/standing/${encodeURIComponent(exerciseType)}${suffix}`,
		withCredentials(undefined)
	);
	return handleResponse(response);
}

/** Everything about one exercise. A name the account never logged answers 404. */
export async function getExercisePage(
	name: string,
	fetcher: Fetcher = fetch
): Promise<ExercisePage> {
	const response = await fetcher(
		`${API_BASE}/api/exercises/page?name=${encodeURIComponent(name)}`,
		withCredentials(undefined)
	);
	return handleResponse(response);
}

/** The rest times the person has chosen. An exercise that is not listed has none. */
export async function getRestTimes(fetcher: Fetcher = fetch): Promise<RestTime[]> {
	const response = await fetcher(
		`${API_BASE}/api/exercises/rest-times`,
		withCredentials(undefined)
	);
	return handleResponse(response);
}

/** Answers with the rest time that stands: another one when a newer choice was already there. */
export async function chooseRestTime(
	choice: { exercise_type: string; rest_seconds: number; chosen_at: string },
	fetcher: Fetcher = fetch
): Promise<RestTime> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/exercises/rest-times`,
		withCredentials({
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(choice)
		})
	);
	return handleResponse(response);
}

export async function cancelExercise(id: number, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/exercises/${id}`,
		withCredentials({
			method: 'DELETE',
			headers: {
				'Content-Type': 'application/json'
			}
		})
	);
	return handleResponse(response);
}

export async function cancelWorkout(id: number, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/workouts/${id}`,
		withCredentials({
			method: 'DELETE',
			headers: {
				'Content-Type': 'application/json'
			}
		})
	);
	return handleResponse(response);
}

export interface BackupInfo {
	filename: string;
	created_at: string;
	backup_type: 'Auto' | 'Manual';
}

export interface McpTokenSummary {
	id: number;
	name: string;
	scopes: string[];
	expires_at: string | null;
	revoked_at: string | null;
	last_used_at: string | null;
	created_at: string;
}

export interface CreatedMcpToken {
	id: number;
	token: string;
	name: string;
	scopes: string[];
	expires_at: string | null;
}

export async function getMcpTokens(fetcher: Fetcher = fetch): Promise<McpTokenSummary[]> {
	const response = await fetcher(`${API_BASE}/api/mcp/tokens`, withCredentials(undefined));
	return handleResponse(response);
}

export async function createMcpToken(
	args: { name: string; scopes: string[]; expires_in_days?: number },
	fetcher: Fetcher = fetch
): Promise<CreatedMcpToken> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/mcp/tokens`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(args)
		})
	);
	return handleResponse(response);
}

export async function revokeMcpToken(id: number, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/mcp/tokens/${id}/revoke`,
		withCredentials({
			method: 'POST'
		})
	);
	return handleResponse(response);
}

export async function rotateMcpToken(
	id: number,
	fetcher: Fetcher = fetch
): Promise<CreatedMcpToken> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/mcp/tokens/${id}/rotate`,
		withCredentials({
			method: 'POST'
		})
	);
	return handleResponse(response);
}

export async function getBackups(fetcher: Fetcher = fetch): Promise<BackupInfo[]> {
	const response = await fetcher(`${API_BASE}/api/backups`, withCredentials(undefined));
	return handleResponse(response);
}

export async function createBackup(fetcher: Fetcher = fetch): Promise<BackupInfo> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/backups`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			}
		})
	);
	return handleResponse(response);
}

export async function restoreBackup(filename: string, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/backups/${encodeURIComponent(filename)}/restore`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			}
		})
	);
	return handleResponse(response);
}

export async function deleteBackup(filename: string, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/backups/${encodeURIComponent(filename)}`,
		withCredentials({
			method: 'DELETE',
			headers: {
				'Content-Type': 'application/json'
			}
		})
	);
	return handleResponse(response);
}

/** Every exercise with its trend, and the latest new bests. */
export async function getExerciseList(fetcher: Fetcher = fetch): Promise<ExerciseList> {
	const response = await fetcher(`${API_BASE}/api/progress/exercises`, withCredentials(undefined));
	return handleResponse(response);
}

export type UserRole = 'admin' | 'user';
export interface PublicUser {
	id: number;
	username: string;
	role: UserRole;
	must_change_password: boolean;
}

export async function authMe(fetcher: Fetcher = fetch): Promise<PublicUser> {
	const response = await fetcher(`${API_BASE}/api/auth/me`, withCredentials(undefined));
	return handleResponse(response);
}

export async function authLogin(
	username: string,
	password: string,
	fetcher: Fetcher = fetch
): Promise<PublicUser> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/auth/login`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ username, password })
		})
	);
	const data = await handleResponse<{ status: 'ok'; user: PublicUser }>(response);
	return data.user;
}

export async function authLogout(fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/auth/logout`,
		withCredentials({
			method: 'POST'
		})
	);
	return handleResponse(response);
}

export async function authChangePassword(
	currentPassword: string,
	newPassword: string,
	fetcher: Fetcher = fetch
): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/auth/change-password`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ current_password: currentPassword, new_password: newPassword })
		})
	);
	return handleResponse(response);
}

export interface AdminUserListItem {
	id: number;
	username: string;
	role: UserRole;
	disabled_at: string | null;
}

export async function adminListUsers(fetcher: Fetcher = fetch): Promise<AdminUserListItem[]> {
	const response = await fetcher(`${API_BASE}/api/admin/users`, withCredentials(undefined));
	return handleResponse(response);
}

export async function adminCreateUser(
	args: { username: string; password: string; role?: UserRole },
	fetcher: Fetcher = fetch
): Promise<{ id: number }> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/admin/users`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(args)
		})
	);
	return handleResponse(response);
}

export async function adminDisableUser(id: number, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/admin/users/${id}/disable`,
		withCredentials({
			method: 'POST'
		})
	);
	return handleResponse(response);
}

export async function adminResetUserPassword(
	id: number,
	newPassword: string,
	fetcher: Fetcher = fetch
): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/admin/users/${id}/reset-password`,
		withCredentials({
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ new_password: newPassword })
		})
	);
	return handleResponse(response);
}

export async function adminDeleteUser(id: number, fetcher: Fetcher = fetch): Promise<void> {
	const response = await sendWrite(
		fetcher,
		`${API_BASE}/api/admin/users/${id}`,
		withCredentials({
			method: 'DELETE'
		})
	);
	return handleResponse(response);
}

export type ExerciseEntry = {
	tracking: import('./types').StandingMeasures[];
	name: string;
	sessions: number;
	plans: number;
	last: string | null;
};
export async function exerciseDirectory(): Promise<ExerciseEntry[]> {
	return handleResponse(
		await fetch(`${API_BASE}/api/exercises/directory`, withCredentials(undefined))
	);
}
export async function changeExerciseName(
	source: ExerciseEntry,
	to: string,
	target?: ExerciseEntry
): Promise<ExerciseEntry> {
	return handleResponse(
		await sendWrite(
			fetch,
			`${API_BASE}/api/exercises/${target ? 'merge' : 'rename'}`,
			withCredentials({
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					from: source.name,
					to,
					sessions: source.sessions,
					plans: source.plans,
					joining: target?.sessions
				})
			})
		)
	);
}
