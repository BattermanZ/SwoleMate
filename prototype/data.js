// Invented data for the prototype. One rule makes all of it: every exercise has
// a series of "best set per session", and each session of a plan takes the next
// value of each of its exercises. Nothing here comes from a real account.

const TODAY = new Date(2026, 11, 24, 10, 32); // Thursday 24 December 2026

// kind: 'weight' (kg x reps), 'reps' (no weight), 'time' (seconds held)
const EXERCISES = {
	'Cycle warm-up': { kind: 'time', sets: 1, rest: 0, series: [300, 300, 300, 300, 300, 300] },
	'Leg press': {
		kind: 'weight',
		sets: 3,
		rest: 120,
		settings: { Seat: '4' },
		series: [[60, 10], [60, 12], [65, 10], [65, 10], [70, 8], [70, 10], [70, 12], [75, 10], [75, 10], [80, 8], [80, 10], [85, 8], [85, 10]],
		notes: ['Seat at 4. Slow on the way down.', 'Felt heavy on the last set.']
	},
	'Seated row': {
		kind: 'weight',
		sets: 3,
		rest: 90,
		series: [[25, 12], [27.5, 12], [30, 12], [30, 12], [30, 12], [30, 12], [30, 12]],
		notes: ['Elbows close. Could go heavier.']
	},
	'Hip abduction': {
		kind: 'weight',
		sets: 3,
		rest: 150,
		series: [[20, 10], [22.5, 8], [22.5, 10], [25, 8], [25, 8], [25, 10]],
		notes: ['Raised to 10 reps on every set.']
	},
	'Lat pulldown': {
		kind: 'weight',
		sets: 3,
		rest: 90,
		series: [[40, 10], [40, 10], [40, 8], [37.5, 10], [37.5, 8], [35, 10], [35, 10]],
		notes: ['Shoulder still sore, kept it light.']
	},
	'Push-up': { kind: 'reps', sets: 3, rest: 60, series: [8, 9, 10, 10, 12, 12, 14] },
	'Calf raise': { kind: 'reps', sets: 3, rest: 45, perSide: true, series: [15, 15, 15, 15, 15, 15] },
	Plank: { kind: 'time', sets: 2, rest: 60, series: [45, 45, 50, 60, 60, 70, 75] },
	'Shoulder rotation': {
		kind: 'weight',
		sets: 3,
		rest: 45,
		settings: { Band: 'Red' },
		series: [[2, 12], [2, 12], [2, 15], [3, 10], [3, 12]]
	},
	'Goblet squat': { kind: 'weight', sets: 3, rest: 90, series: [[12, 10]] },
	'Lat pull down': { kind: 'weight', sets: 3, rest: 90, series: [[35, 10], [35, 10], [37.5, 10]] },
	'Farmer carry': { kind: 'weight', sets: 3, rest: 90, series: [] }
};

const PLANS = [
	{ id: 1, name: 'Full body A', entries: ['Cycle warm-up', 'Leg press', 'Seated row', 'Hip abduction', 'Plank'] },
	{ id: 2, name: 'Full body B', entries: ['Cycle warm-up', 'Lat pulldown', 'Push-up', 'Shoulder rotation', 'Calf raise', 'Plank'] },
	{ id: 3, name: 'Home mobility', entries: ['Shoulder rotation', 'Calf raise', 'Push-up'] }
];

const SESSION_NOTES = ['Short on time, skipped the cool-down.', 'Good one. Slept well.', 'Gym was packed.', 'First session after the trip.'];

// Sessions run backwards from Sunday 20 December 2026. The gaps between them,
// the plan rotation and the odd session out all repeat on fixed cycles.
function buildSessions() {
	const gaps = [4, 3, 2, 3, 4, 2, 3, 2, 5, 3, 2, 4, 3, 3];
	const rotation = [1, 2, 1, 2, 3, 1, 2];
	const out = [];
	let day = new Date(2026, 11, 20);
	for (let i = 0; i < 38; i++) {
		let planId = rotation[i % rotation.length];
		let names = PLANS.find((p) => p.id === planId).entries.slice();
		if (i >= 33 && planId === 2) names = names.map((n) => (n === 'Lat pulldown' ? 'Lat pull down' : n)); // the old typo
		if (i === 9) names.push('Goblet squat');
		const weekend = day.getDay() === 0 || day.getDay() === 6;
		const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), weekend ? 10 : 18, weekend ? 40 : 10);
		const minutes = 20 + names.length * 8;
		out.push({
			id: 300 - i,
			start,
			minutes,
			planId,
			names,
			feel: i % 6 === 4 ? 'ok' : 'good',
			note: i % 4 === 1 ? SESSION_NOTES[((i - 1) / 4) % SESSION_NOTES.length] : '',
			autoClosed: i === 6
		});
		day = new Date(day.getFullYear(), day.getMonth(), day.getDate() - gaps[i % gaps.length]);
	}
	out.reverse(); // oldest first
	const seen = {};
	for (const s of out) {
		s.exercises = s.names.map((name) => {
			const total = out.filter((o) => o.names.includes(name)).length;
			const n = (seen[name] = (seen[name] || 0) + 1); // 1-based occurrence
			const def = EXERCISES[name];
			const idx = Math.max(0, def.series.length - 1 - (total - n));
			const best = def.series[idx];
			const sets = [];
			for (let k = 0; k < def.sets; k++) {
				if (def.kind === 'weight') sets.push({ w: best[0], r: best[1] });
				else if (def.kind === 'reps') sets.push({ r: best });
				else sets.push({ s: best });
			}
			const note = def.notes && total - n < def.notes.length ? def.notes[total - n] : '';
			return { name, sets, note };
		});
	}
	return out;
}

const SESSIONS = buildSessions();
