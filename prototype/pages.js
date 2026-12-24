// SwoleMate prototype: Progress, the exercise page, History, Exercises, Plans
// and More. Shared helpers and the Today screens are in app.js.

// ── Figures shared by History and Progress, so the two always agree ──
function figures() {
	const within = (s, a, b) => daysAgo(s.start) >= a && daysAgo(s.start) < b;
	const last30 = SESSIONS.filter((s) => within(s, 0, 30));
	const prev30 = SESSIONS.filter((s) => within(s, 30, 60));
	const last28 = SESSIONS.filter((s) => within(s, 0, 28));
	const sum = (list, f) => list.reduce((n, s) => n + f(s), 0);
	const sets = (s) => s.exercises.reduce((n, e) => n + e.sets.length, 0);
	return {
		total: SESSIONS.length,
		avg: SESSIONS.length ? Math.round(sum(SESSIONS, (s) => s.minutes) / SESSIONS.length) : 0,
		last30: last30.length,
		prev30: prev30.length,
		days30: new Set(last30.map((s) => s.start.toDateString())).size,
		perWeek: (last28.length / 4).toFixed(1).replace('.', ','),
		min30: sum(last30, (s) => s.minutes),
		minPrev: sum(prev30, (s) => s.minutes),
		sets30: sum(last30, sets),
		setsPrev: sum(prev30, sets)
	};
}
function flash(msg) {
	toast = msg;
	render();
	setTimeout(() => {
		toast = '';
		const t = $('.toast');
		if (t) t.remove();
	}, 3500);
}
const toastHtml = () => (toast ? `<div class="toast">${esc(toast)}</div>` : '');

// ── Progress ─────────────────────────────────────────────────────────
let progressTab = 'ex';
function sparkline(name) {
	const kind = kindOf(name);
	const vals = exHistory(name)
		.slice(-12)
		.map((h) => {
		const b = bestSet(kind, h.sets);
		return kind === 'weight' ? b.w * (1 + b.r / 30) : kind === 'reps' ? b.r : b.s;
	});
	if (vals.length < 2) return `<svg class="spark" viewBox="0 0 76 30"><circle cx="38" cy="15" r="3" fill="var(--ink-dim)"/></svg>`;
	const min = Math.min(...vals);
	const max = Math.max(...vals);
	const pts = vals.map((v, i) => `${(2 + (72 * i) / (vals.length - 1)).toFixed(1)},${(26 - (max === min ? 11 : (22 * (v - min)) / (max - min))).toFixed(1)}`);
	const t = trendOf(name).key;
	const col = t === 'up' ? 'var(--sage)' : t === 'down' ? 'var(--clay-deep)' : 'var(--ink-soft)';
	return `<svg class="spark" viewBox="0 0 76 30"><polyline points="${pts.join(' ')}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${pts[pts.length - 1].split(',')[0]}" cy="${pts[pts.length - 1].split(',')[1]}" r="3" fill="${col}"/></svg>`;
}
function exRow(name) {
	const kind = kindOf(name);
	const h = exHistory(name);
	const latest = bestSet(kind, h[h.length - 1].sets);
	const t = trendOf(name);
	return `<a class="ex-row" href="${href({ s: 'exercise', id: name })}" data-nav>
		<div style="min-width:0"><div class="t">${esc(name)}</div><div class="s"><b>${fmtSet(kind, latest)}</b> · ${t.key === 'new' ? 'too new to tell' : t.text}</div></div>
		${sparkline(name)}
		<span class="trend ${t.key}">${t.label}</span>
	</a>`;
}
const byRecent = (a, b) => {
	const la = exHistory(a);
	const lb = exHistory(b);
	return lb[lb.length - 1].session.start - la[la.length - 1].session.start || lb.length - la.length;
};
function recordsFeed() {
	const events = [];
	for (const name of exerciseNames()) {
		const kind = kindOf(name);
		let top = null;
		for (const h of exHistory(name)) {
			const b = bestSet(kind, h.sets);
			if (top && score(kind, b) > score(kind, top)) events.push({ name, kind, when: h.session.start, set: b, prev: top });
			if (!top || score(kind, b) > score(kind, top)) top = b;
		}
	}
	events.sort((a, b) => b.when - a.when);
	return events.slice(0, 5);
}
function overviewCards() {
	const f = figures();
	const delta = (now, before, unit) => {
		const d = now - before;
		return `<div class="d ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '+' : ''}${d}${unit} against the 30 days before</div>`;
	};
	const cells = [];
	const start = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - 181 - ((TODAY.getDay() + 6) % 7));
	for (let i = 0; ; i++) {
		const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
		if (d > TODAY) break;
		const s = SESSIONS.find((x) => x.start.toDateString() === d.toDateString());
		const n = s ? s.exercises.length : 0;
		cells.push(`<i class="${n === 0 ? '' : n <= 3 ? 'l1' : n <= 5 ? 'l2' : 'l3'}" title="${fmtDay(d)}"></i>`);
	}
	const months = [];
	for (let m = 5; m >= 0; m--) {
		const d = new Date(TODAY.getFullYear(), TODAY.getMonth() - m, 1);
		months.push({ label: MONTHS[d.getMonth()], n: SESSIONS.filter((s) => s.start.getMonth() === d.getMonth() && s.start.getFullYear() === d.getFullYear()).length });
	}
	const peak = Math.max(1, ...months.map((m) => m.n));
	return `
	<section class="card">
		<div class="card-head"><h2 class="card-title">Training calendar <em>last 6 months</em></h2></div>
		<div class="heat">${cells.join('')}</div>
		<p class="card-lede">A darker square is a day with more exercises.</p>
	</section>
	<section class="card">
		<div class="card-head"><h2 class="card-title">Last 30 days</h2></div>
		<div class="period">
			<div class="tile"><div class="k">Sessions</div><div class="v">${f.last30}</div>${delta(f.last30, f.prev30, '')}</div>
			<div class="tile warn"><div class="k">Time</div><div class="v">${f.min30} <small>min</small></div>${delta(f.min30, f.minPrev, ' min')}</div>
			<div class="tile sage"><div class="k">Sets</div><div class="v">${f.sets30}</div>${delta(f.sets30, f.setsPrev, '')}</div>
			<div class="tile"><div class="k">Days trained</div><div class="v">${f.days30} <small>of 30</small></div></div>
		</div>
	</section>
	<section class="card">
		<div class="card-head"><h2 class="card-title">New bests <em>most recent</em></h2></div>
		${recordsFeed()
			.map((r) => `<div class="rec"><div class="t">${esc(r.name)} <span>${fmtDay(r.when)}</span></div><div class="s"><b>${fmtSet(r.kind, r.set)}</b>, up from ${fmtSet(r.kind, r.prev)}</div></div>`)
			.join('')}
	</section>
	<section class="card">
		<div class="card-head"><h2 class="card-title">Sessions per month</h2></div>
		<div class="bars">${months.map((m) => `<div><span>${m.n}</span><i style="height:${(64 * m.n) / peak}px"></i><span>${m.label}</span></div>`).join('')}</div>
	</section>`;
}
function progressHero(title) {
	const f = figures();
	const c = 2 * Math.PI * 36;
	return `<section class="hero">
		<div class="kicker">► Progress</div>
		${title}
		<div class="p-hero" style="margin-top:16px">
			<div class="p-ring"><svg viewBox="0 0 86 86"><circle cx="43" cy="43" r="36" fill="none" stroke="rgba(243,236,225,.14)" stroke-width="8"/><circle cx="43" cy="43" r="36" fill="none" stroke="#ff7a2a" stroke-width="8" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f.days30 / 30)}"/></svg><div class="n"><span>${f.days30}<small>/30</small></span></div></div>
			<div class="p-figs">
				<div class="cell"><div class="k">Sessions</div><div class="v">${f.total}</div><div class="d">all time</div></div>
				<div class="cell"><div class="k">Per week</div><div class="v">${f.perWeek}</div><div class="d">last 4 weeks</div></div>
				<div class="cell"><div class="k">Average</div><div class="v">${f.avg} <small>min</small></div><div class="d">per session</div></div>
			</div>
		</div>
		<div class="sub">The ring is days trained in the last 30.</div>
	</section>`;
}
const TREND_RULE = `<p class="muted" style="margin:0 4px">A trend compares the best set of your last three sessions of an exercise with the best of the three before. Heaviest weight counts first, then reps. Without weight it is reps, and for holds it is seconds.</p>`;

// Arrangement A: the exercises as one list, most recent first.
function progressA() {
	const names = exerciseNames().sort(byRecent);
	return `<div class="page" data-tab="${progressTab}">
		${progressHero('<h1>Are you getting <em>stronger?</em></h1>')}
		<div class="seg phone-only">
			<button class="${progressTab === 'ex' ? 'active' : ''}" data-act="ptab" data-tab="ex">Exercises</button>
			<button class="${progressTab === 'ov' ? 'active' : ''}" data-act="ptab" data-tab="ov">Overview</button>
		</div>
		<div class="two-col">
			<div class="tab-ex">
				<div class="group-h">Your exercises · ${names.length}</div>
				<div class="list">${names.map(exRow).join('')}</div>
				${TREND_RULE}
			</div>
			<div class="tab-ov">${overviewCards()}</div>
		</div>
	</div>`;
}
// Arrangement B: a status board. The same exercises, sorted by what they are doing.
function progressB() {
	const names = exerciseNames().sort(byRecent);
	const groups = [
		['up', 'Moving up', 'is-up'],
		['flat', 'Holding', ''],
		['down', 'Slipping', 'is-down'],
		['new', 'Too new to tell', '']
	];
	const count = (k) => names.filter((n) => trendOf(n).key === k).length;
	const item = (name) => {
		const kind = kindOf(name);
		const h = exHistory(name);
		const t = trendOf(name);
		return `<a class="status-item" href="${href({ s: 'exercise', id: name })}" data-nav><div style="min-width:0"><div class="t">${esc(name)}</div><div class="s">${fmtSet(kind, bestSet(kind, h[h.length - 1].sets))}${t.key === 'new' ? ` · ${t.label}` : ` · ${t.text}`}</div></div>${sparkline(name)}</a>`;
	};
	return `<div class="page" data-tab="${progressTab}">
		${progressHero(`<p class="sentence">${count('up')} of your ${names.length} exercises are <em>moving up.</em></p>`)}
		<div class="seg phone-only">
			<button class="${progressTab === 'ex' ? 'active' : ''}" data-act="ptab" data-tab="ex">Exercises</button>
			<button class="${progressTab === 'ov' ? 'active' : ''}" data-act="ptab" data-tab="ov">Overview</button>
		</div>
		<div class="tab-ex" style="display:flex;flex-direction:column;gap:14px">
			<div class="status-grid">
				${groups
					.map(([k, label, cls]) => {
						const list = names.filter((n) => trendOf(n).key === k);
						return list.length ? `<section class="status-col ${cls}"><h3><span class="n">${list.length}</span>${label}</h3>${list.map(item).join('')}</section>` : '';
					})
					.join('')}
			</div>
			${TREND_RULE}
		</div>
		<div class="tab-ov two-col even"><div>${overviewCards().split('</section>').slice(0, 2).join('</section>')}</section></div><div>${overviewCards().split('</section>').slice(2, 4).join('</section>')}</section></div></div>
	</div>`;
}
function progressEmpty() {
	return `<div class="page">
		<section class="hero"><div class="kicker">► Progress</div><h1>Nothing to chart <em>yet.</em></h1><div class="sub">Your exercises show up here after your first session, each with its own trend.</div></section>
		<section class="card empty"><h3>Log a first session</h3><p>One session is enough to list your exercises. A trend needs four sessions of the same exercise.</p><a class="btn primary" href="${href({ s: 'today', st: 'idle' })}" data-nav>Go to Today</a></section>
	</div>`;
}
function viewProgress() {
	if (route.st === 'empty') return progressEmpty();
	return route.v === 'b' ? progressB() : progressA();
}
actions.ptab = (el) => {
	progressTab = el.dataset.tab;
	render();
};

// ── The exercise page: one per name, reached from everywhere ─────────
let exShown = 6;
function enterExercise() {
	exShown = 6;
	if (!route.id || !exerciseNames().includes(route.id)) route.id = route.st === 'page' || !route.st ? 'Leg press' : 'Lat pull down';
	if (route.st === 'rename') sheet = renameSheet(route.id, route.id);
	if (route.st === 'rename-clash') sheet = renameSheet(route.id, 'Lat pulldown');
	if (route.st === 'merge') sheet = mergeSheet(route.id, likelyTwin(route.id) || '');
}
const plansUsing = (name) => PLANS.filter((p) => p.entries.includes(name)).length;
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const likelyTwin = (name) => exerciseNames().find((n) => n !== name && norm(n) === norm(name));
function chart(name) {
	const kind = kindOf(name);
	const h = exHistory(name).slice(-12);
	const bests = h.map((x) => bestSet(kind, x.sets));
	const vals = bests.map((b) => (kind === 'weight' ? b.w : kind === 'reps' ? b.r : b.s));
	if (vals.length < 2) return `<p class="muted">One session so far. The line starts with the second.</p>`;
	const min = Math.min(...vals);
	const max = Math.max(...vals);
	const W = 320;
	const H = 150;
	const x = (i) => 34 + ((W - 48) * i) / (vals.length - 1);
	const y = (v) => H - 26 - (max === min ? 45 : ((H - 50) * (v - min)) / (max - min));
	const unit = (v) => (kind === 'weight' ? fmtKg(v) : kind === 'reps' ? v : fmtSecs(v));
	const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
	return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Best set per session">
		<line x1="34" x2="${W - 14}" y1="${y(max)}" y2="${y(max)}" stroke="var(--line)" stroke-dasharray="3 4"/>
		<line x1="34" x2="${W - 14}" y1="${y(min)}" y2="${y(min)}" stroke="var(--line)" stroke-dasharray="3 4"/>
		<text x="0" y="${y(max) + 3}">${unit(max)}</text>${max === min ? '' : `<text x="0" y="${y(min) + 3}">${unit(min)}</text>`}
		<polyline points="${pts}" fill="none" stroke="var(--clay)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
		${vals.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="var(--card)" stroke="var(--clay)" stroke-width="2"/>${kind === 'weight' ? `<text x="${x(i)}" y="${y(v) - 8}" text-anchor="middle">×${bests[i].r}</text>` : ''}`).join('')}
		<text x="34" y="${H - 4}">${fmtDay(h[0].session.start)}</text><text x="${W - 14}" y="${H - 4}" text-anchor="end">${fmtDay(h[h.length - 1].session.start)}</text>
	</svg>`;
}
function viewExercise() {
	const name = route.id;
	const kind = kindOf(name);
	const h = exHistory(name);
	const t = trendOf(name);
	const all = h.map((x) => bestSet(kind, x.sets));
	const top = bestSet(kind, all);
	const st = streakOf(name);
	const twin = likelyTwin(name);
	const oneRm = kind === 'weight' && top.w >= 20 ? Math.round(Math.max(...all.map((b) => b.w * (1 + b.r / 30)))) : null;
	const list = h.slice().reverse();
	return `<div class="page">${toastHtml()}
		<section class="hero slim">
			<div class="kicker">► Exercise</div>
			<h1>${esc(name)}</h1>
			<div class="sub">${h.length} ${h.length === 1 ? 'session' : 'sessions'} since ${fmtDay(h[0].session.start)} · in ${plansUsing(name)} ${plansUsing(name) === 1 ? 'plan' : 'plans'}</div>
			<div class="hero-actions"><button class="btn on-deep sm" data-act="rename-open">Rename</button><button class="btn on-deep sm" data-act="merge-open">Merge into another</button></div>
		</section>
		${twin ? `<div class="notice">This looks like the same exercise as <b>${esc(twin)}</b>. <a href="#" data-act="merge-open">Merge them</a> to get one history.</div>` : ''}
		<div class="tiles ex-tiles">
			<div class="tile"><div class="k">Best set</div><div class="v">${fmtSet(kind, top)}</div></div>
			<div class="tile sage"><div class="k">Trend</div><div class="v" style="font-size:15px">${t.label}</div><div class="d">${t.key === 'new' ? t.text.toLowerCase() : t.text}</div></div>
			<div class="tile warn"><div class="k">In a row</div><div class="v">${st.n}</div><div class="d">at ${fmtSet(kind, st.set)}</div></div>
		</div>
		<div class="two-col even">
			<div>
				<section class="card">
					<div class="card-head"><h2 class="card-title">Best set <em>${h.length > 12 ? 'last 12 sessions' : 'per session'}</em></h2></div>
					${chart(name)}
					${kind === 'weight' ? `<p class="card-lede">The line is the heaviest set of each session. The small number is its reps.</p>` : ''}
					${oneRm ? `<p class="card-lede">Estimated one-rep max: <b>${oneRm} kg</b>, from your best set.</p>` : ''}
				</section>
			</div>
			<div>
				<section class="card">
					<div class="card-head"><h2 class="card-title">Every session <em>${h.length}</em></h2></div>
					${list
						.slice(0, exShown)
						.map((x) => `<div class="sess"><div class="when"><a href="${href({ s: 'history', st: 'session', id: x.session.id })}" data-nav>${fmtDay(x.session.start)}</a><span>${fmtClock(x.session.start)}</span></div>${pills(kind, x.sets)}${x.note ? `<div class="note">${esc(x.note)}</div>` : ''}</div>`)
						.join('')}
					${list.length > exShown ? `<button class="btn soft sm block" style="margin-top:10px" data-act="ex-more">Show ${Math.min(6, list.length - exShown)} older</button>` : ''}
				</section>
			</div>
		</div>
	</div>`;
}
function renameSheet(name, value) {
	const clash = value !== name && exerciseNames().some((n) => norm(n) === norm(value));
	const target = exerciseNames().find((n) => n !== name && norm(n) === norm(value));
	const n = exHistory(name).length;
	const p = plansUsing(name);
	return `
		<h2>Rename ${esc(name)}</h2>
		<div class="lbl" style="margin-top:14px">New name</div>
		<input class="input ${clash ? 'bad' : ''}" id="rename-input" value="${esc(value)}" data-input="rename-type" />
		${
			clash
				? `<div class="notice bad" style="margin-top:12px"><b>${esc(target)}</b> already exists, with ${exHistory(target).length} sessions. Two exercises cannot share a name. Merge them instead?</div>
				<div class="actions"><button class="btn primary" data-act="merge-open" data-target="${esc(target)}">Merge into ${esc(target)}</button><button class="btn soft" data-act="sheet-close-btn">Cancel</button></div>`
				: `<p>Changes the name in ${n} ${n === 1 ? 'session' : 'sessions'}${p ? ` and ${p} ${p === 1 ? 'plan' : 'plans'}` : ''}. Its history, bests and rest time stay with it.</p>
				<div class="actions"><button class="btn primary" data-act="rename-save" ${value.trim() && value !== name ? '' : 'disabled'}>Rename</button><button class="btn soft" data-act="sheet-close-btn">Cancel</button></div>`
		}`;
}
function mergeSheet(name, target) {
	const others = exerciseNames()
		.filter((n) => n !== name)
		.sort((a, b) => (norm(a) === norm(name) ? -1 : 0) - (norm(b) === norm(name) ? -1 : 0) || a.localeCompare(b));
	const n = exHistory(name).length;
	const p = plansUsing(name);
	const mixed = target && kindOf(target) !== kindOf(name);
	return `
		<h2>Merge ${esc(name)} into another</h2>
		<p>For two names that are the same exercise. Everything logged as ${esc(name)} moves under the name you pick.</p>
		<div class="lbl" style="margin-top:14px">Keep this name</div>
		<select class="input" data-change="merge-pick">
			<option value="">Pick an exercise…</option>
			${others.map((o) => `<option value="${esc(o)}" ${o === target ? 'selected' : ''}>${esc(o)} · ${exHistory(o).length} sessions</option>`).join('')}
		</select>
		${
			target
				? `<div class="notice ${mixed ? 'bad' : ''}" style="margin-top:12px">${n} ${n === 1 ? 'session' : 'sessions'} of <b>${esc(name)}</b> join the ${exHistory(target).length} of <b>${esc(target)}</b>.${p ? ` ${p} ${p === 1 ? 'plan switches' : 'plans switch'} to ${esc(target)}.` : ''} The name ${esc(name)} disappears. This cannot be undone.${mixed ? ' <b>These two are tracked differently</b>, so the merged history mixes weights, reps or holds.' : ''}</div>`
				: ''
		}
		<div class="actions"><button class="btn primary" data-act="merge-save" ${target ? '' : 'disabled'}>Merge ${n} ${n === 1 ? 'session' : 'sessions'}</button><button class="btn soft" data-act="sheet-close-btn">Cancel</button></div>`;
}
let mergeTarget = '';
function renameEverywhere(from, to) {
	for (const s of SESSIONS) for (const e of s.exercises) if (e.name === from) e.name = to;
	for (const p of PLANS) p.entries = [...new Set(p.entries.map((n) => (n === from ? to : n)))];
	if (!EXERCISES[to]) EXERCISES[to] = EXERCISES[from];
	if (from !== to) delete EXERCISES[from];
}
Object.assign(actions, {
	'ex-more'() {
		exShown += 6;
		render();
	},
	'rename-open'() {
		sheet = renameSheet(route.id, route.id);
		render();
		const i = $('#rename-input');
		if (i) i.focus();
	},
	'rename-type'(el) {
		const pos = el.selectionStart;
		sheet = renameSheet(route.id, el.value);
		render();
		const i = $('#rename-input');
		if (i) {
			i.focus();
			i.setSelectionRange(pos, pos);
		}
	},
	'rename-save'() {
		const to = $('#rename-input').value.trim();
		const from = route.id;
		renameEverywhere(from, to);
		sheet = null;
		history.replaceState(null, '', href({ s: 'exercise', id: to }));
		readRoute();
		flash(`Renamed ${from} to ${to}.`);
	},
	'merge-open'(el, ev) {
		if (ev) ev.preventDefault();
		mergeTarget = (el && el.dataset && el.dataset.target) || likelyTwin(route.id) || '';
		sheet = mergeSheet(route.id, mergeTarget);
		render();
	},
	'merge-pick'(el) {
		mergeTarget = el.value;
		sheet = mergeSheet(route.id, mergeTarget);
		render();
	},
	'merge-save'() {
		const from = route.id;
		const n = exHistory(from).length;
		renameEverywhere(from, mergeTarget);
		sheet = null;
		history.replaceState(null, '', href({ s: 'exercise', id: mergeTarget }));
		readRoute();
		flash(`Merged ${n} ${n === 1 ? 'session' : 'sessions'} of ${from} into ${mergeTarget}.`);
	}
});

// ── Exercises: every name, to rename or merge ────────────────────────
let exQuery = '';
function viewExercises() {
	const names = exerciseNames()
		.filter((n) => n.toLowerCase().includes(exQuery.toLowerCase()))
		.sort((a, b) => a.localeCompare(b));
	return `<div class="page">${toastHtml()}
		<section class="hero slim"><div class="kicker">► More · Exercises</div><h1>Your <em>exercise names.</em></h1><div class="sub">Rename one, or merge two that are the same thing.</div></section>
		<div class="filter-row"><input class="input" placeholder="Search your exercises…" value="${esc(exQuery)}" data-input="ex-search" id="ex-search" /></div>
		<div class="list ex-list-grid">
			${names
				.map((n) => {
					const h = exHistory(n);
					const twin = likelyTwin(n);
					return `<a class="row-link" href="${href({ s: 'exercise', id: n })}" data-nav><div class="grow"><div class="t">${esc(n)}</div><div class="s">${h.length} ${h.length === 1 ? 'session' : 'sessions'} · last ${fmtDay(h[h.length - 1].session.start)}</div></div>${twin ? `<span class="badge warn">Same as ${esc(twin)}?</span>` : ''}<span class="arrow">→</span></a>`;
				})
				.join('')}
		</div>
		${names.length ? '' : `<section class="card empty"><h3>No exercise called “${esc(exQuery)}”</h3><p>Names come from what you log. Check the spelling, or clear the search.</p><button class="btn soft" data-act="ex-clear">Clear search</button></section>`}
	</div>`;
}
actions['ex-search'] = (el) => {
	exQuery = el.value;
	const pos = el.selectionStart;
	render();
	const i = $('#ex-search');
	i.focus();
	i.setSelectionRange(pos, pos);
};
actions['ex-clear'] = () => {
	exQuery = '';
	render();
};

// ── History ──────────────────────────────────────────────────────────
const hist = { q: '', range: 'all', feel: 'all', sort: 'new', open: false };
function enterHistory() {
	Object.assign(hist, { q: '', range: 'all', feel: 'all', sort: 'new', open: route.st === 'filters' });
	if (route.st === 'no-result') hist.q = 'kettlebell';
	if (route.st === 'session' && !SESSIONS.some((s) => String(s.id) === String(route.id))) route.id = String(SESSIONS[SESSIONS.length - 1].id);
}
function filtered() {
	const q = hist.q.trim().toLowerCase();
	let list = SESSIONS.filter((s) => {
		if (hist.range !== 'all' && daysAgo(s.start) >= Number(hist.range)) return false;
		if (hist.feel !== 'all' && s.feel !== hist.feel) return false;
		if (!q) return true;
		const planName = PLANS.find((p) => p.id === s.planId).name;
		return [s.note, planName, fmtDay(s.start), ...s.exercises.map((e) => e.name)].join(' ').toLowerCase().includes(q);
	});
	list = list.slice().sort((a, b) => (hist.sort === 'new' ? b.start - a.start : hist.sort === 'old' ? a.start - b.start : b.minutes - a.minutes));
	return list;
}
const FEEL = { good: '😊', ok: '😐', bad: '😞' };
function sessionRow(s) {
	const planName = PLANS.find((p) => p.id === s.planId).name;
	const here = route.st === 'session' && String(route.id) === String(s.id);
	return `<a class="row-link ${here ? 'here' : ''}" href="${href({ s: 'history', st: 'session', id: s.id })}" data-nav>
		<div class="grow"><div class="t">${fmtDay(s.start)} ${FEEL[s.feel]} ${s.autoClosed ? '<span class="badge warn">Auto-closed</span>' : ''}</div>
		<div class="s">${s.minutes} min · ${s.exercises.length} exercises · ${esc(planName)}</div>${s.note ? `<div class="n">${esc(s.note)}</div>` : ''}</div><span class="arrow">→</span></a>`;
}
function historyList() {
	const f = figures();
	const list = filtered();
	const active = (hist.range !== 'all') + (hist.feel !== 'all') + (hist.sort !== 'new');
	let out = '';
	let month = '';
	for (const s of list) {
		const m = `${MONTHS_LONG[s.start.getMonth()]} ${s.start.getFullYear()}`;
		if (hist.sort !== 'long' && m !== month) {
			month = m;
			out += `<div class="group-h">${m}</div>`;
		}
		out += sessionRow(s);
	}
	return `
		<div class="h-line"><span><b>${f.total}</b> sessions</span><span><b>${f.last30}</b> in the last 30 days</span><span><b>${f.avg} min</b> on average</span></div>
		<div class="filter-row">
			<input class="input" placeholder="Search notes, exercises, dates…" value="${esc(hist.q)}" data-input="h-search" id="h-search" />
			<button class="chip ${hist.open || active ? 'on' : ''}" data-act="h-toggle">Filters${active ? ` · ${active}` : ''}</button>
		</div>
		${
			hist.open
				? `<div class="filter-panel">
			<label><span class="lbl">Date range</span><select class="input" data-change="h-set" data-key="range"><option value="all">All time</option><option value="30" ${hist.range === '30' ? 'selected' : ''}>Last 30 days</option><option value="90" ${hist.range === '90' ? 'selected' : ''}>Last 90 days</option></select></label>
			<label><span class="lbl">How it felt</span><select class="input" data-change="h-set" data-key="feel"><option value="all">Any</option><option value="good" ${hist.feel === 'good' ? 'selected' : ''}>Good</option><option value="ok" ${hist.feel === 'ok' ? 'selected' : ''}>Okay</option><option value="bad" ${hist.feel === 'bad' ? 'selected' : ''}>Rough</option></select></label>
			<label><span class="lbl">Sort</span><select class="input" data-change="h-set" data-key="sort"><option value="new">Newest first</option><option value="old" ${hist.sort === 'old' ? 'selected' : ''}>Oldest first</option><option value="long" ${hist.sort === 'long' ? 'selected' : ''}>Longest first</option></select></label>
			${active ? `<button class="btn soft sm full" data-act="h-clear">Clear filters</button>` : ''}
		</div>`
				: ''
		}
		${
			list.length
				? `${hist.q || active ? `<div class="muted" style="padding:0 4px">${list.length} of ${f.total} sessions</div>` : ''}<div class="list">${out}</div>`
				: `<section class="card empty"><h3>Nothing matches${hist.q ? ` “${esc(hist.q)}”` : ' these filters'}</h3><p>The search looks in notes, exercise names, plan names and dates.</p><button class="btn soft" data-act="h-clear">Clear search and filters</button></section>`
		}`;
}
function sessionDetail(s) {
	const end = new Date(s.start.getTime() + s.minutes * 60000);
	let t = new Date(s.start);
	return `
		<section class="card">
			<div class="card-head"><h2 class="card-title">${fmtDay(s.start)} ${FEEL[s.feel]}</h2>${s.autoClosed ? '<span class="badge warn">Auto-closed</span>' : ''}</div>
			<div class="muted">${fmtClock(s.start)} – ${fmtClock(end)} · ${s.minutes} min · ${s.exercises.length} exercises</div>
			${s.autoClosed ? `<p class="card-lede">You did not end this session, so it ends at the last set you logged. Edit the times if that is wrong.</p>` : ''}
			${s.note ? `<p class="serif" style="font-size:15px;color:var(--ink-2);margin:10px 0 0">${esc(s.note)}</p>` : ''}
			<div class="hero-actions"><button class="btn soft sm" data-act="plan-from" data-id="${s.id}">Save as plan</button><button class="btn soft sm" data-act="noop">Edit times</button><button class="btn danger sm" data-act="noop">Delete</button></div>
		</section>
		${s.exercises
			.map((e) => {
				const from = fmtClock(t);
				t = new Date(t.getTime() + Math.round((s.minutes / s.exercises.length) * 60000));
				return `<div class="d-ex"><a class="name" href="${href({ s: 'exercise', id: e.name })}" data-nav>${esc(e.name)}</a><div class="time">${from} – ${fmtClock(t)}</div>${pills(kindOf(e.name), e.sets)}${e.note ? `<div class="note">${esc(e.note)}</div>` : ''}</div>`;
			})
			.join('')}`;
}
function viewHistory() {
	const hero = `<section class="hero slim"><div class="kicker">► History</div><h1>Past <em>sessions.</em></h1></section>`;
	if (route.st === 'session') {
		const s = SESSIONS.find((x) => String(x.id) === String(route.id));
		return `<div class="page">${hero}<div class="two-col master"><div class="desktop-only">${historyList()}</div><div><a class="btn soft sm phone-only" style="align-self:flex-start" href="${href({ s: 'history' })}" data-nav>← All sessions</a>${sessionDetail(s)}</div></div></div>`;
	}
	return `<div class="page">${hero}${historyList()}</div>`;
}
Object.assign(actions, {
	'h-search'(el) {
		hist.q = el.value;
		const pos = el.selectionStart;
		render();
		const i = $('#h-search');
		i.focus();
		i.setSelectionRange(pos, pos);
	},
	'h-toggle'() {
		hist.open = !hist.open;
		render();
	},
	'h-set'(el) {
		hist[el.dataset.key] = el.value;
		render();
	},
	'h-clear'() {
		Object.assign(hist, { q: '', range: 'all', feel: 'all', sort: 'new' });
		render();
	}
});

// ── Plans ────────────────────────────────────────────────────────────
// One editor for every way of making a plan. A draft stays on the phone until
// it is saved, and only Save or an explicit discard removes it.
let draft = null; // { intent, id, name, entries, dirty, tried, saved }
let mergeSel = [];
let keepDraft = false;
let extraPlans = [];
const allPlans = () => PLANS.concat(extraPlans);
function entryFrom(name) {
	const def = EXERCISES[name];
	const kind = def ? def.kind : 'weight';
	return {
		name,
		reps: kind !== 'time',
		time: kind === 'time',
		weight: kind === 'weight',
		perSide: !!(def && def.perSide),
		split: false,
		notes: '',
		settings: def && def.settings ? Object.entries(def.settings).map(([k, v]) => ({ k, v })) : [],
		open: false
	};
}
function draftFromPlan(p, intent) {
	return { intent, id: intent === 'edit' ? p.id : null, name: intent === 'edit' ? p.name : `${p.name} (copy)`, entries: p.entries.map(entryFrom), dirty: intent !== 'edit', tried: false };
}
function enterPlans() {
	if (keepDraft) {
		keepDraft = false;
		return;
	}
	extraPlans = [];
	draft = null;
	mergeSel = [];
	const st = route.st;
	if (st === 'edit') draft = draftFromPlan(PLANS.find((p) => String(p.id) === String(route.id)) || PLANS[0], 'edit');
	if (st === 'new') draft = { intent: 'new', id: null, name: '', entries: [], dirty: true, tried: false };
	if (st === 'error') {
		draft = draftFromPlan(PLANS[1], 'edit');
		draft.name = '';
		draft.entries[3].settings.push({ k: 'Elbow', v: '' });
		draft.entries[3].open = true;
		draft.dirty = true;
		draft.tried = true;
	}
	if (st === 'unsaved') {
		sheet = `<h2>You have an unsaved plan</h2>
			<p><b>Full body A (copy)</b>, 6 exercises, last changed 12 minutes ago. It is kept on this phone until you save or discard it.</p>
			<div class="actions"><button class="btn primary" data-act="draft-resume">Resume it</button><button class="btn danger" data-act="draft-discard">Discard it and start a new plan</button><button class="btn soft" data-act="sheet-close-btn">Cancel</button></div>`;
	}
	if (st === 'merge') mergeSel = [1, 3];
	if (st === 'merge-limit') {
		const long = (id, name, n) => ({ id, name, entries: Array.from({ length: n }, (_, i) => exerciseNames()[i % exerciseNames().length]) });
		extraPlans = [long(8, 'Long circuit', 38), long(9, 'Travel circuit', 27)];
		mergeSel = [8, 9, 1];
	}
	if (st === 'from-session') {
		const s = SESSIONS.find((x) => String(x.id) === String(route.id)) || SESSIONS[SESSIONS.length - 1];
		draft = { intent: 'from-session', id: null, name: `${fmtDay(s.start)} session`, entries: s.exercises.map((e) => entryFrom(e.name)), dirty: true, tried: false };
	}
}
function draftErrors() {
	const errs = [];
	if (!draft.name.trim()) errs.push({ at: 'name', text: 'Give the plan a name.' });
	if (!draft.entries.length) errs.push({ at: 'list', text: 'Add at least one exercise.' });
	if (draft.entries.length > 64) errs.push({ at: 'list', text: `A plan holds 64 exercises at most. Remove ${draft.entries.length - 64}.` });
	draft.entries.forEach((e, i) => {
		if (!e.name.trim()) errs.push({ at: i, field: 'name', text: `Exercise ${i + 1} needs a name.` });
		if (e.settings.some((s) => !s.k.trim() || !s.v.trim())) errs.push({ at: i, field: 'settings', text: `${e.name || `Exercise ${i + 1}`}: a setting needs a name and a value. Fill it in or remove it.` });
	});
	return errs;
}
function entrySummary(e) {
	const bits = [e.time ? 'Time' : 'Reps'];
	if (e.reps && e.time) bits[0] = 'Reps and time';
	if (e.weight) bits.push(e.perSide ? (e.split ? 'Weight, left and right apart' : 'Weight per side') : 'Weight');
	for (const s of e.settings) if (s.k && s.v) bits.push(`${s.k} ${s.v}`);
	return bits.join(' · ');
}
let addQuery = '';
function entryHtml(e, i, errs) {
	const mine = errs.filter((x) => x.at === i);
	const chk = (key, label, disabled) => `<button class="chip ${e[key] ? 'on' : ''}" data-act="e-toggle" data-i="${i}" data-key="${key}" ${disabled ? 'disabled style="opacity:.4"' : ''}>${e[key] ? '✓ ' : ''}${label}</button>`;
	return `<div class="entry ${mine.length ? 'bad' : ''}" data-entry="${i}">
		<div class="bar">
			<span class="grip" data-grip="${i}" title="Drag to reorder" aria-hidden="true">⋮⋮</span>
			<button class="mid" data-act="e-open" data-i="${i}" aria-expanded="${e.open}"><div class="t">${i + 1}. ${esc(e.name || 'Unnamed exercise')}</div><div class="s">${esc(entrySummary(e))}</div></button>
			<button class="mv" data-act="e-move" data-i="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(e.name)} up">↑</button>
			<button class="mv" data-act="e-move" data-i="${i}" data-dir="1" ${i === draft.entries.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(e.name)} down">↓</button>
		</div>
		${
			e.open
				? `<div class="cfg">
			<label><span class="lbl">Exercise</span><input class="input ${mine.some((x) => x.field === 'name') ? 'bad' : ''}" value="${esc(e.name)}" data-input="e-field" data-i="${i}" data-key="name" /></label>
			<div><span class="lbl">It tracks</span><div class="chips">${chk('reps', 'Reps')}${chk('time', 'Time')}${chk('weight', 'Weight')}${chk('perSide', 'Per side', !e.weight)}${chk('split', 'Left and right apart', !e.perSide)}</div></div>
			<label><span class="lbl">Note for next time</span><input class="input" value="${esc(e.notes)}" placeholder="Cues, tempo…" data-input="e-field" data-i="${i}" data-key="notes" /></label>
			<div><span class="lbl">Settings</span>
				${e.settings.map((s, j) => `<div class="setting-row"><input class="input ${draft.tried && !s.k.trim() ? 'bad' : ''}" value="${esc(s.k)}" placeholder="Seat, band, pin…" data-input="e-setting" data-i="${i}" data-j="${j}" data-key="k" /><input class="input ${draft.tried && !s.v.trim() ? 'bad' : ''}" value="${esc(s.v)}" placeholder="Value" data-input="e-setting" data-i="${i}" data-j="${j}" data-key="v" /><button class="x-btn" data-act="e-setting-del" data-i="${i}" data-j="${j}" aria-label="Remove setting">✕</button></div>`).join('')}
				${mine.filter((x) => x.field === 'settings').map((x) => `<div class="field-err">A setting needs a name and a value. Fill it in or remove it.</div>`).join('')}
				<button class="btn soft sm" style="margin-top:8px" data-act="e-setting-add" data-i="${i}">+ Setting</button>
			</div>
			<button class="btn danger sm" style="align-self:flex-start" data-act="e-remove" data-i="${i}">Remove from plan</button>
		</div>`
				: ''
		}
	</div>`;
}
function planEditor() {
	const errs = draft.tried ? draftErrors() : [];
	const nameErr = errs.find((x) => x.at === 'name');
	const listErr = errs.filter((x) => x.at === 'list');
	const known = exerciseNames().concat(Object.keys(EXERCISES)).filter((n, i, a) => a.indexOf(n) === i);
	const q = addQuery.trim().toLowerCase();
	const sugg = q ? known.filter((n) => n.toLowerCase().includes(q)).slice(0, 5) : [];
	const exact = known.some((n) => n.toLowerCase() === q);
	const titles = { edit: 'Edit plan', new: 'New plan', duplicate: 'New plan from a copy', merge: 'New plan from a merge', 'from-session': 'New plan from a session' };
	const state = errs.length
		? `<b>${errs.length} ${errs.length === 1 ? 'thing' : 'things'} to fix</b> before it can be saved`
		: draft.saved && !draft.dirty
			? '<b>Saved.</b>'
			: draft.dirty
				? draft.intent === 'edit'
					? '<b>Unsaved changes</b>, kept on this phone'
					: '<b>Not saved yet</b>, kept on this phone'
				: 'No changes';
	return `<div class="page">${toastHtml()}
		<section class="hero slim"><div class="kicker">► Plans</div><h1>${titles[draft.intent]}</h1><div class="sub">A plan is an ordered list of exercises. Sets, reps and weights come from what you did last time.</div></section>
		${errs.length ? `<div class="notice bad"><b>This plan cannot be saved yet.</b><br>${errs.map((e) => esc(e.text)).join('<br>')}</div>` : ''}
		<section class="card">
			<label><span class="lbl">Plan name</span><input class="input ${nameErr ? 'bad' : ''}" value="${esc(draft.name)}" placeholder="Leg day, Full body A…" data-input="d-name" id="d-name" /></label>
			${nameErr ? `<div class="field-err">${nameErr.text}</div>` : ''}
		</section>
		<section class="card">
			<div class="card-head"><h2 class="card-title">Exercises <em>${draft.entries.length} of 64</em></h2></div>
			${listErr.map((e) => `<div class="field-err" style="margin:0 0 10px">${esc(e.text)}</div>`).join('')}
			<div class="list" id="entries">${draft.entries.map((e, i) => entryHtml(e, i, errs)).join('')}</div>
			${draft.entries.length ? '' : `<p class="muted" style="margin:0 0 10px">No exercise yet. Add the first one below.</p>`}
			<div style="margin-top:12px"><span class="lbl">Add an exercise</span>
				<input class="input" placeholder="Search your exercises, or type a new one…" value="${esc(addQuery)}" data-input="d-add-type" id="d-add" />
				${q ? `<div class="suggest">${sugg.map((n) => `<button data-act="d-add" data-name="${esc(n)}">${esc(n)}<span>${exHistory(n).length ? `${exHistory(n).length} sessions` : 'never logged'}</span></button>`).join('')}${exact ? '' : `<button data-act="d-add" data-name="${esc(addQuery.trim())}">Add “${esc(addQuery.trim())}”<span>new exercise</span></button>`}</div>` : ''}
			</div>
		</section>
		${draft.intent === 'edit' ? `<div class="chips"><button class="btn soft sm" data-act="d-duplicate">Duplicate</button><button class="btn danger sm" data-act="noop">Delete plan</button></div>` : ''}
		<div class="savebar"><div class="state">${state}</div><button class="btn soft sm" data-act="d-cancel">${draft.dirty ? 'Cancel' : 'Close'}</button><button class="btn primary sm" data-act="d-save">Save plan</button></div>
	</div>`;
}
function planUsage(p) {
	const used = SESSIONS.filter((s) => s.planId === p.id);
	return used.length ? `used ${used.length} times · last ${fmtDay(used[used.length - 1].start)}` : 'never used';
}
function planList() {
	return `<div class="page">${toastHtml()}
		<section class="hero slim"><div class="kicker">► Plans</div><h1>Repeatable <em>workouts.</em></h1>
			<div class="hero-actions"><button class="btn primary sm" data-act="p-new">+ New plan</button><button class="btn on-deep sm" data-act="p-merge">Merge plans</button></div></section>
		<div class="list ex-list-grid">${PLANS.map((p) => `<div class="row-link"><a class="grow" style="text-decoration:none" href="${href({ s: 'plans', st: 'edit', id: p.id })}" data-nav><div class="t">${esc(p.name)}</div><div class="s">${p.entries.length} exercises · ${planUsage(p)}</div></a><a class="btn soft sm" href="${href({ s: 'today', st: 'plan-next' })}" data-nav>Start</a></div>`).join('')}</div>
		<p class="muted" style="margin:0 4px">Tap a plan to edit it. To make one from a workout, open the session in History and choose “Save as plan”.</p>
	</div>`;
}
function planMerge() {
	const chosen = mergeSel.map((id) => allPlans().find((p) => p.id === id));
	const total = chosen.reduce((n, p) => n + p.entries.length, 0);
	const over = total > 64;
	return `<div class="page">
		<section class="hero slim"><div class="kicker">► Plans</div><h1>Merge <em>plans.</em></h1><div class="sub">Pick two or more. You get a new plan to edit, and the ones you pick stay as they are.</div></section>
		<section class="card">
			<div class="card-head"><h2 class="card-title">1. Pick the plans</h2></div>
			<div class="list">${allPlans()
				.map((p) => {
					const pos = mergeSel.indexOf(p.id);
					return `<button class="pick ${pos >= 0 ? 'on' : ''}" data-act="m-pick" data-id="${p.id}"><span class="box">${pos >= 0 ? pos + 1 : ''}</span><span class="grow" style="flex:1"><div style="font:800 15px/1.2 Onest">${esc(p.name)}</div><div class="muted">${p.entries.length} exercises</div></span></button>`;
				})
				.join('')}</div>
		</section>
		<section class="card">
			<div class="card-head"><h2 class="card-title">2. Put them in order</h2></div>
			${
				chosen.length
					? `<div class="list">${chosen.map((p, i) => `<div class="entry"><div class="bar" style="padding-left:12px"><div class="mid"><div class="t">${i + 1}. ${esc(p.name)}</div><div class="s">${p.entries.length} exercises</div></div><button class="mv" data-act="m-move" data-i="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} up">↑</button><button class="mv" data-act="m-move" data-i="${i}" data-dir="1" ${i === chosen.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} down">↓</button></div></div>`).join('')}</div>`
					: `<p class="muted" style="margin:0">Nothing picked yet.</p>`
			}
			<div style="margin-top:14px" class="meter ${over ? 'bad' : ''}"><i style="width:${Math.min(100, (100 * total) / 64)}%"></i></div>
			<p class="card-lede"><b style="color:var(--ink)">${total} of 64 exercises.</b> ${over ? `That is ${total - 64} too many to save. Unpick a plan, or continue and remove ${total - 64} in the editor.` : 'Exercises that appear in two plans are kept twice, so you decide which to remove.'}</p>
		</section>
		<div class="savebar"><div class="state">${chosen.length < 2 ? 'Pick at least <b>two plans</b>' : `<b>${chosen.length} plans</b>, ${total} exercises`}</div><button class="btn soft sm" data-act="d-back">Cancel</button><button class="btn primary sm" data-act="m-continue" ${chosen.length < 2 ? 'disabled' : ''}>Continue to the editor</button></div>
	</div>`;
}
function viewPlans() {
	if (route.st === 'merge' || route.st === 'merge-limit') return planMerge();
	return draft ? planEditor() : planList();
}
const touch = () => {
	draft.dirty = true;
	draft.saved = false;
};
function refocus(id, pos) {
	const i = $(id);
	if (i) {
		i.focus();
		if (pos != null) i.setSelectionRange(pos, pos);
	}
}
Object.assign(actions, {
	'p-new'() {
		go({ s: 'plans', st: 'new' });
	},
	'p-merge'() {
		go({ s: 'plans', st: 'merge' });
	},
	'plan-from'(el) {
		go({ s: 'plans', st: 'from-session', id: el.dataset.id });
	},
	'draft-resume'() {
		sheet = null;
		draft = draftFromPlan(PLANS[0], 'duplicate');
		draft.entries.push(entryFrom('Goblet squat'));
		render();
	},
	'draft-discard'() {
		go({ s: 'plans', st: 'new' });
	},
	'd-name'(el) {
		draft.name = el.value;
		touch();
		if (draft.tried) {
			const pos = el.selectionStart;
			render();
			refocus('#d-name', pos);
		}
	},
	'd-add-type'(el) {
		addQuery = el.value;
		const pos = el.selectionStart;
		render();
		refocus('#d-add', pos);
	},
	'd-add'(el) {
		draft.entries.push(entryFrom(el.dataset.name));
		addQuery = '';
		touch();
		render();
	},
	'd-duplicate'() {
		draft = draftFromPlan(PLANS.find((p) => p.id === draft.id), 'duplicate');
		render();
		window.scrollTo(0, 0);
	},
	'd-cancel'() {
		if (!draft.dirty) return go({ s: 'plans' });
		sheet = `<h2>Discard this plan?</h2><p>${draft.intent === 'edit' ? 'Your changes to' : 'The unsaved plan'} <b>${esc(draft.name || 'without a name')}</b> will be gone for good.</p>
			<div class="actions"><button class="btn danger" data-act="d-back">Discard</button><button class="btn primary" data-act="sheet-close-btn">Keep editing</button></div>`;
		render();
	},
	'd-back'() {
		go({ s: 'plans' });
	},
	'd-save'() {
		draft.tried = true;
		if (draftErrors().length) {
			render();
			window.scrollTo(0, 0);
			return;
		}
		const entries = draft.entries.map((e) => e.name);
		if (draft.intent === 'edit') Object.assign(PLANS.find((p) => p.id === draft.id), { name: draft.name.trim(), entries });
		else {
			const id = Math.max(...PLANS.map((p) => p.id)) + 1;
			PLANS.push({ id, name: draft.name.trim(), entries });
			draft.id = id;
			draft.intent = 'edit';
		}
		draft.dirty = false;
		draft.tried = false;
		draft.saved = true;
		flash(`Saved ${draft.name.trim()}.`);
	},
	'e-open'(el) {
		const e = draft.entries[el.dataset.i];
		e.open = !e.open;
		render();
	},
	'e-move'(el) {
		const i = Number(el.dataset.i);
		const j = i + Number(el.dataset.dir);
		[draft.entries[i], draft.entries[j]] = [draft.entries[j], draft.entries[i]];
		touch();
		render();
	},
	'e-toggle'(el) {
		const e = draft.entries[el.dataset.i];
		const k = el.dataset.key;
		e[k] = !e[k];
		// The owner's rules: every exercise tracks reps or time; per side needs
		// weight; left and right apart needs per side.
		if (!e.reps && !e.time) e[k === 'reps' ? 'time' : 'reps'] = true;
		if (!e.weight) e.perSide = false;
		if (!e.perSide) e.split = false;
		touch();
		render();
	},
	'e-field'(el) {
		draft.entries[el.dataset.i][el.dataset.key] = el.value;
		touch();
	},
	'e-setting'(el) {
		draft.entries[el.dataset.i].settings[el.dataset.j][el.dataset.key] = el.value;
		touch();
	},
	'e-setting-add'(el) {
		draft.entries[el.dataset.i].settings.push({ k: '', v: '' });
		touch();
		render();
	},
	'e-setting-del'(el) {
		draft.entries[el.dataset.i].settings.splice(el.dataset.j, 1);
		touch();
		render();
	},
	'e-remove'(el) {
		draft.entries.splice(el.dataset.i, 1);
		touch();
		render();
	},
	'm-pick'(el) {
		const id = Number(el.dataset.id);
		mergeSel = mergeSel.includes(id) ? mergeSel.filter((x) => x !== id) : mergeSel.concat(id);
		render();
	},
	'm-move'(el) {
		const i = Number(el.dataset.i);
		const j = i + Number(el.dataset.dir);
		[mergeSel[i], mergeSel[j]] = [mergeSel[j], mergeSel[i]];
		render();
	},
	'm-continue'() {
		const chosen = mergeSel.map((id) => allPlans().find((p) => p.id === id));
		draft = { intent: 'merge', id: null, name: chosen.map((p) => p.name).join(' + '), entries: chosen.flatMap((p) => p.entries.map(entryFrom)), dirty: true, tried: false };
		keepDraft = true;
		go({ s: 'plans', st: 'new' });
	}
});
// Drag an entry by its grip. The arrows next to it do the same without dragging.
let dragging = null;
document.addEventListener('pointerdown', (ev) => {
	const grip = ev.target.closest('[data-grip]');
	if (!grip || !draft) return;
	dragging = Number(grip.dataset.grip);
	ev.preventDefault();
	const mark = () => {
		const el = $(`[data-entry="${dragging}"]`);
		if (el) el.classList.add('dragging');
	};
	mark();
	const move = (e) => {
		const over = document.elementFromPoint(e.clientX, e.clientY);
		const target = over && over.closest('[data-entry]');
		if (!target) return;
		const j = Number(target.dataset.entry);
		if (j === dragging) return;
		const [item] = draft.entries.splice(dragging, 1);
		draft.entries.splice(j, 0, item);
		dragging = j;
		touch();
		render();
		mark();
	};
	const up = () => {
		window.removeEventListener('pointermove', move);
		window.removeEventListener('pointerup', up);
		dragging = null;
		render();
	};
	window.addEventListener('pointermove', move);
	window.addEventListener('pointerup', up);
});

// ── More ─────────────────────────────────────────────────────────────
function viewMore() {
	const row = (title, sub, link) => (link ? `<a class="row-link" href="${link}" data-nav><div class="grow"><div class="t">${title}</div><div class="s">${sub}</div></div><span class="arrow">→</span></a>` : `<div class="row-link" style="opacity:.55"><div class="grow"><div class="t">${title}</div><div class="s">${sub}</div></div></div>`);
	return `<div class="page">
		<section class="hero slim"><div class="kicker">► More</div><h1>Everything <em>else.</em></h1></section>
		<div class="list">
			${row('Exercises', 'Rename an exercise, or merge two that are the same', href({ s: 'exercises' }))}
			${row('Settings', 'Unchanged, not drawn in this prototype')}
			${row('Backups', 'Unchanged, not drawn in this prototype')}
			${row('Help', 'Unchanged, not drawn in this prototype')}
		</div>
	</div>`;
}

readRoute();
enter();
