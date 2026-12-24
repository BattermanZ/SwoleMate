// SwoleMate prototype: routing, shell, shared helpers and the Today screens.
// The other screens are in pages.js. State lives in memory and in the URL:
//   app.html?s=<screen>&v=<a|b>&st=<state>&id=<id or name>
// so every arrangement and state has its own link.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const VARIANT_SCREENS = { today: ['a', 'b'], progress: ['a', 'b'] };
const VARIANT_NAMES = {
	today: { a: 'A · picked', b: 'B · not picked' },
	progress: { a: 'A · picked', b: 'B · not picked' }
};
const STATES = {
	today: [
		['first-set', 'Before the first set'],
		['resting', 'Resting after a set'],
		['rest-over', 'Rest finished'],
		['rest-edit', 'Changing the rest time'],
		['hold', 'A timed hold'],
		['first-time', 'An exercise done for the first time'],
		['plan-next', 'Next exercise of the plan'],
		['idle', 'No session running']
	],
	progress: [
		['list', 'Your exercises'],
		['empty', 'A new account, nothing logged']
	],
	exercise: [
		['page', 'The exercise page'],
		['rename', 'Renaming it'],
		['rename-clash', 'Renaming to a name that exists'],
		['merge', 'Merging it into another']
	],
	history: [
		['list', 'Sessions, filters folded'],
		['filters', 'Filters open'],
		['no-result', 'A search with no result'],
		['session', 'One session']
	],
	exercises: [['list', 'All exercise names']],
	plans: [
		['list', 'Your plans'],
		['edit', 'Editing a plan'],
		['new', 'A new plan'],
		['error', 'A plan that fails to save'],
		['unsaved', 'Unsaved work found'],
		['merge', 'Merging: pick and order'],
		['merge-limit', 'Merging: over the 64 limit'],
		['from-session', 'A plan from a finished session']
	],
	more: [['list', 'More']]
};

const route = { s: 'today', v: 'a', st: '', id: '' };
function readRoute() {
	const q = new URLSearchParams(location.search);
	route.s = STATES[q.get('s')] ? q.get('s') : 'today';
	route.v = q.get('v') === 'b' ? 'b' : 'a';
	route.st = q.get('st') || STATES[route.s][0][0];
	route.id = q.get('id') || '';
}
function href(p) {
	const r = { s: route.s, v: route.v, st: '', id: '', ...p };
	const q = new URLSearchParams();
	q.set('s', r.s);
	if (VARIANT_SCREENS[r.s]) q.set('v', r.v);
	if (r.st) q.set('st', r.st);
	if (r.id) q.set('id', r.id);
	return 'app.html?' + q.toString();
}
function go(p, replace) {
	const url = href(p);
	if (replace) history.replaceState(null, '', url);
	else history.pushState(null, '', url);
	readRoute();
	enter();
	window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => {
	readRoute();
	enter();
});

// ── Formatting ───────────────────────────────────────────────────────
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmtDay = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const fmtClock = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const fmtSecs = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
const fmtKg = (w) => `${String(w).replace('.', ',')} kg`;
const daysAgo = (d) => Math.round((new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);

function fmtSet(kind, set) {
	if (kind === 'weight') return `${fmtKg(set.w)} × ${set.r}`;
	if (kind === 'reps') return `${set.r} reps`;
	return fmtSecs(set.s);
}
function pills(kind, sets) {
	if (!sets.length) return '';
	const groups = [];
	for (const s of sets) {
		const key = JSON.stringify(s);
		const last = groups[groups.length - 1];
		if (last && last.key === key) last.n++;
		else groups.push({ key, set: s, n: 1 });
	}
	return (
		'<div class="set-pills">' +
		groups
			.map((g) => {
				const count = g.n > 1 ? `<span class="count">${g.n}×</span>` : '';
				if (kind === 'weight') return `<span class="spill">${count}<span class="reps">${g.set.r}×</span><span class="weight">${fmtKg(g.set.w).replace(' ', '')}</span></span>`;
				if (kind === 'reps') return `<span class="spill">${count}<span class="reps">${g.set.r} reps</span></span>`;
				return `<span class="spill">${count}<span class="duration">${fmtSecs(g.set.s)}</span></span>`;
			})
			.join('') +
		'</div>'
	);
}

// ── What the data says about an exercise ────────────────────────────
const kindOf = (name) => (EXERCISES[name] ? EXERCISES[name].kind : 'weight');
function exHistory(name) {
	const out = [];
	for (const s of SESSIONS) for (const e of s.exercises) if (e.name === name) out.push({ session: s, sets: e.sets, note: e.note });
	return out;
}
// The rule the owner settled: an exercise is judged by what it tracks.
// With weight: heaviest set first, then reps at that weight. Reps only: most
// reps in one set. Timed: longest hold.
function score(kind, set) {
	if (kind === 'weight') return set.w * 1000 + set.r;
	if (kind === 'reps') return set.r;
	return set.s;
}
function bestSet(kind, sets) {
	return sets.reduce((a, b) => (score(kind, b) > score(kind, a) ? b : a), sets[0]);
}
// Trend: the best set of the last three sessions against the best of the
// three before. Fewer than four sessions is too new to tell.
function trendOf(name) {
	const kind = kindOf(name);
	const h = exHistory(name);
	if (h.length < 4) return { key: 'new', label: h.length === 1 ? '1 session' : `${h.length} sessions`, text: 'Too new to tell' };
	const bests = h.map((x) => bestSet(kind, x.sets));
	const last = bestSet(kind, bests.slice(-3));
	const before = bestSet(kind, bests.slice(-6, -3));
	const a = score(kind, last);
	const b = score(kind, before);
	if (a > b) return { key: 'up', label: '↑ Up', text: `up from ${fmtSet(kind, before)}` };
	if (a < b) return { key: 'down', label: '↓ Down', text: `down from ${fmtSet(kind, before)}` };
	return { key: 'flat', label: '→ Holding', text: 'same as before' };
}
// How many sessions in a row ended on the same best set, newest first.
function streakOf(name) {
	const kind = kindOf(name);
	const h = exHistory(name);
	if (!h.length) return null;
	const top = bestSet(kind, h[h.length - 1].sets);
	let n = 0;
	for (let i = h.length - 1; i >= 0 && score(kind, bestSet(kind, h[i].sets)) === score(kind, top); i--) n++;
	return { n, set: top };
}
function exerciseNames() {
	const names = new Set();
	for (const s of SESSIONS) for (const e of s.exercises) names.add(e.name);
	return [...names];
}

// ── Shell ────────────────────────────────────────────────────────────
const ICONS = {
	today: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
	plans: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16"/></svg>',
	history: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
	progress: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19h16"/><path d="M5 15l4-5 4 3 5-7"/></svg>',
	more: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
	moon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>'
};
const NAV = [
	['today', 'Today'],
	['plans', 'Plans'],
	['history', 'History'],
	['progress', 'Progress'],
	['more', 'More']
];
function navKey() {
	if (route.s === 'exercise') return route.from || 'progress';
	if (route.s === 'exercises') return 'more';
	return route.s;
}
function shell(inner) {
	const active = navKey();
	return `
	<div class="shell">
		<nav class="sidenav">
			<a class="brand" href="${href({ s: 'today' })}" data-nav><span class="logo">SM</span><span class="name">SwoleMate</span></a>
			${NAV.map(([k, l]) => `<a class="item ${active === k ? 'active' : ''}" href="${href({ s: k })}" data-nav>${ICONS[k]}${l}</a>`).join('')}
			<div class="foot"><button data-act="theme">${ICONS.moon} Theme</button></div>
		</nav>
		<div class="content">
			<header class="appbar">
				<a class="brand" href="${href({ s: 'today' })}" data-nav><span class="logo">SM</span><span class="name">SwoleMate</span></a>
				<button class="icon-btn" data-act="theme" aria-label="Switch theme">${ICONS.moon}</button>
			</header>
			<main>${inner}</main>
		</div>
		<nav class="bottomnav">
			${NAV.map(([k, l]) => `<a class="${active === k ? 'active' : ''}" href="${href({ s: k })}" data-nav><span class="pill">${ICONS[k]}</span><span>${l}</span></a>`).join('')}
		</nav>
	</div>`;
}
function protoBar() {
	const variants = VARIANT_SCREENS[route.s];
	const states = STATES[route.s];
	const v = variants
		? `<button data-act="variant" data-dir="-1" aria-label="Previous arrangement">◀</button><span class="lab">${VARIANT_NAMES[route.s][route.v]}</span><button data-act="variant" data-dir="1" aria-label="Next arrangement">▶</button><span class="sep"></span>`
		: '';
	return `<div class="proto" title="Prototype controls, not part of the design">${v}<select data-act="state" aria-label="State">${states
		.map(([k, l]) => `<option value="${k}" ${route.st === k ? 'selected' : ''}>${l}</option>`)
		.join('')}</select></div>`;
}

let sheet = null; // html of the open sheet, or null
let toast = '';
function render() {
	const screens = { today: viewToday, progress: viewProgress, exercise: viewExercise, history: viewHistory, exercises: viewExercises, plans: viewPlans, more: viewMore };
	$('#app').innerHTML = shell(screens[route.s]()) + protoBar() + (sheet ? `<div class="scrim" data-act="sheet-close"><div class="sheet" role="dialog" aria-modal="true">${sheet}</div></div>` : '');
	tick();
}
// Called when the route changes: put the screen in the state the link names.
function enter() {
	sheet = null;
	if (route.s === 'today') enterToday();
	if (route.s === 'plans') enterPlans();
	if (route.s === 'exercise') enterExercise();
	if (route.s === 'history') enterHistory();
	render();
}

// ── Today: the running session ──────────────────────────────────────
let live = null; // null means no session
const restFor = {}; // rest seconds per exercise name, once changed
const restOf = (name) => (name in restFor ? restFor[name] : EXERCISES[name] ? EXERCISES[name].rest : 90);

const parked = {}; // exercises left half-way through the "previous" button
function resume(name) {
	const p = parked[name];
	delete parked[name];
	return p || startExercise(name);
}
function startExercise(name) {
	const kind = kindOf(name);
	const h = exHistory(name);
	const lastBest = h.length ? bestSet(kind, h[h.length - 1].sets) : null;
	const draft = kind === 'weight' ? { w: lastBest ? lastBest.w : 20, r: lastBest ? lastBest.r : 10 } : kind === 'reps' ? { r: lastBest ? lastBest.r : 10 } : { s: lastBest ? lastBest.s : 30 };
	return { name, kind, sets: [], draft, note: '' };
}
function doneExercise(name) {
	const h = exHistory(name);
	return { name, kind: kindOf(name), sets: h[h.length - 1].sets, note: '' };
}
function enterToday() {
	if (route.st === 'idle') {
		live = null;
		return;
	}
	const plan = PLANS[0];
	live = { plan: plan.name, queue: plan.entries.slice(), done: [], current: null, rest: null, hold: null, startedAt: Date.now() - 14 * 60000 };
	const take = (name) => {
		live.queue = live.queue.filter((n) => n !== name);
	};
	const finish = (...names) => {
		for (const n of names) {
			live.done.push(doneExercise(n));
			take(n);
		}
	};
	const open = (name) => {
		live.current = startExercise(name);
		take(name);
	};
	const st = route.st;
	if (st === 'first-set') {
		finish('Cycle warm-up', 'Leg press');
		open('Seated row');
	} else if (st === 'resting' || st === 'rest-over' || st === 'rest-edit') {
		finish('Cycle warm-up', 'Leg press');
		open('Seated row');
		live.current.sets.push({ w: 30, r: 12 });
		const total = restOf('Seated row');
		live.rest = st === 'rest-over' ? { total, endsAt: Date.now() - 8000, name: 'Seated row' } : { total, endsAt: Date.now() + 62000, name: 'Seated row' };
		if (st === 'rest-edit') sheet = restSheet();
	} else if (st === 'hold') {
		finish('Cycle warm-up', 'Leg press', 'Seated row', 'Hip abduction');
		open('Plank');
		live.startedAt = Date.now() - 41 * 60000;
	} else if (st === 'first-time') {
		finish('Cycle warm-up', 'Leg press');
		live.current = startExercise('Farmer carry');
	} else if (st === 'plan-next') {
		finish('Cycle warm-up', 'Leg press', 'Seated row');
		live.startedAt = Date.now() - 27 * 60000;
	}
}

function restSheet() {
	const name = live.current ? live.current.name : live.rest.name;
	const cur = restOf(name);
	const opts = [0, 30, 45, 60, 90, 120, 150, 180, 300];
	return `
		<h2>Rest after ${esc(name)}</h2>
		<p>The countdown starts by itself when you log a set. SwoleMate remembers the time for this exercise.</p>
		<div class="chips" style="margin-top:14px">
			${opts.map((o) => `<button class="chip ${o === cur ? 'on' : ''}" data-act="rest-set" data-secs="${o}">${o === 0 ? 'No rest timer' : fmtSecs(o)}</button>`).join('')}
		</div>
		<div class="actions"><button class="btn primary" data-act="sheet-close-btn">Done</button></div>`;
}
function endSheet() {
	const sets = live.done.reduce((n, e) => n + e.sets.length, 0) + (live.current ? live.current.sets.length : 0);
	return `
		<h2>End this session?</h2>
		<p>${live.done.length + (live.current && live.current.sets.length ? 1 : 0)} exercises and ${sets} sets are logged.</p>
		<div class="lbl" style="margin-top:16px">How did it feel?</div>
		<div class="chips"><button class="chip on">Good</button><button class="chip">Okay</button><button class="chip">Rough</button></div>
		<div class="lbl" style="margin-top:14px">Session note</div>
		<textarea class="note-input" placeholder="Anything worth remembering…"></textarea>
		<div class="actions"><button class="btn primary" data-act="end-confirm">End session</button><button class="btn soft" data-act="sheet-close-btn">Keep going</button></div>`;
}

function lastTimeBlock(ex) {
	const h = exHistory(ex.name);
	if (!h.length) {
		return `<div class="last-time"><span class="streak first"><b>First time.</b> Nothing to compare with yet.</span></div>`;
	}
	const last = h[h.length - 1];
	const st = streakOf(ex.name);
	const ago = daysAgo(last.session.start);
	const streak =
		st.n >= 2
			? `<span class="streak"><b>${st.n} sessions in a row</b> at ${fmtSet(ex.kind, st.set)}</span>`
			: h.length >= 2
				? `<span class="streak first"><b>1st session</b> at ${fmtSet(ex.kind, st.set)}, ${score(ex.kind, st.set) > score(ex.kind, bestSet(ex.kind, h[h.length - 2].sets)) ? 'up' : 'down'} from ${fmtSet(ex.kind, bestSet(ex.kind, h[h.length - 2].sets))}</span>`
				: `<span class="streak first"><b>Done once</b> so far, at ${fmtSet(ex.kind, st.set)}</span>`;
	return `<div class="last-time">
		<div class="when">${fmtDay(last.session.start)} <em>· ${ago} days ago</em></div>
		${pills(ex.kind, last.sets)}
		${last.note ? `<div class="note">${esc(last.note)}</div>` : ''}
		${streak}
	</div>`;
}
function stepper(field, value, unit) {
	return `<div class="stepper"><button data-act="step" data-field="${field}" data-dir="-1" aria-label="Less">−</button><div class="val">${value}${unit ? `<small>${unit}</small>` : ''}</div><button data-act="step" data-field="${field}" data-dir="1" aria-label="More">+</button></div>`;
}
function inputsBlock(ex) {
	const n = ex.sets.length + 1;
	if (ex.kind === 'time') {
		if (live.hold) {
			return `<div class="hold"><div class="big" id="hold-clock">${fmtSecs(Math.ceil((live.hold.endsAt - Date.now()) / 1000))}</div><div class="k">Holding · set ${n}</div></div>
				<button class="btn soft block" data-act="hold-stop" style="margin-top:12px">Stop early and log what I held</button>`;
		}
		return `<div class="lbl">Hold for</div>
			<div class="steppers one">${stepper('s', fmtSecs(ex.draft.s), '')}</div>
			<button class="btn primary block" data-act="hold-start" style="margin-top:12px">▶ Start hold ${n}</button>`;
	}
	const reps = `<div><div class="lbl">Reps</div>${stepper('r', ex.draft.r, '')}</div>`;
	const weight = ex.kind === 'weight' ? `<div><div class="lbl">Weight</div>${stepper('w', String(ex.draft.w).replace('.', ','), 'kg')}</div>` : '';
	return `<div class="steppers ${weight ? '' : 'one'}">${reps}${weight}</div>
		<button class="btn primary block" data-act="log" style="margin-top:12px">▶ Log set ${n}</button>`;
}
function exerciseCard(ex) {
	const rest = restOf(ex.name);
	return `<section class="ex live">
		<header>
			<div>
				<h3>${esc(ex.name)} <span class="badge live">In progress</span></h3>
				<div class="summary">${ex.sets.length ? `${ex.sets.length} ${ex.sets.length === 1 ? 'set' : 'sets'} done` : 'No set yet'}</div>
			</div>
			<a class="btn soft sm" href="${href({ s: 'exercise', id: ex.name })}" data-nav>History</a>
		</header>
		<div class="sub">
			<h4>Last time</h4>
			${lastTimeBlock(ex)}
		</div>
		<div class="sub">
			<h4>This session ${ex.sets.length ? '' : '<em>starts from last time</em>'}</h4>
			${ex.sets.length ? pills(ex.kind, ex.sets) + '<div style="height:12px"></div>' : ''}
			${inputsBlock(ex)}
			<div class="rest-line">
				<button class="rest-chip" data-act="rest-open">Rest <b>${rest ? fmtSecs(rest) : 'off'}</b> ▾</button>
				<span class="muted">${rest ? 'starts when you log a set' : 'no countdown for this exercise'}</span>
			</div>
		</div>
		<div class="sub">
			<h4>Note</h4>
			<textarea class="note-input" placeholder="Cues, tempo, how it felt…"></textarea>
			<div class="foot"><button class="btn success" data-act="done">✓ Mark done</button></div>
		</div>
	</section>`;
}
function planNext(title) {
	if (!live.queue.length) return `<div class="plan-next"><div class="head"><span>${esc(live.plan)}</span><span>all done</span></div><div class="muted">Every exercise of the plan is logged. Add another below, or end the session.</div></div>`;
	return `<div class="plan-next">
		<div class="head"><span>${title}</span><span>${live.queue.length} left</span></div>
		<div class="chips">${live.queue.map((n, i) => `<button class="chip plan" data-act="open" data-name="${esc(n)}">${i === 0 ? 'Next · ' : '+ '}${esc(n)}</button>`).join('')}</div>
	</div>`;
}
function addExercise() {
	const picks = exerciseNames()
		.filter((n) => !live.queue.includes(n) && !live.done.some((d) => d.name === n) && (!live.current || live.current.name !== n))
		.slice(0, 5);
	return `<section class="card">
		<div class="filter-row"><input class="input" placeholder="Add another exercise…" /><button class="btn soft sm">Add</button></div>
		<div class="chips" style="margin-top:10px">${picks.map((n) => `<button class="chip" data-act="open" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>
	</section>`;
}
function doneCards() {
	if (!live.done.length) return '';
	return (
		`<div class="group-h">Done this session</div>` +
		live.done
			.slice()
			.reverse()
			.map((e) => `<section class="ex done-card"><header><h3>${esc(e.name)} <span class="badge done">Done</span></h3></header><div style="margin-top:10px">${pills(e.kind, e.sets)}</div></section>`)
			.join('')
	);
}
function sessionNotes() {
	return `<section class="card"><div class="lbl">Session note</div><textarea class="note-input" placeholder="How did it feel? Any cues to remember…"></textarea></section>`;
}
const setsLogged = () => live.done.reduce((n, e) => n + e.sets.length, 0) + (live.current ? live.current.sets.length : 0);

// Arrangement A: the old hero shrinks to a strip that sticks to the top. The
// strip turns into the rest countdown after each set.
function stripA() {
	if (live.rest) {
		const left = Math.ceil((live.rest.endsAt - Date.now()) / 1000);
		if (left <= 0) {
			return `<div class="strip resting over" id="strip">
				<div class="rest-main"><span class="rest-k">Rest over</span><span class="clock" id="rest-clock">+${fmtSecs(-left)}</span></div>
				<button class="rest-btn" data-act="rest-skip">Dismiss</button>
			</div>`;
		}
		return `<div class="strip resting" id="strip">
			<div class="rest-main"><span class="rest-k">Rest · ${esc(live.rest.name)}</span><span class="clock" id="rest-clock">${fmtSecs(left)}</span></div>
			<button class="rest-btn" data-act="rest-add">+15 s</button>
			<button class="rest-btn" data-act="rest-skip">Skip</button>
			<span class="bar" id="rest-bar" style="width:${(100 * left) / live.rest.total}%"></span>
		</div>`;
	}
	return `<div class="strip" id="strip">
		<span class="clock" id="elapsed">${elapsed()}</span>
		<span class="meta"><b>${live.done.length}</b> of ${live.done.length + live.queue.length + (live.current ? 1 : 0)} exercises · <b>${setsLogged()}</b> sets<br>${esc(live.plan)}</span>
		<button class="end" data-act="end">End session</button>
	</div>`;
}
function todayA() {
	const cur = live.current ? exerciseCard(live.current) : '';
	return `<div class="page">
		${stripA()}
		<div class="today-grid">
			<div>${cur}${live.current ? '' : planNext('Next in ' + esc(live.plan))}</div>
			<div>${live.current ? planNext('Rest of ' + esc(live.plan)) : ''}${addExercise()}${doneCards()}${sessionNotes()}</div>
		</div>
	</div>`;
}

// Arrangement B: one exercise fills the screen, with previous and next
// buttons. The rest countdown sits in a dock above the navigation.
function dockB() {
	if (!live.rest) return '';
	const left = Math.ceil((live.rest.endsAt - Date.now()) / 1000);
	const c = 2 * Math.PI * 24;
	if (left <= 0) {
		return `<div class="dock over" id="dock"><div class="txt"><div class="k" style="color:#fff">Rest over</div><div class="s" style="color:#fff" id="rest-clock">${fmtSecs(-left)} ago</div></div><button data-act="rest-skip">Dismiss</button></div>`;
	}
	return `<div class="dock" id="dock">
		<div class="ring"><svg viewBox="0 0 58 58"><circle cx="29" cy="29" r="24" fill="none" stroke="rgba(243,236,225,.15)" stroke-width="5"/><circle id="rest-arc" cx="29" cy="29" r="24" fill="none" stroke="#ff7a2a" stroke-width="5" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - left / live.rest.total)}"/></svg><div class="n" id="rest-clock">${fmtSecs(left)}</div></div>
		<div class="txt"><div class="k">Rest</div><div class="s">${esc(live.rest.name)}</div></div>
		<button data-act="rest-add">+15 s</button><button data-act="rest-skip">Skip</button>
	</div>`;
}
function todayB() {
	const total = live.done.length + live.queue.length + (live.current ? 1 : 0);
	const rail = `<div class="steps-rail">${Array.from({ length: total }, (_, i) => `<span class="${i < live.done.length ? 'done' : i === live.done.length && live.current ? 'now' : ''}"></span>`).join('')}</div>`;
	const prev = live.done.length ? live.done[live.done.length - 1].name : '';
	const next = live.queue[0] || '';
	const body = live.current
		? exerciseCard(live.current) +
			`<div class="focus-nav">
				<button class="btn soft" ${prev ? '' : 'disabled'} data-act="prev">← ${prev ? esc(prev) : 'Start'}</button>
				<button class="btn ink" ${next ? `data-act="done-next"` : 'data-act="end"'}>${next ? 'Next · ' + esc(next) + ' →' : 'End session →'}</button>
			</div>`
		: `<section class="card empty"><h3>${next ? 'Up next: ' + esc(next) : 'Plan finished'}</h3><p>${next ? `${live.done.length} of ${total} exercises done.` : 'Every exercise of the plan is logged.'}</p>${next ? `<button class="btn primary" data-act="open" data-name="${esc(next)}">Start ${esc(next)}</button>` : `<button class="btn primary" data-act="end">End session</button>`}</section>`;
	const side = `<section class="card"><div class="card-head"><h2 class="card-title">${esc(live.plan)}</h2></div>
		<div class="list">${live.done.map((e) => `<div class="status-item"><div><div class="t">${esc(e.name)}</div><div class="s">${e.sets.length} ${e.sets.length === 1 ? 'set' : 'sets'}</div></div><span class="badge done">Done</span></div>`).join('')}
		${live.current ? `<div class="status-item" style="outline:2px solid var(--clay)"><div><div class="t">${esc(live.current.name)}</div><div class="s">${live.current.sets.length} ${live.current.sets.length === 1 ? 'set' : 'sets'} so far</div></div><span class="badge live">Now</span></div>` : ''}
		${live.queue.map((n) => `<button class="status-item" data-act="open" data-name="${esc(n)}"><div><div class="t">${esc(n)}</div><div class="s">not started</div></div><span class="badge">Later</span></button>`).join('')}</div>
		<button class="btn ghost sm block" style="margin-top:10px" data-act="noop">+ Add another exercise</button></section>`;
	return `<div class="page">
		<div class="focus-top"><div><span class="clock" id="elapsed">${elapsed()}</span> <span class="meta">· ${esc(live.plan)} · ${setsLogged()} sets</span></div><button class="btn soft sm" data-act="end">End session</button></div>
		${rail}
		<div class="today-grid"><div>${body}</div><div>${side}${sessionNotes()}</div></div>
	</div>${dockB()}`;
}
function todayIdle() {
	const recent = SESSIONS.slice(-2).reverse();
	return `<div class="page">
		<section class="hero">
			<div class="kicker">► No session yet</div>
			<h1>Ready when <em>you are.</em></h1>
			<div class="sub">Start a fresh session or pick one of your plans.</div>
			<div class="start-actions">
				<button class="btn primary block" data-act="start">▶ Start session</button>
				<button class="btn soft block" data-act="start">Use a plan</button>
			</div>
		</section>
		<div class="group-h">Past 2 sessions</div>
		${recent.map((s) => `<a class="row-link" href="${href({ s: 'history', st: 'session', id: s.id })}" data-nav><div class="grow"><div class="t">${fmtDay(s.start)}</div><div class="s">${s.minutes} min · ${s.exercises.length} exercises</div></div><span class="arrow">→</span></a>`).join('')}
	</div>`;
}
function viewToday() {
	if (!live) return todayIdle();
	return route.v === 'b' ? todayB() : todayA();
}
function elapsed() {
	const mins = Math.floor((Date.now() - live.startedAt) / 60000);
	const secs = Math.floor((Date.now() - live.startedAt) / 1000) % 60;
	return `${mins}:${String(secs).padStart(2, '0')}`;
}

// The clock: updates the counters in place, re-renders only when a state ends.
let wasResting = null;
function tick() {
	if (route.s !== 'today' || !live) return;
	const el = $('#elapsed');
	if (el) el.textContent = elapsed();
	if (live.hold) {
		const left = Math.ceil((live.hold.endsAt - Date.now()) / 1000);
		if (left <= 0) return logHold(live.hold.total);
		const c = $('#hold-clock');
		if (c) c.textContent = fmtSecs(left);
	}
	if (live.rest) {
		const left = Math.ceil((live.rest.endsAt - Date.now()) / 1000);
		const state = left > 0 ? 'run' : 'over';
		if (wasResting && wasResting !== state) {
			wasResting = state;
			return render();
		}
		wasResting = state;
		const c = $('#rest-clock');
		if (c) c.textContent = left > 0 ? fmtSecs(left) : route.v === 'b' ? `${fmtSecs(-left)} ago` : `+${fmtSecs(-left)}`;
		const bar = $('#rest-bar');
		if (bar) bar.style.width = `${(100 * left) / live.rest.total}%`;
		const arc = $('#rest-arc');
		if (arc) arc.setAttribute('stroke-dashoffset', String(2 * Math.PI * 24 * (1 - Math.max(0, left) / live.rest.total)));
	} else wasResting = null;
}
setInterval(tick, 250);

function startRest(name) {
	const total = restOf(name);
	live.rest = total ? { total, endsAt: Date.now() + total * 1000, name } : null;
	wasResting = null;
}
function logHold(secs) {
	const ex = live.current;
	live.hold = null;
	ex.sets.push({ s: secs });
	startRest(ex.name);
	render();
}
function finishCurrent() {
	if (live.current && live.current.sets.length) live.done.push(live.current);
	else if (live.current) live.queue.unshift(live.current.name);
	live.current = null;
	live.hold = null;
}

// ── Clicks ───────────────────────────────────────────────────────────
const actions = {
	theme() {
		const dark = document.documentElement.getAttribute('data-theme') === 'dark';
		document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
	},
	variant(el) {
		const list = VARIANT_SCREENS[route.s];
		const i = (list.indexOf(route.v) + Number(el.dataset.dir) + list.length) % list.length;
		go({ v: list[i], st: route.st, id: route.id }, true);
	},
	'sheet-close'(el, ev) {
		if (ev.target === el) {
			sheet = null;
			render();
		}
	},
	'sheet-close-btn'() {
		sheet = null;
		render();
	},
	noop() {},
	start() {
		go({ s: 'today', st: 'plan-next' });
	},
	step(el) {
		const ex = live.current;
		const f = el.dataset.field;
		const dir = Number(el.dataset.dir);
		const by = f === 'w' ? 2.5 : f === 's' ? 5 : 1;
		ex.draft[f] = Math.max(f === 'w' ? 0 : 1, ex.draft[f] + dir * by);
		render();
	},
	log() {
		const ex = live.current;
		ex.sets.push({ ...ex.draft });
		startRest(ex.name);
		render();
	},
	'hold-start'() {
		live.rest = null;
		live.hold = { total: live.current.draft.s, endsAt: Date.now() + live.current.draft.s * 1000 };
		render();
	},
	'hold-stop'() {
		const held = live.hold.total - Math.max(0, Math.ceil((live.hold.endsAt - Date.now()) / 1000));
		logHold(Math.max(1, held));
	},
	'rest-open'() {
		sheet = restSheet();
		render();
	},
	'rest-set'(el) {
		const name = live.current ? live.current.name : live.rest.name;
		restFor[name] = Number(el.dataset.secs);
		if (live.rest) {
			const used = live.rest.total - Math.ceil((live.rest.endsAt - Date.now()) / 1000);
			live.rest = restFor[name] ? { total: restFor[name], endsAt: Date.now() + Math.max(0, restFor[name] - used) * 1000, name } : null;
		}
		sheet = restSheet();
		render();
	},
	'rest-add'() {
		live.rest.endsAt += 15000;
		live.rest.total += 15;
		render();
	},
	'rest-skip'() {
		live.rest = null;
		render();
	},
	done() {
		finishCurrent();
		live.rest = null;
		render();
		window.scrollTo(0, 0);
	},
	prev() {
		const back = live.done.pop();
		if (live.current) {
			live.queue.unshift(live.current.name);
			if (live.current.sets.length) parked[live.current.name] = live.current;
		}
		const last = back.sets[back.sets.length - 1];
		live.current = { ...back, draft: { ...last } };
		live.rest = null;
		live.hold = null;
		render();
		window.scrollTo(0, 0);
	},
	'done-next'() {
		finishCurrent();
		const next = live.queue.shift();
		live.current = resume(next);
		render();
		window.scrollTo(0, 0);
	},
	open(el) {
		finishCurrent();
		const name = el.dataset.name;
		live.queue = live.queue.filter((n) => n !== name);
		live.current = resume(name);
		render();
		window.scrollTo(0, 0);
	},
	end() {
		sheet = endSheet();
		render();
	},
	'end-confirm'() {
		go({ s: 'today', st: 'idle' });
	}
};
document.addEventListener('click', (ev) => {
	const nav = ev.target.closest('a[data-nav]');
	if (nav) {
		ev.preventDefault();
		const q = new URLSearchParams(nav.getAttribute('href').split('?')[1]);
		go({ s: q.get('s'), v: q.get('v') || route.v, st: q.get('st') || '', id: q.get('id') || '' });
		return;
	}
	const el = ev.target.closest('[data-act]');
	if (!el || el.tagName === 'SELECT') return;
	const fn = actions[el.dataset.act];
	if (fn) fn(el, ev);
});
document.addEventListener('change', (ev) => {
	const el = ev.target.closest('select[data-act="state"]');
	if (el) go({ st: el.value, id: '' });
	const other = ev.target.closest('[data-change]');
	if (other && actions[other.dataset.change]) actions[other.dataset.change](other, ev);
});
document.addEventListener('input', (ev) => {
	const el = ev.target.closest('[data-input]');
	if (el && actions[el.dataset.input]) actions[el.dataset.input](el, ev);
});
document.addEventListener('keydown', (ev) => {
	if (ev.target.closest('input, textarea, select, [contenteditable]')) return;
	if (!VARIANT_SCREENS[route.s]) return;
	if (ev.key === 'ArrowLeft') actions.variant({ dataset: { dir: -1 } });
	if (ev.key === 'ArrowRight') actions.variant({ dataset: { dir: 1 } });
});
