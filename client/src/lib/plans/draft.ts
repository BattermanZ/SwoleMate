/**
 * A plan being written: what the editor holds before it is saved.
 *
 * The draft holds its own rules only, the ones that keep it well formed while
 * it is edited: an exercise tracks reps or time, "Per side" needs weight,
 * "Left and right apart" needs "Per side". Whether a plan may be saved is the
 * server's to say (`server/src/plan_rules.rs`): the editor sends the whole
 * plan and shows each refusal where `marksOf` puts it.
 *
 * `draftStore.ts` keeps a draft on the device. Nothing else reads or writes
 * one there.
 */

import {
	decodeTrackingFields,
	isTrackingFieldsSetting,
	trackingFieldsSetting
} from '$lib/today/tracking';
import type {
	CreateWorkoutTemplateRequest,
	WorkoutTemplateDetail,
	WorkoutTemplateExerciseInput
} from '$lib/types';

/** How many exercises the server lets a plan hold. Shown, never enforced here. */
export const MOST_EXERCISES = 64;

export type DraftSetting = { id: string; key: string; value: string };

export type DraftExercise = {
	/** Made on this device, to tell two lines apart. Never sent. */
	id: string;
	name: string;
	notes: string;
	reps: boolean;
	time: boolean;
	weight: boolean;
	perSide: boolean;
	split: boolean;
	settings: DraftSetting[];
};

export type PlanContent = { name: string; exercises: DraftExercise[] };

/** A plan as the server holds it, at the version it was read. */
export type SavedPlan = { id: number; version: number; content: PlanContent };

/** What a new plan was made from, when it did not start empty (`madeFrom.ts`). */
export type DraftSource = 'copy' | 'merge' | 'session';

export type PlanDraft = PlanContent & {
	/** Tells this draft from another one kept under the same account. */
	draftId: string;
	/** The saved plan this draft edits, as it was when the editing began. `null` for a plan not saved yet. */
	saved: SavedPlan | null;
	/** Absent for a plan started from nothing, and for one that edits a saved plan. */
	from?: DraftSource;
	/** When the person last changed it, on this device's clock. */
	changedAt: string;
	/** The last request that asked for a new plan: its key and what it carried. */
	sent: { key: string; body: string } | null;
};

function newId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** An exercise as it is added by name: it tracks reps and weight. */
export function blankExercise(name: string): DraftExercise {
	return {
		id: newId(),
		name,
		notes: '',
		reps: true,
		time: false,
		weight: true,
		perSide: false,
		split: false,
		settings: []
	};
}

export function blankSetting(): DraftSetting {
	return { id: newId(), key: '', value: '' };
}

type StoredExercise = {
	exercise_type: string;
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: Array<{ key: string; value: string }>;
};

/**
 * An exercise of a saved plan, or of a past session, as a line of the draft.
 * An option whose parent is off is read as off: the editor shows it that way,
 * and a plan stored before the rule existed is saved without it.
 */
export function exerciseFrom(stored: StoredExercise): DraftExercise {
	const settings = stored.settings ?? [];
	const tracks = decodeTrackingFields(settings.find(isTrackingFieldsSetting)?.value);
	const perSide = tracks.weight && (stored.per_side_weight ?? false);
	return {
		id: newId(),
		name: stored.exercise_type,
		notes: stored.notes ?? '',
		reps: tracks.reps,
		time: tracks.time,
		weight: tracks.weight,
		perSide,
		split: perSide && (stored.split_weight ?? false),
		settings: settings
			.filter((setting) => !isTrackingFieldsSetting(setting))
			.map((setting) => ({ id: newId(), key: setting.key, value: setting.value }))
	};
}

export function savedPlanOf(detail: WorkoutTemplateDetail): SavedPlan {
	return {
		id: detail.template.id,
		version: detail.template.version,
		content: { name: detail.template.name, exercises: detail.exercises.map(exerciseFrom) }
	};
}

function copyOf(content: PlanContent): PlanContent {
	return {
		name: content.name,
		exercises: content.exercises.map((exercise) => ({
			...exercise,
			settings: exercise.settings.map((setting) => ({ ...setting }))
		}))
	};
}

/** The same exercise as a line of another draft. */
export function copyOfLine(exercise: DraftExercise): DraftExercise {
	return {
		...exercise,
		id: newId(),
		settings: exercise.settings.map((setting) => ({ ...setting, id: newId() }))
	};
}

/**
 * A saved plan whose lines carry the ids of the draft that was just saved as
 * it, place by place: the editor then keeps each line open or closed as it
 * was. A line the draft does not have keeps the id it got.
 */
export function withLinesOf(saved: SavedPlan, draft: PlanContent): SavedPlan {
	return {
		...saved,
		content: {
			name: saved.content.name,
			exercises: saved.content.exercises.map((exercise, at) => {
				const line = draft.exercises[at];
				if (!line) return exercise;
				return {
					...exercise,
					id: line.id,
					settings: exercise.settings.map((setting, place) => ({
						...setting,
						id: line.settings[place]?.id ?? setting.id
					}))
				};
			})
		}
	};
}

/** The draft that edits a saved plan, with nothing changed yet. */
export function draftOf(saved: SavedPlan, now: Date = new Date()): PlanDraft {
	return {
		...copyOf(saved.content),
		draftId: newId(),
		saved,
		changedAt: now.toISOString(),
		sent: null
	};
}

/** The draft of a plan not saved yet. */
export function newDraft(now: Date = new Date()): PlanDraft {
	return {
		name: '',
		exercises: [],
		draftId: newId(),
		saved: null,
		changedAt: now.toISOString(),
		sent: null
	};
}

/**
 * The whole plan as the server takes it. What an exercise tracks goes first
 * among its settings, so the place of a setting the person sees is one more
 * than its place in the draft: `marksOf` counts on that.
 */
export function requestOf(content: PlanContent): CreateWorkoutTemplateRequest {
	return {
		name: content.name.trim(),
		exercises: content.exercises.map(
			(exercise): WorkoutTemplateExerciseInput => ({
				exercise_type: exercise.name.trim(),
				notes: exercise.notes.trim() || null,
				per_side_weight: exercise.perSide,
				split_weight: exercise.split,
				settings: [
					trackingFieldsSetting(exercise),
					// A half-filled setting is sent as it is. The server refuses it by
					// name, so it never disappears without a word.
					...exercise.settings.map((setting) => ({
						key: setting.key.trim(),
						value: setting.value.trim()
					}))
				]
			})
		)
	};
}

/**
 * A note as the editor's one-line field shows it. A note written on Today can
 * hold several lines, and such a field drops the breaks: "Feet high" and "Slow
 * down" would be saved as "Feet highSlow down" at the first letter typed.
 */
export function noteOnOneLine(notes: string): string {
	return notes.replace(/\s*[\r\n]\s*/g, ' ');
}

/**
 * Whether two plans read the same in the editor. A note that differs only in
 * its line breaks does: nobody sees or edits them there.
 */
export function sameContent(a: PlanContent, b: PlanContent): boolean {
	const asShown = (content: PlanContent) =>
		JSON.stringify(
			requestOf({
				...content,
				exercises: content.exercises.map((exercise) => ({
					...exercise,
					notes: noteOnOneLine(exercise.notes)
				}))
			})
		);
	return asShown(a) === asShown(b);
}

/**
 * Whether the draft holds something a discard would lose. An edited plan
 * holds work only while it differs from what is saved, and a new plan once it
 * has a name or an exercise.
 */
export function holdsWork(draft: PlanDraft): boolean {
	if (draft.saved) return !sameContent(draft, draft.saved.content);
	return draft.name.trim() !== '' || draft.exercises.length > 0;
}

export type Tracked = 'reps' | 'time' | 'weight' | 'perSide' | 'split';

/** Whether the option can be switched at all: a dependant needs its parent. */
export function canTrack(exercise: DraftExercise, what: Tracked): boolean {
	if (what === 'perSide') return exercise.weight;
	if (what === 'split') return exercise.perSide;
	return true;
}

/**
 * Switches one option of an exercise. Every exercise tracks reps or time, so
 * switching the last of the two off switches the other on. Turning a parent
 * off clears what depends on it.
 */
export function track(exercise: DraftExercise, what: Tracked, on: boolean): DraftExercise {
	if (on && !canTrack(exercise, what)) return exercise;
	const next = { ...exercise, [what]: on };
	if (!next.reps && !next.time) next[what === 'reps' ? 'time' : 'reps'] = true;
	if (!next.weight) next.perSide = false;
	if (!next.perSide) next.split = false;
	return next;
}

/** The line under the name of a closed exercise: what it tracks, then its settings. */
export function summaryOf(exercise: DraftExercise): string {
	const parts = [
		exercise.reps && exercise.time ? 'Reps and time' : exercise.time ? 'Time' : 'Reps'
	];
	if (exercise.weight) {
		parts.push(
			exercise.split
				? 'Weight, left and right apart'
				: exercise.perSide
					? 'Weight per side'
					: 'Weight'
		);
	}
	for (const setting of exercise.settings) {
		const key = setting.key.trim();
		const value = setting.value.trim();
		if (key && value) parts.push(`${key} ${value}`);
	}
	return parts.join(' · ');
}

/** One broken rule, as the server answers a refused save. */
export type Refusal = {
	rule: string;
	field: string;
	exercise: number | null;
	setting: number | null;
	message: string;
};

/** Where the editor shows a refusal. `other` is a field this version does not draw. */
export type MarkField = 'name' | 'list' | 'exercise' | 'notes' | 'tracks' | 'settings' | 'other';

export type Mark = {
	/** The server's words, shown at the top. */
	message: string;
	/** The same without the exercise's name in front, shown inside that exercise. */
	text: string;
	field: MarkField;
	exerciseId: string | null;
	settingId: string | null;
};

const FIELD_OF: Record<string, MarkField> = {
	name: 'name',
	exercises: 'list',
	exercise_type: 'exercise',
	notes: 'notes',
	tracking: 'tracks',
	per_side_weight: 'tracks',
	split_weight: 'tracks',
	settings: 'settings'
};

/**
 * A message about one exercise without "Leg press: " in front. The name is
 * taken off as it was sent, whole: a name may hold a colon itself.
 */
function withoutItsName(message: string, name: string): string {
	const lead = `${name.trim()}: `;
	if (lead === ': ' || !message.startsWith(lead)) return message;
	const rest = message.slice(lead.length);
	return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/**
 * Puts each refusal on the field it is about. `content` is the plan as it was
 * sent: a refusal names an exercise and a setting by their place in it.
 */
export function marksOf(refusals: Refusal[], content: PlanContent): Mark[] {
	return refusals.map((refusal) => {
		const exercise = refusal.exercise === null ? undefined : content.exercises[refusal.exercise];
		const known = FIELD_OF[refusal.field] ?? 'other';
		// A rule about one exercise never lands on the plan's own fields.
		const field: MarkField =
			exercise && (known === 'name' || known === 'list')
				? 'other'
				: !exercise && known !== 'name' && known !== 'list'
					? 'other'
					: known;
		// The place of a setting counts what the exercise tracks, sent first.
		const setting =
			exercise && field === 'settings' && refusal.setting !== null
				? exercise.settings[refusal.setting - 1]
				: undefined;
		return {
			message: refusal.message,
			text:
				exercise && field !== 'exercise' && field !== 'other'
					? withoutItsName(refusal.message, exercise.name)
					: refusal.message,
			field,
			exerciseId: exercise?.id ?? null,
			settingId: setting?.id ?? null
		};
	});
}

/**
 * What is left of a draft once the server answered the save of `sent` with
 * `saved`. Nothing, when the plan saved is the draft. Otherwise the draft, as
 * unsaved changes to that plan: the person typed on while the request was on
 * its way, or a new plan sent a second time under its key came back as
 * another device has changed it since.
 */
export function afterSaving(draft: PlanDraft, sent: PlanDraft, saved: SavedPlan): PlanDraft | null {
	if (!cameBackChanged(sent, saved) && sameContent(draft, sent)) return null;
	return { ...draft, saved: withLinesOf(saved, sent), sent: null, from: undefined };
}

/**
 * Whether the plan the server answered with is another one than was sent.
 * Only a new plan sent a second time under its key can be: the first request
 * made the plan, its answer was lost, and the plan was changed since.
 */
export function cameBackChanged(sent: PlanDraft, saved: SavedPlan): boolean {
	const sentAgain = sent.saved === null && sent.sent?.body === JSON.stringify(requestOf(sent));
	return sentAgain && !sameContent(sent, saved.content);
}

/**
 * The key a request for a new plan goes out under. The server makes one plan
 * per key and answers a second request with the plan the first one made,
 * whatever the second holds. So the same plan sent again keeps its key, and a
 * plan changed since gets a new one.
 */
export function keyFor(draft: PlanDraft, body: string): { key: string; body: string } {
	if (draft.sent && draft.sent.body === body) return draft.sent;
	return { key: `plan:${newId()}`, body };
}

/** "1 exercise", "5 exercises". */
export function exercisesText(count: number): string {
	return `${count} ${count === 1 ? 'exercise' : 'exercises'}`;
}

/** How long ago a draft was last changed: "12 minutes ago". */
export function agoText(changedAt: string, now: Date = new Date()): string {
	const minutes = Math.floor((now.getTime() - Date.parse(changedAt)) / 60_000);
	if (!Number.isFinite(minutes) || minutes < 1) return 'just now';
	const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
	if (minutes < 60) return count(minutes, 'minute');
	if (minutes < 24 * 60) return count(Math.floor(minutes / 60), 'hour');
	return count(Math.floor(minutes / (24 * 60)), 'day');
}
