/**
 * Plotline colors. Pure, so it can be unit tested.
 *
 * Mid-tone colors that stay readable on both light and dark themes, ordered so
 * neighbours in the list look clearly different.
 */
export const PLOTLINE_PALETTE: readonly string[] = [
	"#e5484d", // red
	"#0091ff", // blue
	"#46a758", // green
	"#f76b15", // orange
	"#8e4ec6", // purple
	"#12a594", // teal
	"#d6409f", // pink
	"#ffb224", // amber
	"#5b5bd6", // indigo
	"#978365", // bronze
	"#e54666", // crimson
	"#00a2c7", // cyan
];

const norm = (c: string) => c.trim().toLowerCase();

/**
 * A color for every plotline: its own `color:` if it has one, otherwise the
 * next palette color nobody else is using (in the order given). If there are
 * more plotlines than colors, the palette repeats.
 */
export function assignPlotlineColors(plotlines: { key: string; color: string | null }[]): Map<string, string> {
	const out = new Map<string, string>();
	const used = new Set<string>();
	for (const p of plotlines) {
		if (p.color) {
			out.set(p.key, p.color);
			used.add(norm(p.color));
		}
	}
	let next = 0;
	for (const p of plotlines) {
		if (out.has(p.key)) continue;
		const free = PLOTLINE_PALETTE.find((c) => !used.has(norm(c)));
		const color = free ?? PLOTLINE_PALETTE[next++ % PLOTLINE_PALETTE.length];
		out.set(p.key, color);
		used.add(norm(color));
	}
	return out;
}

/** The first palette color not in `used` (for a new plotline note). */
export function unusedPlotlineColor(used: (string | null)[]): string {
	const taken = new Set(used.filter((c): c is string => !!c).map(norm));
	return PLOTLINE_PALETTE.find((c) => !taken.has(norm(c))) ?? PLOTLINE_PALETTE[taken.size % PLOTLINE_PALETTE.length];
}
