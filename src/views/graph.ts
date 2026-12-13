/**
 * The relationship graph view: characters as dots, shared scenes as lines,
 * family as labelled lines, factions as coloured rings.
 *
 * A Suggestions panel beside it offers to name relationships for characters
 * who are often together. Naming one writes `relationships:` in one character's
 * note; nothing else here changes notes.
 *
 * Drag a dot to move it (its place is remembered for this vault), drag the
 * background to pan, scroll to zoom, click a dot to open the character's note.
 */

import { ItemView, Keymap, Notice, TFile, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import { NameRelationshipModal } from "../modals/nameRelationship";
import type StoryLoomPlugin from "../main";
import {
	type FamilyEdge,
	type GraphData,
	type GraphNode,
	type Point,
	buildGraph,
	edgeWidth,
	layoutGraph,
	layoutLinks,
	nodeRadius,
} from "../model/graph";
import { type Suggestion, findSuggestions } from "../model/suggestions";

export const GRAPH_VIEW_TYPE = "story-loom-graph";

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
/** How far a press can move and still count as a click. */
const CLICK_SLOP = 4;
/** Gap between a dot and its first faction ring, and between rings. */
const RING_GAP = 4;

interface Drawn {
	node: GraphNode;
	g: SVGGElement;
}

export class GraphView extends ItemView {
	private data: GraphData | null = null;
	private pos = new Map<string, Point>();
	private drawn = new Map<string, Drawn>();
	private svg: SVGSVGElement | null = null;
	private viewport: SVGGElement | null = null;
	private edgeLayer: SVGGElement | null = null;
	private view = { x: 0, y: 0, k: 1 };
	private hasFitted = false;
	private showSuggestions = true;

	private readonly savePositions = debounce(() => void this.plugin.saveData(this.plugin.settings), 500, true);

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: StoryLoomPlugin
	) {
		super(leaf);
	}

	getViewType(): string {
		return GRAPH_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Relationship graph";
	}

	getIcon(): string {
		return "users";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("story-loom-graph-view");
		this.registerEvent(this.plugin.index.on("changed", () => this.render()));
		this.render();
	}

	async onClose(): Promise<void> {
		this.savePositions.run();
		this.contentEl.empty();
	}

	onResize(): void {
		if (!this.hasFitted) this.fit();
	}

	// -----------------------------------------------------------------------
	// Drawing
	// -----------------------------------------------------------------------

	private render(): void {
		const el = this.contentEl;
		el.empty();
		this.drawn.clear();
		const data = buildGraph(this.plugin.index.snapshot);
		this.data = data;

		// --- Top bar ---
		const bar = el.createDiv({ cls: "story-loom-board-bar" });
		bar.createDiv({ cls: "story-loom-board-heading", text: "Relationship graph" });
		const count = bar.createDiv({ cls: "story-loom-board-count" });
		const n = data.nodes.length;
		if (n) count.setText(`${n} ${n === 1 ? "character" : "characters"}`);
		this.toolbarButton(bar, "maximize", "Fit", "Fit the whole graph in view", () => this.fit());
		const suggestions = this.suggestions();
		if (suggestions.length) {
			this.toolbarButton(
				bar,
				"lightbulb",
				`Suggestions (${suggestions.length})`,
				"Show or hide relationship suggestions",
				() => {
					this.showSuggestions = !this.showSuggestions;
					this.render();
				}
			);
		}
		this.toolbarButton(bar, "shuffle", "Re-arrange", "Forget where dots were dragged and lay the graph out again", () =>
			this.rearrange()
		);

		if (n === 0) {
			this.svg = null;
			const empty = el.createDiv({ cls: "story-loom-board-empty" });
			setIcon(empty.createDiv({ cls: "story-loom-board-empty-icon" }), "users");
			empty.createEl("h3", { text: "No characters yet" });
			empty.createEl("p", {
				text: "Characters appear here once you have character notes, or POV and cast in your chapters. Lines show who shares scenes and who is family.",
			});
			return;
		}

		this.renderLegend(el, data);

		// --- Positions: hand-placed dots stay put, the rest keep where they were ---
		const saved = this.plugin.settings.graphPositions;
		const fixed = new Map<string, Point>();
		for (const node of data.nodes) if (saved[node.key]) fixed.set(node.key, saved[node.key]);
		this.pos = layoutGraph(
			data.nodes.map((x) => x.key),
			layoutLinks(data),
			{ fixed, start: this.pos }
		);

		// --- Canvas ---
		const row = el.createDiv({ cls: "story-loom-graph-row" });
		const wrap = row.createDiv({ cls: "story-loom-graph-canvas" });
		if (this.showSuggestions && suggestions.length) this.renderSuggestions(row, suggestions);
		const svg = document.createElementNS(SVG_NS, "svg");
		svg.setAttribute("class", "story-loom-graph-svg");
		wrap.appendChild(svg);
		this.svg = svg;

		const viewport = this.svgEl(svg, "g", { class: "story-loom-graph-viewport" });
		this.viewport = viewport;
		this.edgeLayer = this.svgEl(viewport, "g", { class: "story-loom-graph-edges" });
		const nodeLayer = this.svgEl(viewport, "g", { class: "story-loom-graph-nodes" });

		for (const node of data.nodes) this.renderNode(nodeLayer, node);
		this.drawEdges();
		this.enablePanZoom(svg);

		if (this.hasFitted) this.applyView();
		else window.requestAnimationFrame(() => this.fit());
	}

	private renderLegend(el: HTMLElement, data: GraphData): void {
		const legend = el.createDiv({ cls: "story-loom-graph-legend" });
		const key = (cls: string, text: string, tip: string) => {
			const item = legend.createSpan({ cls: "story-loom-graph-legend-item", attr: { "aria-label": tip } });
			item.createSpan({ cls: `story-loom-graph-legend-line ${cls}` });
			item.createSpan({ text });
		};
		key("is-present", "Share scenes", "Both are there (POV or cast). Thicker = more scenes together.");
		key("is-named", "Only named together", "They share scenes, but one is only named or linked, never both there.");
		key("is-family", "Family", "From family: in character notes.");
		if (data.relationshipEdges.length) key("is-relationship", "Relationship", "From relationships: in character notes (friend, rival…).");
		for (const f of data.factions) {
			const item = legend.createSpan({ cls: "story-loom-graph-legend-item", attr: { "aria-label": `Ring = member of ${f.name}` } });
			const ring = item.createSpan({ cls: "story-loom-graph-legend-ring" });
			ring.style.borderColor = f.color;
			item.createSpan({ text: f.name });
			if (f.path) this.makeOpenable(item, f.path);
		}
	}

	private renderNode(layer: SVGGElement, node: GraphNode): void {
		const data = this.data!;
		const r = nodeRadius(node.scenes);
		const g = this.svgEl(layer, "g", { class: "story-loom-graph-node", tabindex: "0" });
		if (node.path === null) g.addClass("is-unwritten");

		// Faction rings, outermost first so inner ones sit on top.
		const rings = data.factions.filter((f) => node.factions.includes(f.key));
		rings.forEach((f, i) => {
			const ring = this.svgEl(g, "circle", { class: "story-loom-graph-ring", r: String(r + RING_GAP * (i + 1)) });
			ring.style.stroke = f.color;
			if (node.leads.includes(f.key)) ring.addClass("is-leader");
		});
		this.svgEl(g, "circle", { class: "story-loom-graph-dot", r: String(r) });
		const label = this.svgEl(g, "text", {
			class: "story-loom-graph-name",
			y: String(r + RING_GAP * rings.length + 14),
		});
		label.textContent = node.name;

		const lines = [`${node.name}: in ${node.scenes} ${node.scenes === 1 ? "scene" : "scenes"}`];
		for (const f of rings) lines.push(`${node.leads.includes(f.key) ? "Leads" : "In"} ${f.name}`);
		if (node.path === null) lines.push("No note yet");
		this.svgEl(g, "title").textContent = lines.join("\n");

		this.drawn.set(node.key, { node, g });
		this.placeNode(node.key);
		this.enableNodeDrag(g, node);
		g.addEventListener("pointerenter", () => this.highlight(node.key));
		g.addEventListener("pointerleave", () => this.highlight(null));
		g.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" || evt.key === " ") {
				evt.preventDefault();
				this.openNode(node, evt);
			}
		});
	}

	private placeNode(key: string): void {
		const p = this.pos.get(key);
		const d = this.drawn.get(key);
		if (p && d) d.g.setAttribute("transform", `translate(${p.x} ${p.y})`);
	}

	/** Draw (or redraw) every line from the current positions. */
	private drawEdges(): void {
		const layer = this.edgeLayer;
		const data = this.data;
		if (!layer || !data) return;
		while (layer.firstChild) layer.removeChild(layer.firstChild);
		const names = new Map(data.nodes.map((x) => [x.key, x.name]));

		for (const e of data.sceneEdges) {
			const p = this.pos.get(e.a);
			const q = this.pos.get(e.b);
			if (!p || !q) continue;
			const line = this.svgEl(layer, "line", {
				class: `story-loom-graph-edge ${e.present > 0 ? "is-present" : "is-named"}`,
				x1: String(p.x),
				y1: String(p.y),
				x2: String(q.x),
				y2: String(q.y),
				"data-a": e.a,
				"data-b": e.b,
			});
			line.style.strokeWidth = String(edgeWidth(e.scenes));
			const s = e.scenes === 1 ? "scene" : "scenes";
			this.svgEl(line, "title").textContent =
				`${names.get(e.a)} & ${names.get(e.b)}: ${e.scenes} shared ${s}` +
				(e.present > 0 ? `, both there in ${e.present}` : ", only named together");
		}

		for (const e of data.familyEdges) this.drawTie(layer, e, names, "story-loom-graph-family", 1);
		// Named relationships curve the other way, so they don't sit on top of family.
		for (const e of data.relationshipEdges) this.drawTie(layer, e, names, "story-loom-graph-family is-relationship", -1);
	}

	/** A labelled, gently curved line for a family tie or named relationship. */
	private drawTie(layer: SVGGElement, e: FamilyEdge, names: Map<string, string>, cls: string, side: 1 | -1): void {
		const p = this.pos.get(e.from);
		const q = this.pos.get(e.to);
		if (!p || !q) return;
		// A gentle curve, so it doesn't hide a shared-scenes line between the same two.
		const mx = (p.x + q.x) / 2;
		const my = (p.y + q.y) / 2;
		const dx = q.x - p.x;
		const dy = q.y - p.y;
		const len = Math.max(1, Math.sqrt(dx * dx + dy * dy));
		const bend = Math.min(30, len * 0.15) * side;
		const cx = mx - (dy / len) * bend;
		const cy = my + (dx / len) * bend;
		const g = this.svgEl(layer, "g", { class: cls, "data-a": e.from, "data-b": e.to });
		this.svgEl(g, "path", { d: `M ${p.x} ${p.y} Q ${cx} ${cy} ${q.x} ${q.y}` });
		// The label sits towards the person it names: "sister" near Mira.
		const t = 0.68;
		const lx = (1 - t) * (1 - t) * p.x + 2 * (1 - t) * t * cx + t * t * q.x;
		const ly = (1 - t) * (1 - t) * p.y + 2 * (1 - t) * t * cy + t * t * q.y;
		const label = this.svgEl(g, "text", { x: String(lx), y: String(ly) });
		label.textContent = e.label;
		const from = names.get(e.from);
		const to = names.get(e.to);
		this.svgEl(g, "title").textContent =
			`${to} is ${from}'s ${e.label}` + (e.opposite ? ` (so ${from} is ${to}'s ${e.opposite})` : "");
	}

	// -----------------------------------------------------------------------
	// Suggestions
	// -----------------------------------------------------------------------

	private suggestions(): Suggestion[] {
		const snap = this.plugin.index.snapshot;
		const s = this.plugin.settings;
		return findSuggestions(snap.pairs, [...snap.family, ...snap.relationships], s.suggestAfterScenes, s.dismissedSuggestions);
	}

	private renderSuggestions(row: HTMLElement, list: Suggestion[]): void {
		const panel = row.createDiv({ cls: "story-loom-graph-panel" });
		const head = panel.createDiv({ cls: "story-loom-graph-panel-head" });
		head.createSpan({ text: "Suggestions" });
		const close = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Hide suggestions" } });
		setIcon(close, "x");
		close.addEventListener("click", () => {
			this.showSuggestions = false;
			this.render();
		});
		panel.createDiv({
			cls: "story-loom-graph-panel-intro",
			text: "These characters are often in scenes together. Want to say how they're connected? It's optional.",
		});

		for (const s of list) {
			const item = panel.createDiv({ cls: "story-loom-graph-suggestion" });
			item.createDiv({ cls: "story-loom-graph-suggestion-names", text: `${s.a.name} & ${s.b.name}` });
			item.createDiv({
				cls: "story-loom-graph-suggestion-count",
				text: `Together in ${s.present} ${s.present === 1 ? "scene" : "scenes"}`,
			});
			item.addEventListener("pointerenter", () => {
				this.highlight(s.a.key);
				this.drawn.get(s.b.key)?.g.addClass("is-near");
			});
			item.addEventListener("pointerleave", () => this.highlight(null));

			const buttons = item.createDiv({ cls: "story-loom-graph-suggestion-buttons" });
			const name = buttons.createEl("button", { text: "Name it", cls: "mod-cta" });
			name.addEventListener("click", () => new NameRelationshipModal(this.app, s, () => undefined).open());
			const later = buttons.createEl("button", { text: "Don't ask", attr: { "aria-label": "Don't suggest this pair again (you can bring it back in settings)" } });
			later.addEventListener("click", () => {
				this.plugin.settings.dismissedSuggestions.push(s.id);
				void this.plugin.saveData(this.plugin.settings);
				this.render();
			});
		}
	}

	/** Hovering a dot fades everything not connected to it. */
	private highlight(key: string | null): void {
		const svg = this.svg;
		if (!svg) return;
		svg.toggleClass("is-focused", key !== null);
		const near = new Set<string>(key ? [key] : []);
		svg.querySelectorAll<SVGElement>("[data-a]").forEach((el) => {
			const on = key !== null && (el.dataset.a === key || el.dataset.b === key);
			el.toggleClass("is-near", on);
			if (on) {
				near.add(el.dataset.a!);
				near.add(el.dataset.b!);
			}
		});
		for (const [k, d] of this.drawn) d.g.toggleClass("is-near", near.has(k));
	}

	// -----------------------------------------------------------------------
	// Moving dots, panning and zooming
	// -----------------------------------------------------------------------

	private enableNodeDrag(g: SVGGElement, node: GraphNode): void {
		let start: { x: number; y: number; px: number; py: number } | null = null;
		let moved = false;

		g.addEventListener("pointerdown", (evt) => {
			if (evt.button !== 0) return;
			evt.stopPropagation(); // not a pan
			const p = this.pos.get(node.key)!;
			start = { x: evt.clientX, y: evt.clientY, px: p.x, py: p.y };
			moved = false;
			g.setPointerCapture(evt.pointerId);
		});
		g.addEventListener("pointermove", (evt) => {
			if (!start) return;
			const dx = evt.clientX - start.x;
			const dy = evt.clientY - start.y;
			if (!moved && Math.hypot(dx, dy) < CLICK_SLOP) return;
			if (!moved) {
				moved = true;
				g.addClass("is-dragging");
			}
			this.pos.set(node.key, { x: start.px + dx / this.view.k, y: start.py + dy / this.view.k });
			this.placeNode(node.key);
			this.drawEdges();
			this.highlight(node.key);
		});
		const end = (evt: PointerEvent, cancelled: boolean) => {
			if (!start) return;
			start = null;
			if (g.hasPointerCapture(evt.pointerId)) g.releasePointerCapture(evt.pointerId);
			g.removeClass("is-dragging");
			if (moved) {
				const p = this.pos.get(node.key)!;
				this.plugin.settings.graphPositions[node.key] = { x: Math.round(p.x), y: Math.round(p.y) };
				this.savePositions();
			} else if (!cancelled) {
				this.openNode(node, evt);
			}
		};
		g.addEventListener("pointerup", (evt) => end(evt, false));
		g.addEventListener("pointercancel", (evt) => end(evt, true));
	}

	private enablePanZoom(svg: SVGSVGElement): void {
		let pan: { x: number; y: number; vx: number; vy: number } | null = null;
		svg.addEventListener("pointerdown", (evt) => {
			if (evt.button !== 0) return;
			pan = { x: evt.clientX, y: evt.clientY, vx: this.view.x, vy: this.view.y };
			svg.setPointerCapture(evt.pointerId);
			svg.addClass("is-panning");
		});
		svg.addEventListener("pointermove", (evt) => {
			if (!pan) return;
			this.view.x = pan.vx + evt.clientX - pan.x;
			this.view.y = pan.vy + evt.clientY - pan.y;
			this.hasFitted = true;
			this.applyView();
		});
		const stop = (evt: PointerEvent) => {
			if (!pan) return;
			pan = null;
			if (svg.hasPointerCapture(evt.pointerId)) svg.releasePointerCapture(evt.pointerId);
			svg.removeClass("is-panning");
		};
		svg.addEventListener("pointerup", stop);
		svg.addEventListener("pointercancel", stop);

		svg.addEventListener(
			"wheel",
			(evt) => {
				evt.preventDefault();
				const rect = svg.getBoundingClientRect();
				const mx = evt.clientX - rect.left;
				const my = evt.clientY - rect.top;
				const k = clamp(this.view.k * Math.exp(-evt.deltaY * 0.0015), MIN_ZOOM, MAX_ZOOM);
				// Keep the point under the mouse where it is.
				this.view.x = mx - ((mx - this.view.x) * k) / this.view.k;
				this.view.y = my - ((my - this.view.y) * k) / this.view.k;
				this.view.k = k;
				this.hasFitted = true;
				this.applyView();
			},
			{ passive: false }
		);
	}

	private applyView(): void {
		this.viewport?.setAttribute("transform", `translate(${this.view.x} ${this.view.y}) scale(${this.view.k})`);
	}

	/** Zoom and pan so every dot is in view. */
	private fit(): void {
		const svg = this.svg;
		if (!svg || this.pos.size === 0) return;
		const rect = svg.getBoundingClientRect();
		if (rect.width < 10 || rect.height < 10) return;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const p of this.pos.values()) {
			minX = Math.min(minX, p.x);
			minY = Math.min(minY, p.y);
			maxX = Math.max(maxX, p.x);
			maxY = Math.max(maxY, p.y);
		}
		const margin = 70;
		const w = maxX - minX + margin * 2;
		const h = maxY - minY + margin * 2;
		const k = clamp(Math.min(rect.width / w, rect.height / h), MIN_ZOOM, 1.4);
		this.view.k = k;
		this.view.x = rect.width / 2 - ((minX + maxX) / 2) * k;
		this.view.y = rect.height / 2 - ((minY + maxY) / 2) * k;
		this.hasFitted = true;
		this.applyView();
	}

	/** Forget hand-placed dots and lay everything out afresh. */
	private rearrange(): void {
		this.plugin.settings.graphPositions = {};
		this.savePositions();
		this.pos = new Map();
		this.hasFitted = false;
		this.render();
	}

	// -----------------------------------------------------------------------
	// Helpers
	// -----------------------------------------------------------------------

	private openNode(node: GraphNode, evt: MouseEvent | KeyboardEvent): void {
		if (node.path === null) {
			new Notice(`"${node.name}" has no character note yet.`);
			return;
		}
		this.openPath(node.path, evt);
	}

	private makeOpenable(el: HTMLElement, path: string): void {
		el.addClass("is-clickable");
		el.addEventListener("click", (evt) => this.openPath(path, evt));
	}

	private openPath(path: string, evt: MouseEvent | KeyboardEvent): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		const mod = Keymap.isModEvent(evt);
		const leaf = mod
			? this.app.workspace.getLeaf(mod)
			: this.app.workspace.getLeavesOfType("markdown")[0] ?? this.app.workspace.getLeaf("tab");
		void leaf.openFile(file);
	}

	private toolbarButton(bar: HTMLElement, icon: string, text: string, tip: string, onClick: () => void): void {
		const b = bar.createEl("button", { cls: "story-loom-board-tool", attr: { "aria-label": tip } });
		setIcon(b.createSpan(), icon);
		b.createSpan({ text });
		b.addEventListener("click", onClick);
	}

	private svgEl<K extends keyof SVGElementTagNameMap>(
		parent: Element,
		tag: K,
		attrs: Record<string, string> = {}
	): SVGElementTagNameMap[K] {
		const el = document.createElementNS(SVG_NS, tag);
		for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
		parent.appendChild(el);
		return el;
	}
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}
