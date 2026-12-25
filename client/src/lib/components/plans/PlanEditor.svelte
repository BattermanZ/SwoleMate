<script lang="ts" module>
	import type { PlanDraft as Draft } from '$lib/plans/draft';
	import type { WorkoutTemplateDetail as Detail } from '$lib/types';

	/**
	 * The editor on the screen now. The answer to a save can come after the
	 * editor that sent it is gone, and the person may be back on the same
	 * draft by then, in another one. That one takes the answer.
	 */
	let onScreen: { takes(detail: Detail, sent: Draft): boolean } | null = null;
</script>

<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import { onDestroy, tick, untrack } from 'svelte';
	import {
		createWorkoutTemplate,
		deleteWorkoutTemplate,
		getLastExerciseData,
		getWorkoutTemplate,
		isApiError,
		updateWorkoutTemplate
	} from '$lib/api';
	import { Btn, PageHero } from '$lib/components/ui';
	import { PLANS, draftAddress, planAddress } from '$lib/plans/address';
	import {
		MOST_EXERCISES,
		afterSaving,
		blankExercise,
		blankSetting,
		cameBackChanged,
		draftOf,
		exerciseFrom,
		exercisesText,
		holdsWork,
		keyFor,
		marksOf,
		newDraft,
		requestOf,
		sameContent,
		savedPlanOf,
		track,
		withLinesOf,
		type DraftExercise,
		type DraftSource,
		type Mark,
		type PlanDraft,
		type Refusal,
		type SavedPlan,
		type Tracked
	} from '$lib/plans/draft';
	import { dragOrder } from '$lib/plans/dragOrder';
	import { dropDraft, keepDraft, readDraft, watchDraft } from '$lib/plans/draftStore';
	import { copyOfPlan } from '$lib/plans/madeFrom';
	import { focusArrow } from '$lib/plans/moveFocus';
	import { ANOTHER_ACCOUNT, anotherAccountThan, whyOf } from '$lib/plans/requests';
	import { takeHandedDraft } from '$lib/plans/handOver';
	import { isNetworkFailure } from '$lib/today/controller/utils';
	import type { WorkoutTemplateDetail } from '$lib/types';
	import AddExercise from './AddExercise.svelte';
	import DraftQuestion from './DraftQuestion.svelte';
	import PlanEntry from './PlanEntry.svelte';
	import SaveBar from './SaveBar.svelte';
	import StartDraft from './StartDraft.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';

	/**
	 * The one editor for a plan, new or saved. It works on a draft kept on the
	 * device (`draftStore.ts`) and saves the whole plan in one request. The
	 * server says whether a plan may be saved: the editor checks no rule for
	 * that itself, and shows each refusal on the field it is about.
	 */
	interface Props {
		/** The plan the address names: a saved plan's id, or `new`. */
		target: 'new' | number;
		/** The signed-in account. The draft is kept under it. */
		accountId: number;
		/** No connection: a plan is shown, and neither changed nor saved. */
		offline?: boolean;
	}
	let { target, accountId, offline = false }: Props = $props();

	type Phase = 'loading' | 'ready' | 'asking' | 'missing' | 'failed';
	let phase = $state<Phase>('loading');
	let draft = $state<PlanDraft | null>(null);
	let loadError = $state('');

	/** What the server refused at the last save, each on its field. */
	let marks = $state<Mark[]>([]);
	/** The lines that are open, by exercise. */
	let openLines = $state<Record<string, boolean>>({});
	/** Whether the device took the last write of the draft. */
	let keptOnDevice = $state(true);
	/**
	 * The person said "Cancel" to the question about another tab's unsaved
	 * plan: this tab's changes stay on the screen and are not kept.
	 */
	let heldBack = $state(false);
	let justSaved = $state(false);
	let saving = $state(false);
	/** The plan is being read for its copy. */
	let copying = $state(false);
	let working = $state(false);
	/**
	 * `says`: where the text says the plan is, on this phone or on this screen
	 * only. True when it was written, and taken away when it stops being so.
	 */
	let notice = $state<{ strong: string; text: string; says?: 'phone' | 'screen' } | null>(null);
	/** The plan as the server holds it now, when that is not what this draft started from. */
	let movedOn = $state<SavedPlan | null>(null);
	/** Unsaved work this editor did not load, found on opening or on writing. */
	let question = $state<{ other: PlanDraft; found: 'opening' | 'writing' } | null>(null);
	let confirming = $state<'discard' | 'delete' | null>(null);
	let toast = $state('');
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	let noticesEl = $state<HTMLElement | null>(null);

	/** The editor was closed. What still answers after that changes nothing here. */
	let gone = false;
	/** The person discarded the draft or deleted the plan, and the list is on its way. */
	let leaving = false;
	/**
	 * Another page is on its way. The editor stays on the screen until that
	 * page has loaded, and an answer that comes meanwhile moves the person
	 * nowhere.
	 */
	let away = false;
	beforeNavigate((navigation) => {
		if (navigation.willUnload || !navigation.to) return;
		// The editor's own move to the address of the plan it shows is no leaving.
		away = !draft || navigation.to.url.pathname !== planAddress(draft.saved?.id ?? null);
	});

	const anotherAccountHere = () => anotherAccountThan(accountId);

	let work = $derived(draft ? holdsWork(draft) : false);
	let count = $derived(draft?.exercises.length ?? 0);
	let planName = $derived(draft?.name.trim() ?? '');
	/**
	 * Another tab's unsaved plan is on the device, so this tab's changes are
	 * not: the question about it stands, or the person answered "Cancel".
	 */
	let behindAnother = $derived(heldBack || question?.found === 'writing');
	/** Whether what the screen shows is also on the device. */
	let onDevice = $derived(keptOnDevice && !behindAnother);

	// ── Opening ─────────────────────────────────────────────────────────────

	const targetOf = (which: PlanDraft) => which.saved?.id ?? 'new';

	// The answer of an opening that another one has replaced is dropped.
	let opening = 0;

	$effect(() => {
		const wanted = target;
		void accountId;
		untrack(() => {
			// After a new plan is saved the address changes to the saved plan's,
			// and the editor already shows it.
			if (draft && phase === 'ready' && targetOf(draft) === wanted) return;
			void open(wanted);
		});
	});

	/**
	 * `aside` leaves the draft on the device alone: it shows the saved plan
	 * while another tab's unsaved work is kept, and asks nothing.
	 */
	async function open(wanted: 'new' | number, aside = false) {
		const token = ++opening;
		draft = null;
		marks = [];
		openLines = {};
		notice = null;
		movedOn = null;
		question = null;
		confirming = null;
		justSaved = false;
		keptOnDevice = true;
		heldBack = false;
		saving = false;
		copying = false;
		leaving = false;
		away = false;

		// A copy or a merge the device had no room for comes straight here.
		const handed = takeHandedDraft(accountId);
		if (handed && wanted === 'new') {
			draft = handed;
			phase = 'ready';
			keep();
			return;
		}
		const stored = aside ? null : readDraft(accountId);
		if (stored && targetOf(stored) === wanted) {
			draft = stored;
			phase = 'ready';
			if (stored.saved && !offline && !anotherAccountHere()) {
				void compareWithServer(stored.saved.id, token);
			}
			return;
		}
		if (stored && holdsWork(stored)) {
			question = { other: stored, found: 'opening' };
			phase = 'asking';
			return;
		}
		if (wanted === 'new') {
			draft = newDraft();
			phase = 'ready';
			keep();
			return;
		}
		if (anotherAccountHere()) {
			loadError = ANOTHER_ACCOUNT;
			phase = 'failed';
			return;
		}
		phase = 'loading';
		try {
			const current = savedPlanOf(await getWorkoutTemplate(wanted));
			if (token !== opening) return;
			// Another tab may have kept a draft of this plan while it loaded.
			const kept = aside ? null : readDraft(accountId);
			if (kept && targetOf(kept) === wanted) {
				draft = kept;
				phase = 'ready';
				if (kept.saved && current.version > kept.saved.version) planMovedOn(current);
				return;
			}
			draft = draftOf(current);
			phase = 'ready';
		} catch (e) {
			if (token !== opening) return;
			if (isApiError(e) && e.status === 404) {
				phase = 'missing';
				return;
			}
			loadError = whyOf(e);
			phase = 'failed';
		}
	}

	/**
	 * A draft kept from an earlier visit may edit a plan that was changed or
	 * deleted since. The editor asks once, when it opens. Without a connection
	 * it finds out at the save.
	 */
	async function compareWithServer(planId: number, token: number) {
		try {
			const current = savedPlanOf(await getWorkoutTemplate(planId));
			if (token !== opening || draft?.saved?.id !== planId) return;
			// Newer only: a save of this editor may have moved the plan on while
			// this reading was on its way.
			if (current.version > draft.saved.version) planMovedOn(current);
		} catch (e) {
			if (token !== opening || draft?.saved?.id !== planId) return;
			if (isApiError(e) && e.status === 404) planVanished();
		}
	}

	// ── Keeping the draft ───────────────────────────────────────────────────

	/**
	 * Writes the draft to the device, or removes it once it holds nothing: a
	 * saved plan put back as it was is no unsaved work. `over` names a draft
	 * the person said to discard.
	 */
	function keep(over?: string) {
		if (!draft || gone || leaving) return;
		if (draft.saved && !holdsWork(draft)) {
			dropDraft(accountId, draft.draftId);
			keptOnDevice = true;
			heldBack = false;
			return;
		}
		const result = keepDraft(accountId, $state.snapshot(draft) as PlanDraft, { over });
		if (result.kept) {
			keptOnDevice = true;
			heldBack = false;
			// A message that says "on this screen only" is no longer true.
			if (notice?.says === 'screen') notice = null;
			return;
		}
		// A message that says "kept on this phone" is no longer true.
		if (notice?.says === 'phone') notice = null;
		if (result.why === 'storage') keptOnDevice = false;
		// Another tab holds unsaved work this one never loaded. Asked once:
		// after "Cancel" the changes stay on the screen and the bar says so.
		else if (!heldBack) question = { other: result.other, found: 'writing' };
	}

	/** After every change the person makes. */
	function changed() {
		if (!draft) return;
		draft.changedAt = new Date().toISOString();
		justSaved = false;
		// Whoever types here is here, whatever page was asked for.
		away = false;
		keep();
	}

	/** Another tab wrote or removed this account's draft. `other` is what the device holds now. */
	function heard(other: PlanDraft | null) {
		if (phase === 'asking') {
			void open(target);
			return;
		}
		if (!draft || phase !== 'ready') return;
		// The device holds what this tab shows: old news of what came before it.
		if (other && JSON.stringify(other) === JSON.stringify($state.snapshot(draft))) return;
		if (question?.found === 'writing') {
			// The other tab's plan changed, or went. This tab's change waits on
			// the screen: the question is asked afresh, or no longer needed.
			question = null;
			keep();
			return;
		}
		if (!onDevice) {
			// What this tab shows was never on the device, so nothing of it was
			// replaced. It may fit there now.
			keep();
			return;
		}
		if (other && targetOf(other) === targetOf(draft)) {
			// The same plan open in two tabs is one draft: this tab follows.
			draft = other;
			marks = [];
			justSaved = false;
			question = null;
			return;
		}
		// The draft this tab showed is gone: saved or discarded in the other
		// tab, or replaced there on the person's word. A draft that holds no
		// work was nothing to lose, and this tab stays as it is.
		if (!holdsWork(draft)) return;
		// The other tab's draft, when it left one, stays where it is. This tab
		// asks about it only when the person changes something here.
		if (draft.saved) void open(draft.saved.id, true);
		else void goto(PLANS);
	}

	$effect(() => watchDraft(accountId, heard));

	// ── The plan changed or vanished on the server ──────────────────────────

	function planMovedOn(current: SavedPlan) {
		if (!draft) return;
		if (sameContent(draft, current.content)) {
			// What is saved is what this draft asks for: there is nothing to choose.
			showSaved(current);
			return;
		}
		movedOn = current;
		notice = null;
		bringNoticesIntoView();
	}

	/** The plan is gone. What the person has stays, as a plan not saved yet. */
	function planVanished() {
		if (!draft) return;
		draft.saved = null;
		draft.sent = null;
		movedOn = null;
		marks = [];
		keep();
		notice = {
			strong: 'This plan was deleted somewhere else.',
			text: 'What you had is kept here as a new plan. “Save plan” makes it a plan again.'
		};
		void goto(planAddress(null), { replaceState: true, keepFocus: true, noScroll: true });
		bringNoticesIntoView();
	}

	/** Shows a plan as the server holds it, with nothing left to save. */
	function showSaved(saved: SavedPlan) {
		if (draft) dropDraft(accountId, draft.draftId);
		draft = draftOf(draft ? withLinesOf(saved, draft) : saved);
		marks = [];
		movedOn = null;
		notice = null;
		keptOnDevice = true;
		heldBack = false;
	}

	function saveMineOverIt() {
		if (!draft || !movedOn) return;
		// From here the draft edits the plan as it stands now, on the person's word.
		draft.saved = movedOn;
		movedOn = null;
		keep();
		void save();
	}

	function takeTheSavedOne() {
		if (movedOn) showSaved(movedOn);
	}

	// ── Saving ──────────────────────────────────────────────────────────────

	async function save() {
		if (!draft || saving || copying || offline) return;
		// Another account signed in from another tab of this browser: the
		// request would go out as that account.
		if (anotherAccountHere()) {
			notice = {
				strong: ANOTHER_ACCOUNT,
				text: `Nothing was saved. ${onDevice ? 'Your plan is kept on this phone: sign' : 'Sign'} in again as yourself, then save it.`,
				says: onDevice ? 'phone' : undefined
			};
			bringNoticesIntoView();
			return;
		}
		saving = true;
		notice = null;
		const token = opening;
		const sent = $state.snapshot(draft) as PlanDraft;
		const body = requestOf(sent);
		/** Whether the screen still shows the draft this request was sent for. */
		const shown = () => !gone && !away && token === opening && draft?.draftId === sent.draftId;
		try {
			let detail: WorkoutTemplateDetail;
			if (sent.saved) {
				detail = await updateWorkoutTemplate(sent.saved.id, {
					...body,
					version: sent.saved.version
				});
			} else {
				// The key is kept with the draft before the request leaves, so the
				// same plan sent again after a lost answer, or after a reload, is
				// still one plan.
				const under = keyFor(sent, JSON.stringify(body));
				draft.sent = under;
				keep();
				detail = await createWorkoutTemplate(body, fetch, under.key);
			}
			if (shown()) afterSave(detail, sent);
			else if (!(onScreen !== me && onScreen?.takes(detail, sent))) savedUnseen(detail, sent);
		} catch (e) {
			// A failure that comes after the person moved on says nothing: the
			// draft is as it was, and the next save finds out again.
			if (shown()) saveFailed(e, sent);
		} finally {
			if (!gone && token === opening) saving = false;
		}
	}

	function afterSave(detail: WorkoutTemplateDetail, sent: PlanDraft) {
		if (!draft) return;
		const saved = savedPlanOf(detail);
		const wasNew = sent.saved === null;
		const left = afterSaving($state.snapshot(draft) as PlanDraft, sent, saved);
		marks = [];
		movedOn = null;
		if (!left) {
			showSaved(saved);
			justSaved = true;
			flash(`Saved ${saved.content.name}.`);
		} else {
			// The plan is saved and the draft differs from it: it stays, as
			// unsaved changes to that plan.
			draft = left;
			keep();
			if (cameBackChanged(sent, saved)) {
				notice = {
					strong: 'This plan was already saved, then changed somewhere else.',
					text: 'Your version is still here as unsaved changes. “Save plan” puts it in the place of the other one.'
				};
				bringNoticesIntoView();
			}
		}
		// After a save the editor stays open, on the saved plan.
		if (wasNew) {
			void goto(planAddress(saved.id), { replaceState: true, keepFocus: true, noScroll: true });
		}
	}

	/** Takes the answer to a save of the draft this editor shows, sent by one that is gone. */
	const me = {
		takes(detail: WorkoutTemplateDetail, sent: PlanDraft): boolean {
			if (gone || phase !== 'ready' || draft?.draftId !== sent.draftId) return false;
			afterSave(detail, sent);
			return true;
		}
	};
	onScreen = me;

	/**
	 * A save was answered and no editor shows its draft any more. The plan is
	 * saved, so the draft on the device, when it is still that one, goes, or
	 * stays as unsaved changes to the saved plan.
	 */
	function savedUnseen(detail: WorkoutTemplateDetail, sent: PlanDraft) {
		const saved = savedPlanOf(detail);
		const stored = readDraft(accountId);
		if (stored?.draftId === sent.draftId) {
			const left = afterSaving(stored, sent, saved);
			if (left) keepDraft(accountId, left);
			else dropDraft(accountId, stored.draftId);
		}
		// This editor shows the same plan, as it was before that save.
		if (
			!gone &&
			phase === 'ready' &&
			draft?.saved?.id === saved.id &&
			draft.saved.version < saved.version &&
			!holdsWork(draft)
		) {
			showSaved(saved);
		}
	}

	function saveFailed(e: unknown, sent: PlanDraft) {
		const answer = isApiError(e) && typeof e.body === 'object' ? (e.body as AnswerBody) : null;
		if (answer?.code === 'plan_refused' && Array.isArray(answer.refusals)) {
			// Not what is about an exercise removed while the request was on its way.
			marks = marksOf(answer.refusals, sent).filter(
				(mark) => mark.exerciseId === null || placeOf(mark.exerciseId) >= 0
			);
			// A refusal inside a closed line would not be seen.
			for (const mark of marks) if (mark.exerciseId) openLines[mark.exerciseId] = true;
			bringNoticesIntoView();
			return;
		}
		if (answer?.code === 'plan_changed' && answer.current) {
			planMovedOn(savedPlanOf(answer.current));
			return;
		}
		if (isApiError(e) && e.status === 404 && sent.saved) {
			planVanished();
			return;
		}
		// A saved plan with nothing changed has nothing to lose. Anything else
		// is said to be where it is: never "kept on this phone" when the phone
		// did not take it.
		const toLose = !draft?.saved || work;
		if (isNetworkFailure(e)) {
			notice = {
				strong: 'The plan could not be saved: there is no connection.',
				text: !toLose
					? 'Save it again when you are back online.'
					: onDevice
						? 'It is kept on this phone. Save it again when you are back online.'
						: 'It is on this screen only: leave this page open, and save again when you are back online.',
				says: !toLose ? undefined : onDevice ? 'phone' : 'screen'
			};
		} else {
			const where = !toLose
				? ''
				: onDevice
					? 'It is kept on this phone.'
					: 'It is on this screen only: leave this page open.';
			notice = {
				strong: 'The plan could not be saved.',
				text: [e instanceof Error ? e.message : '', where].filter(Boolean).join(' '),
				says: !toLose ? undefined : onDevice ? 'phone' : 'screen'
			};
		}
		bringNoticesIntoView();
	}

	type AnswerBody = { code?: string; refusals?: Refusal[]; current?: WorkoutTemplateDetail };

	function flash(text: string) {
		toast = text;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = ''), 3000);
	}

	async function bringNoticesIntoView() {
		await tick();
		noticesEl?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
	}

	// ── Leaving, duplicating, deleting ──────────────────────────────────────

	function cancel() {
		if (!draft) return;
		if (work) {
			confirming = 'discard';
			return;
		}
		// Nothing to lose: a saved plan as it is, or a new one still empty.
		leave();
	}

	/** Removes the draft and goes back to the list. Nothing is kept after it. */
	function leave() {
		if (draft) dropDraft(accountId, draft.draftId);
		leaving = true;
		// Whatever was being read or sent for this plan answers to nobody now.
		opening++;
		confirming = null;
		void goto(PLANS);
	}

	/**
	 * Whether the editor still shows the saved plan `planId` as it did when a
	 * request about it left: the answer is for that plan and no other.
	 */
	function stillOn(planId: number): () => boolean {
		const token = opening;
		return () => !gone && !away && token === opening && draft?.saved?.id === planId;
	}

	let starter = $state<StartDraft | null>(null);

	/**
	 * Opens the editor on a copy of the plan, not saved itself. The plan is read
	 * again for it: it may have been changed somewhere else since it was opened
	 * here. Unsaved changes are asked about first, as any unsaved work.
	 */
	async function duplicate() {
		if (!draft?.saved || saving || copying || working) return;
		if (changesOnlyHere()) return;
		if (anotherAccountHere()) {
			notice = { strong: ANOTHER_ACCOUNT, text: 'Nothing was copied.' };
			bringNoticesIntoView();
			return;
		}
		const token = opening;
		const here = stillOn(draft.saved.id);
		copying = true;
		notice = null;
		try {
			const current = savedPlanOf(await getWorkoutTemplate(draft.saved.id));
			// Something can have been typed while the plan was read.
			if (!here() || changesOnlyHere()) return;
			void starter?.start(copyOfPlan(current.content));
		} catch (e) {
			if (!here()) return;
			if (isApiError(e) && e.status === 404) {
				planVanished();
				return;
			}
			notice = { strong: 'The plan could not be duplicated.', text: whyOf(e) };
			bringNoticesIntoView();
		} finally {
			if (token === opening) copying = false;
		}
	}

	/**
	 * Whether there are changes the device does not hold, and says so. The
	 * question about unsaved work is about what the device holds: these would
	 * go without a word.
	 */
	function changesOnlyHere(): boolean {
		if (!work || onDevice) return false;
		notice = {
			strong: 'Save or discard your changes first.',
			text: '“Duplicate” copies the plan as it was last saved.'
		};
		bringNoticesIntoView();
		return true;
	}

	async function deletePlan() {
		if (!draft?.saved || working) return;
		confirming = null;
		if (anotherAccountHere()) {
			notice = { strong: ANOTHER_ACCOUNT, text: 'Nothing was deleted.' };
			bringNoticesIntoView();
			return;
		}
		const here = stillOn(draft.saved.id);
		working = true;
		notice = null;
		try {
			try {
				await deleteWorkoutTemplate(draft.saved.id);
			} catch (e) {
				// Already deleted somewhere else: it is gone, as asked.
				if (!(isApiError(e) && e.status === 404)) throw e;
			}
			// The plan shown by now may be another one, with work of its own.
			if (here()) leave();
		} catch (e) {
			if (!here()) return;
			notice = { strong: 'The plan could not be deleted.', text: whyOf(e) };
			bringNoticesIntoView();
		} finally {
			working = false;
		}
	}

	// ── The question about another draft ────────────────────────────────────

	function resumeOther() {
		if (!question) return;
		const { other, found } = question;
		question = null;
		// The draft asked about can be gone by now, saved by an answer that came
		// late. There is nothing to resume: on with what was being done.
		if (readDraft(accountId)?.draftId !== other.draftId) {
			if (found === 'writing') keep();
			else void open(target);
			return;
		}
		if (draft && targetOf(other) === targetOf(draft)) {
			draft = other;
			keptOnDevice = true;
			heldBack = false;
			return;
		}
		void goto(draftAddress(other));
	}

	function discardOther() {
		if (!question) return;
		const { other, found } = question;
		question = null;
		if (found === 'writing') {
			keep(other.draftId);
			return;
		}
		dropDraft(accountId, other.draftId);
		void open(target);
	}

	function cancelQuestion() {
		if (!question) return;
		const { found } = question;
		question = null;
		// Asked over a change: "Cancel" changes nothing. The change stays on the
		// screen, and the other plan on the device.
		if (found === 'writing') heldBack = true;
		else void goto(PLANS);
	}

	// ── Changing the draft ──────────────────────────────────────────────────

	/** Takes away the marks a change answers. Save asks the server again. */
	function unmark(answered: (mark: Mark) => boolean) {
		if (marks.some(answered)) marks = marks.filter((mark) => !answered(mark));
	}
	/** The marks of one exercise on the fields named. */
	const marksOn =
		(exerciseId: string, ...fields: Array<Mark['field']>) =>
		(mark: Mark) =>
			mark.exerciseId === exerciseId && fields.includes(mark.field);

	/**
	 * A refusal about an exercise's name can say the exercise by its place
	 * ("Exercise 2 needs a name."), which a move or a removal makes wrong.
	 */
	const saysItsPlace = (mark: Mark) => mark.field === 'exercise';

	function rename(value: string) {
		if (!draft) return;
		draft.name = value;
		unmark((mark) => mark.field === 'name');
		changed();
	}

	const placeOf = (exerciseId: string) =>
		draft?.exercises.findIndex((exercise) => exercise.id === exerciseId) ?? -1;
	const lineOf = (exerciseId: string): DraftExercise | undefined =>
		draft?.exercises[placeOf(exerciseId)];

	function renameExercise(exerciseId: string, value: string) {
		const line = lineOf(exerciseId);
		if (!line) return;
		line.name = value;
		unmark(marksOn(exerciseId, 'exercise', 'other'));
		changed();
	}

	function noteExercise(exerciseId: string, value: string) {
		const line = lineOf(exerciseId);
		if (!line) return;
		line.notes = value;
		unmark(marksOn(exerciseId, 'notes'));
		changed();
	}

	function trackExercise(exerciseId: string, what: Tracked, on: boolean) {
		const at = placeOf(exerciseId);
		if (!draft || at < 0) return;
		draft.exercises[at] = track(draft.exercises[at], what, on);
		unmark(marksOn(exerciseId, 'tracks'));
		changed();
	}

	function changeSetting(
		exerciseId: string,
		settingId: string,
		part: 'key' | 'value',
		value: string
	) {
		const setting = lineOf(exerciseId)?.settings.find((one) => one.id === settingId);
		if (!setting) return;
		setting[part] = value;
		unmark((mark) => mark.settingId === settingId);
		changed();
	}

	function addSetting(exerciseId: string) {
		const line = lineOf(exerciseId);
		if (!line) return;
		line.settings.push(blankSetting());
		changed();
	}

	function removeSetting(exerciseId: string, settingId: string) {
		const line = lineOf(exerciseId);
		if (!line) return;
		line.settings = line.settings.filter((setting) => setting.id !== settingId);
		// The count of settings changed too, which a refusal may be about.
		unmark(
			(mark) =>
				mark.settingId === settingId || (marksOn(exerciseId, 'settings')(mark) && !mark.settingId)
		);
		changed();
	}

	function removeExercise(exerciseId: string) {
		if (!draft) return;
		draft.exercises = draft.exercises.filter((exercise) => exercise.id !== exerciseId);
		delete openLines[exerciseId];
		unmark((mark) => mark.exerciseId === exerciseId || mark.field === 'list' || saysItsPlace(mark));
		changed();
	}

	function addExercise(name: string, logged: boolean) {
		if (!draft) return;
		const line = blankExercise(name);
		draft.exercises.push(line);
		unmark((mark) => mark.field === 'list');
		changed();
		if (logged) void setUpAsLastTime(line.id, line.name);
	}

	/**
	 * An exercise the person has logged comes into the plan as they last did
	 * it: what it tracks, per side or not, and its settings. It is left alone
	 * once the person has changed the line.
	 */
	async function setUpAsLastTime(exerciseId: string, name: string) {
		let last: Awaited<ReturnType<typeof getLastExerciseData>>;
		try {
			last = await getLastExerciseData(name);
		} catch {
			return;
		}
		const at = placeOf(exerciseId);
		if (!draft || !last || gone || leaving || at < 0) return;
		// Saved meanwhile, as it was added: it is the plan's now, and stays so.
		if (draft.saved?.content.exercises.some((exercise) => exercise.id === exerciseId)) return;
		const line = draft.exercises[at];
		const asAdded = { ...blankExercise(name), id: line.id };
		if (JSON.stringify(line) !== JSON.stringify(asAdded)) return;
		draft.exercises[at] = { ...exerciseFrom(last.exercise), id: line.id, name, notes: '' };
		changed();
	}

	// ── Reordering ──────────────────────────────────────────────────────────

	function moveLine(from: number, to: number) {
		if (!draft || from === to || from < 0 || to < 0 || to >= draft.exercises.length) return;
		const [line] = draft.exercises.splice(from, 1);
		draft.exercises.splice(to, 0, line);
		unmark(saysItsPlace);
		changed();
	}

	/** The buttons: one place up or down, and the keyboard stays on the line. */
	async function moveBy(exerciseId: string, by: -1 | 1) {
		const from = placeOf(exerciseId);
		moveLine(from, from + by);
		await tick();
		// A question that the move raised has the keyboard now.
		if (question || confirming) return;
		focusArrow(exerciseId, by);
	}

	let dragged = $state<string | null>(null);
	const drag = dragOrder({
		order: () => draft?.exercises.map((exercise) => exercise.id) ?? [],
		move: moveLine,
		ondrag: (id) => (dragged = id)
	});

	onDestroy(() => {
		gone = true;
		// Whatever was being read or sent answers to nobody now.
		opening++;
		if (onScreen === me) onScreen = null;
		clearTimeout(toastTimer);
		drag.stop();
	});

	// ── What the screen says ────────────────────────────────────────────────

	const MADE_FROM: Record<DraftSource, string> = {
		copy: 'New plan from a copy',
		merge: 'New plan from a merge',
		session: 'New plan from a session'
	};
	let heading = $derived.by(() => {
		if (!draft) return target === 'new' ? 'New plan' : 'Edit plan';
		if (draft.saved) return 'Edit plan';
		return (draft.from && MADE_FROM[draft.from]) ?? 'New plan';
	});

	/** Each thing to fix once, in the server's words. */
	let topMessages = $derived([...new Set(marks.map((mark) => mark.message))]);
	let nameMarks = $derived(marks.filter((mark) => mark.field === 'name'));
	let listMarks = $derived(marks.filter((mark) => mark.field === 'list'));
	let marksByLine = $derived.by(() => {
		const byLine: Record<string, Mark[]> = {};
		for (const mark of marks) {
			if (mark.exerciseId) (byLine[mark.exerciseId] ??= []).push(mark);
		}
		return byLine;
	});
</script>

<div class="page">
	{#if toast}
		<div class="toast" role="status">{toast}</div>
	{/if}

	<PageHero kicker="► Plans" slim>
		{#snippet title()}{heading}{/snippet}
		{#snippet sub()}A plan is an ordered list of exercises. Sets, reps and weights come from what
			you did last time.{/snippet}
	</PageHero>

	{#if phase === 'loading'}
		<p class="hint" role="status">Loading the plan…</p>
	{:else if phase === 'missing'}
		<div class="notice bad" role="alert">
			<b>This plan no longer exists.</b> It may have been deleted on another device.
			<div class="notice-actions">
				<Btn variant="soft" size="sm" onclick={() => goto(PLANS)}>Back to your plans</Btn>
			</div>
		</div>
	{:else if phase === 'failed'}
		<div class="notice bad" role="alert">
			<b>This plan could not be loaded.</b>
			{loadError}
			<div class="notice-actions">
				<Btn variant="primary" size="sm" onclick={() => open(target)}>Try again</Btn>
				<Btn variant="soft" size="sm" onclick={() => goto(PLANS)}>Back to your plans</Btn>
			</div>
		</div>
	{:else if phase === 'ready' && draft}
		{@const savedPlan = draft.saved}
		{#if offline || movedOn || notice || topMessages.length > 0}
			<div class="notices" bind:this={noticesEl}>
				{#if offline}
					<div class="notice bad" role="alert">
						<b>No connection.</b> A plan is written and saved online.
						{#if work && onDevice}What you had is kept on this phone and waits for you.{/if}
					</div>
				{/if}
				{#if movedOn}
					<div class="notice bad" role="alert">
						<b>This plan was changed somewhere else after you started editing it.</b>
						Nothing was saved. Your version is still here, {onDevice
							? 'kept on this phone'
							: 'on this screen only'}. The saved plan is now “{movedOn.content.name}”, with {exercisesText(
							movedOn.content.exercises.length
						)}.
						<div class="notice-actions">
							<Btn
								variant="primary"
								size="sm"
								disabled={saving || copying || offline}
								onclick={saveMineOverIt}
							>
								Save mine over it
							</Btn>
							<Btn
								variant="danger"
								size="sm"
								disabled={saving || copying}
								onclick={takeTheSavedOne}
							>
								Discard mine and show the saved plan
							</Btn>
						</div>
					</div>
				{/if}
				{#if notice}
					<div class="notice bad" role="alert"><b>{notice.strong}</b> {notice.text}</div>
				{/if}
				{#if topMessages.length > 0}
					<div class="notice bad" role="alert">
						<b>This plan cannot be saved yet.</b>
						{#each topMessages as message (message)}
							<div>{message}</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<section class="card">
			<label>
				<span class="lbl">Plan name</span>
				<input
					class="input"
					class:bad={nameMarks.length > 0}
					aria-invalid={nameMarks.length > 0}
					value={draft.name}
					placeholder="Leg day, Full body A…"
					disabled={offline}
					oninput={(event) => rename(event.currentTarget.value)}
				/>
			</label>
			{#each nameMarks as mark, n (n)}
				<div class="field-err">{mark.text}</div>
			{/each}
		</section>

		<section class="card">
			<div class="card-head">
				<h2 class="card-title">Exercises <em>{count} of {MOST_EXERCISES}</em></h2>
			</div>
			{#each listMarks as mark, n (n)}
				<div class="field-err list-err">{mark.text}</div>
			{/each}
			<div class="list">
				{#each draft.exercises as exercise, index (exercise.id)}
					<PlanEntry
						{exercise}
						{index}
						{count}
						open={openLines[exercise.id] ?? false}
						dragging={dragged === exercise.id}
						marks={marksByLine[exercise.id] ?? []}
						locked={offline}
						ontoggle={() => (openLines[exercise.id] = !openLines[exercise.id])}
						onmove={(by) => moveBy(exercise.id, by)}
						ongrip={(event) => !offline && drag.start(event, exercise.id)}
						onname={(value) => renameExercise(exercise.id, value)}
						onnotes={(value) => noteExercise(exercise.id, value)}
						ontrack={(what, on) => trackExercise(exercise.id, what, on)}
						onsetting={(settingId, part, value) =>
							changeSetting(exercise.id, settingId, part, value)}
						onaddsetting={() => addSetting(exercise.id)}
						onremovesetting={(settingId) => removeSetting(exercise.id, settingId)}
						onremove={() => removeExercise(exercise.id)}
					/>
				{/each}
			</div>
			{#if count === 0}
				<p class="hint none-yet">No exercise yet. Add the first one below.</p>
			{/if}
			<AddExercise {accountId} disabled={offline} onadd={addExercise} />
		</section>

		{#if draft.saved}
			<div class="chips">
				<Btn
					variant="soft"
					size="sm"
					disabled={working || saving || copying || offline}
					onclick={duplicate}
				>
					Duplicate
				</Btn>
				<Btn
					variant="danger"
					size="sm"
					disabled={working || copying || offline}
					onclick={() => (confirming = 'delete')}
				>
					Delete plan
				</Btn>
			</div>
		{/if}

		<SaveBar label="Where this plan stands">
			{#snippet state()}
				{#if topMessages.length > 0}
					<b>{topMessages.length} {topMessages.length === 1 ? 'thing' : 'things'} to fix</b> before it
					can be saved
				{:else if justSaved && !work}
					<b>Saved.</b>
				{:else if !savedPlan || work}
					{@const what = savedPlan ? 'Unsaved changes' : 'Not saved yet'}
					{#if onDevice}
						<b>{what}</b>, kept on this phone
					{:else if behindAnother}
						<b>{what}</b>, on this screen only
					{:else}
						<b>{what}.</b> This phone could not keep {savedPlan ? 'them' : 'it'}: save before you
						leave
					{/if}
				{:else}
					No changes
				{/if}
			{/snippet}
			<!-- A save on its way cannot be called back: "Cancel" waits for its answer. It
			     waits for a copy too, whose question would open under its own. -->
			<Btn variant="soft" size="sm" disabled={saving || copying} onclick={cancel}>
				{work || !draft.saved ? 'Cancel' : 'Close'}
			</Btn>
			<Btn variant="primary" size="sm" disabled={saving || copying || offline} onclick={save}>
				{saving ? 'Saving…' : 'Save plan'}
			</Btn>
		</SaveBar>
	{/if}
</div>

<!-- Unsaved work here that is on the device is this plan's own. -->
<StartDraft
	bind:this={starter}
	{accountId}
	continueLabel={work ? 'Discard it and copy the saved plan' : 'Discard it and copy this plan'}
/>

{#if question}
	<DraftQuestion
		draft={question.other}
		continueLabel={question.found === 'writing'
			? 'Discard it and keep this one'
			: target === 'new'
				? 'Discard it and start a new plan'
				: 'Discard it and open this plan'}
		overChange={question.found === 'writing'}
		onresume={resumeOther}
		ondiscard={discardOther}
		oncancel={cancelQuestion}
	/>
{:else if confirming === 'discard' && draft}
	<Sheet title="Discard this plan?" onclose={() => (confirming = null)}>
		<p>
			{draft.saved ? 'Your changes to' : 'The unsaved plan'}
			<b>{planName || 'without a name'}</b> will be gone for good.
		</p>
		{#snippet actions()}
			<Btn variant="danger" onclick={leave}>Discard</Btn>
			<Btn variant="primary" onclick={() => (confirming = null)}>Keep editing</Btn>
		{/snippet}
	</Sheet>
{:else if confirming === 'delete' && draft?.saved}
	<Sheet title="Delete this plan?" onclose={() => (confirming = null)}>
		<p>
			<b>{draft.saved.content.name}</b> will be gone for good{work
				? ', with the changes you have not saved'
				: ''}. Sessions started from it keep what they had.
		</p>
		{#snippet actions()}
			<Btn variant="danger" onclick={deletePlan}>Delete plan</Btn>
			<Btn variant="primary" onclick={() => (confirming = null)}>Keep it</Btn>
		{/snippet}
	</Sheet>
{/if}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.notices {
		display: flex;
		flex-direction: column;
		gap: 14px;
		/* Where a scroll to the messages stops: under the bar at the top. */
		scroll-margin-top: calc(72px + env(safe-area-inset-top));
	}
	.notice {
		border-radius: 14px;
		padding: 12px 14px;
		font: 600 13px/1.4 'Onest';
		color: var(--ink-2);
		background: color-mix(in oklab, var(--clay) 10%, var(--card));
		border: 1px solid color-mix(in oklab, var(--clay) 35%, var(--line));
		overflow-wrap: anywhere;
	}
	.notice b {
		color: var(--ink);
	}
	.notice-actions {
		margin-top: 10px;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.card {
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 22px;
		box-shadow: 0 6px 18px -10px var(--shadow-card);
		padding: 16px;
	}
	.card-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 12px;
	}
	.card-title {
		margin: 0;
		font: 800 17px/1.1 'Onest';
		letter-spacing: -0.015em;
		color: var(--ink);
	}
	.card-title em {
		font: italic 400 14px/1 'Instrument Serif';
		color: var(--ink-soft);
		margin-left: 4px;
	}
	.lbl {
		display: block;
		font: 700 10px/1 'Onest';
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
		margin-bottom: 6px;
	}
	.input {
		width: 100%;
		min-width: 0;
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 10px;
		padding: 10px 12px;
		font: 500 14px/1.2 'Onest';
		color: var(--ink);
		outline: 0;
	}
	.input:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	.input.bad {
		border-color: var(--clay-deep);
		box-shadow: 0 0 0 3px rgba(200, 58, 5, 0.14);
	}
	.field-err {
		margin-top: 6px;
		font: 600 12px/1.3 'Onest';
		color: var(--clay-text);
	}
	.list-err {
		margin: 0 0 10px;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.hint {
		margin: 0 4px;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.none-yet {
		margin: 0 0 10px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.toast {
		position: sticky;
		top: calc(64px + env(safe-area-inset-top));
		z-index: 30;
		align-self: center;
		background: var(--ink);
		color: var(--card);
		border-radius: 999px;
		padding: 10px 16px;
		font: 700 13px/1.2 'Onest';
		box-shadow: 0 12px 24px -10px var(--shadow-strong);
	}
	@media (min-width: 1024px) {
		.toast {
			top: 12px;
		}
	}
</style>
