// fontkit ships no types. This declares the little the font tests read.
declare module 'fontkit' {
	export interface Font {
		familyName: string;
		variationAxes: Record<string, { min: number; default: number; max: number }>;
		hasGlyphForCodePoint(codePoint: number): boolean;
	}
	export function create(buffer: Uint8Array): Font;
}
