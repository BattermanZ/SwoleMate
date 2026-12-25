import { standingSetText } from '$lib/today/standing';
import type { ExerciseFigures } from '$lib/types';

/**
 * The trend of an exercise in words. The server decides it
 * (`server/src/exercise_trend.rs`); this only words its answer.
 */
export type TrendWords = {
	/** "↑ Up", or the number of sessions when it is too new to tell. */
	label: string;
	/** "up from 80 kg × 8". */
	detail: string;
};

export function sessionsText(count: number): string {
	return `${count} ${count === 1 ? 'session' : 'sessions'}`;
}

export function trendWords(
	figures: Pick<ExerciseFigures, 'trend' | 'tracked' | 'compared' | 'sessions'>
): TrendWords {
	const { trend, tracked, compared, sessions } = figures;
	const from = trend.before && tracked ? standingSetText(trend.before, tracked) : '';
	switch (trend.direction) {
		case 'up':
			return { label: '↑ Up', detail: `up from ${from}` };
		case 'down':
			return { label: '↓ Down', detail: `down from ${from}` };
		case 'holding':
			return { label: '→ Holding', detail: 'same as before' };
		case 'new':
			return {
				// Earlier sessions that tracked something else are not compared.
				label:
					compared < sessions ? `${compared} of ${sessionsText(sessions)}` : sessionsText(compared),
				detail: 'too new to tell'
			};
	}
}
