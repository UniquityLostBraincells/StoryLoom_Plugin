/**
 * The relationship graph: what to draw, and where.
 *
 * - One dot per character (with a note, or named in POV/cast/family with no note).
 *   Bigger dots for characters in more scenes.
 * - A line between characters who share scenes. Thicker for more shared
 *   scenes; solid if they are ever both there (POV or cast), faint if they are
 *   only ever named or linked together.
 * - A labelled family line for each family tie, even without shared scenes,
 *   and the same for named relationships (`relationships:`), in another colour.
 * - Coloured rings round the dots of faction members.
 *
 * Positions come from a simple force layout: dots push each other apart, lines
 * pull them together. Dots the writer has placed by hand stay where they are.
 *
 * Pure functions, no Obsidian imports, so they can be unit tested.
 */

import { PLOTLINE_PALETTE } from "./colors";
import type { Faction, FamilyTie } from "./relations";
import type { Appearance, CharacterPair } from "./types";

export interface GraphNode {
	key: string;
	name: string;
	path: string | null;
	/** How many scenes the character appears in. */
	scenes: number;
	/** Faction keys, in the same order as GraphData.factions. */
	factions: string[];
	/** Faction keys this character leads. */
	leads: string[];
}

export interface SceneEdge {
	a: string;
	b: string;
	/** Shared scenes, in any way. */
	scenes: number;
	/** Shared scenes with both there (POV or cast). */
	present: number;
}

export interface FamilyEdge {
	/** The note the tie is written in. */
	from: string;
	to: string;
	/** `to` is `from`'s <label>, e.g. "sister". */
	label: string;
	/** What `from` is to `to`, if known, e.g. "sibling". */
	opposite: string | null;
}

export interface GraphFaction {
	key: string;
	name: string;
	path: string | null;
	color: string;
}

export interface GraphData {
	nodes: GraphNode[];
	sceneEdges: SceneEdge[];
	familyEdges: FamilyEdge[];
	/** Named relationships (friend, rival...), drawn like family in another colour. */
	relationshipEdges: FamilyEdge[];
	factions: GraphFaction[];
}

/** The parts of the story snapshot the graph needs. */
export interface GraphInput {
	chapters: { scenes: { appearances: Appearance[] }[] }[];
	entities: { path: string; name: string; type: string; frontmatter: Record<string, unknown> }[];
	pairs: CharacterPair[];
	family: FamilyTie[];
	relationships?: FamilyTie[];
	factions: Faction[];
}

export function buildGraph(input: GraphInput): GraphData {
	const nodes = new Map<string, GraphNode>();
	const node = (key: string, name: string, path: string | null): GraphNode => {
		let n = nodes.get(key);
		if (!n) nodes.set(key, (n = { key, name, path, scenes: 0, factions: [], leads: [] }));
		return n;
	};

	for (const e of input.entities) if (e.type === "character") node(e.path, e.name, e.path);
	for (const c of input.chapters) {
		for (const s of c.scenes) {
			for (const a of s.appearances) if (a.type === "character") node(a.key, a.name, a.path).scenes++;
		}
	}
	for (const t of [...input.family, ...(input.relationships ?? [])]) {
		node(t.from.key, t.from.name, t.from.path);
		node(t.to.key, t.to.name, t.to.path);
	}

	// Factions: their own `color:` if set, otherwise palette colors in name order.
	const colorOf = (f: Faction): string | null => {
		const fm = f.path ? input.entities.find((e) => e.path === f.path)?.frontmatter : undefined;
		return typeof fm?.color === "string" && fm.color.trim() ? fm.color.trim() : null;
	};
	const used = new Set(input.factions.map(colorOf).filter((c): c is string => !!c).map((c) => c.toLowerCase()));
	const free = PLOTLINE_PALETTE.filter((c) => !used.has(c.toLowerCase()));
	let next = 0;
	const factions: GraphFaction[] = input.factions.map((f) => ({
		key: f.key,
		name: f.name,
		path: f.path,
		color: colorOf(f) ?? (free.length ? free[next++ % free.length] : PLOTLINE_PALETTE[next++ % PLOTLINE_PALETTE.length]),
	}));
	for (const f of input.factions) {
		for (const m of f.members) {
			const n = node(m.member.key, m.member.name, m.member.path);
			n.factions.push(f.key);
			if (m.leader) n.leads.push(f.key);
		}
	}

	return {
		nodes: [...nodes.values()].sort((a, b) => a.name.localeCompare(b.name)),
		sceneEdges: input.pairs.map((p) => ({ a: p.a.key, b: p.b.key, scenes: p.scenes.length, present: p.present })),
		familyEdges: input.family.map(toEdge),
		relationshipEdges: (input.relationships ?? []).map(toEdge),
		factions,
	};
}

function toEdge(t: FamilyTie): FamilyEdge {
	return { from: t.from.key, to: t.to.key, label: t.label, opposite: t.opposite };
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/** Dot radius: 10 for a character in no scenes, growing slowly with more. */
export function nodeRadius(scenes: number): number {
	return Math.round(10 + Math.min(16, Math.sqrt(scenes) * 3));
}

/** Line width for a number of shared scenes: 1.5 for one, up to 9. */
export function edgeWidth(scenes: number): number {
	return Math.min(9, 1 + Math.log2(1 + scenes) * 1.6);
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface Point {
	x: number;
	y: number;
}

export interface LayoutLink {
	a: string;
	b: string;
	/** How strongly the two pull together (1 = normal). */
	weight: number;
}

export interface LayoutOptions {
	/** Positions that must not change (placed by hand). */
	fixed?: Map<string, Point>;
	/** Where moving dots start (e.g. where they were before). */
	start?: Map<string, Point>;
	iterations?: number;
	/** The distance two linked dots settle at. */
	spacing?: number;
}

/**
 * Work out a position for every key. Deterministic: the same input always gives
 * the same picture, so the graph doesn't jump around when a note changes.
 */
export function layoutGraph(keys: string[], links: LayoutLink[] = [], opts: LayoutOptions = {}): Map<string, Point> {
	const fixed = opts.fixed ?? new Map<string, Point>();
	const start = opts.start ?? new Map<string, Point>();
	const k = opts.spacing ?? 150;
	const iterations = opts.iterations ?? 300;

	const neighbours = new Map<string, string[]>();
	for (const l of links) {
		neighbours.set(l.a, [...(neighbours.get(l.a) ?? []), l.b]);
		neighbours.set(l.b, [...(neighbours.get(l.b) ?? []), l.a]);
	}

	// Starting positions: as given, else next to a placed neighbour, else on a circle.
	const pos = new Map<string, Point>();
	keys.forEach((key, i) => {
		const p = fixed.get(key) ?? start.get(key);
		if (p) pos.set(key, { ...p });
		else {
			const placed = (neighbours.get(key) ?? []).map((n) => fixed.get(n) ?? start.get(n)).find((q) => q);
			const r = seeded(key);
			if (placed) pos.set(key, { x: placed.x + (r() - 0.5) * k, y: placed.y + (r() - 0.5) * k });
			else {
				const angle = (2 * Math.PI * i) / Math.max(1, keys.length);
				const radius = k * Math.max(1, Math.sqrt(keys.length) / 1.5);
				pos.set(key, { x: Math.cos(angle) * radius + (r() - 0.5) * 10, y: Math.sin(angle) * radius + (r() - 0.5) * 10 });
			}
		}
	});

	const moving = keys.filter((key) => !fixed.has(key));
	if (moving.length === 0) return pos;

	// If most dots are already placed, only nudge the new ones a little.
	const settled = keys.length - moving.length;
	let temperature = settled > moving.length ? k * 0.3 : k;
	const cooling = Math.pow(0.5 / temperature, 1 / iterations);

	for (let it = 0; it < iterations; it++) {
		const force = new Map<string, Point>(keys.map((key) => [key, { x: 0, y: 0 }]));

		// Every pair pushes apart.
		for (let i = 0; i < keys.length; i++) {
			const p = pos.get(keys[i])!;
			for (let j = i + 1; j < keys.length; j++) {
				const q = pos.get(keys[j])!;
				let dx = p.x - q.x;
				let dy = p.y - q.y;
				let d2 = dx * dx + dy * dy;
				if (d2 < 0.01) {
					// Exactly on top of each other: separate in a fixed direction.
					dx = 0.1 * (i - j);
					dy = 0.1;
					d2 = dx * dx + dy * dy;
				}
				const d = Math.sqrt(d2);
				const f = (k * k) / d;
				const fi = force.get(keys[i])!;
				const fj = force.get(keys[j])!;
				fi.x += (dx / d) * f;
				fi.y += (dy / d) * f;
				fj.x -= (dx / d) * f;
				fj.y -= (dy / d) * f;
			}
		}

		// Lines pull together.
		for (const l of links) {
			const p = pos.get(l.a);
			const q = pos.get(l.b);
			if (!p || !q) continue;
			const dx = p.x - q.x;
			const dy = p.y - q.y;
			const d = Math.max(0.1, Math.sqrt(dx * dx + dy * dy));
			const f = ((d * d) / k) * l.weight;
			force.get(l.a)!.x -= (dx / d) * f;
			force.get(l.a)!.y -= (dy / d) * f;
			force.get(l.b)!.x += (dx / d) * f;
			force.get(l.b)!.y += (dy / d) * f;
		}

		// Move, limited by the temperature, with a gentle pull to the middle.
		for (const key of moving) {
			const p = pos.get(key)!;
			const f = force.get(key)!;
			f.x -= p.x * 0.05;
			f.y -= p.y * 0.05;
			const len = Math.sqrt(f.x * f.x + f.y * f.y);
			if (len < 1e-9) continue;
			const step = Math.min(len, temperature);
			p.x += (f.x / len) * step;
			p.y += (f.y / len) * step;
		}
		temperature *= cooling;
	}

	for (const p of pos.values()) {
		p.x = Math.round(p.x);
		p.y = Math.round(p.y);
	}
	return pos;
}

/** The links the layout uses: shared scenes (heavier for more) and family ties. */
export function layoutLinks(graph: GraphData): LayoutLink[] {
	return [
		...graph.sceneEdges.map((e) => ({ a: e.a, b: e.b, weight: 0.6 + Math.log2(1 + e.scenes) * 0.4 })),
		...graph.familyEdges.map((e) => ({ a: e.from, b: e.to, weight: 0.8 })),
		...graph.relationshipEdges.map((e) => ({ a: e.from, b: e.to, weight: 0.6 })),
	];
}

/** A small repeatable random number generator, seeded from a string. */
function seeded(text: string): () => number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return () => {
		h = Math.imul(h ^ (h >>> 15), 2246822507);
		h = Math.imul(h ^ (h >>> 13), 3266489909);
		h ^= h >>> 16;
		return (h >>> 0) / 4294967296;
	};
}
