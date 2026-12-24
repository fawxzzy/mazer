export type CvdKind = 'protan' | 'deutan' | 'tritan';
export type RgbTriple = readonly [number, number, number];
export const CVD_KINDS: readonly CvdKind[];
export const CVD_MATRICES: Readonly<Record<CvdKind, readonly (readonly number[])[]>>;
export function simulateCvdRgb(rgb: readonly number[], kind: CvdKind | 'none'): [number, number, number];
export function rgbToLab(rgb: readonly number[]): [number, number, number];
export function deltaE(a: readonly number[], b: readonly number[]): number;
export function deltaEUnder(a: readonly number[], b: readonly number[], kind: CvdKind): number;
