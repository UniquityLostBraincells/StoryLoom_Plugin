import { describe, expect, it } from "vitest";
import { assignPlotlineColors, PLOTLINE_PALETTE, unusedPlotlineColor } from "../src/model/colors";

describe("plotline colors", () => {
	it("gives plotlines without a color different palette colors", () => {
		const colors = assignPlotlineColors([{ key: "a", color: null }, { key: "b", color: null }, { key: "c", color: null }]);
		expect(new Set(colors.values()).size).toBe(3);
	});

	it("keeps a plotline's own color and doesn't hand it to another", () => {
		const own = PLOTLINE_PALETTE[0].toUpperCase();
		const colors = assignPlotlineColors([{ key: "a", color: null }, { key: "b", color: own }]);
		expect(colors.get("b")).toBe(own);
		expect(colors.get("a")!.toLowerCase()).not.toBe(own.toLowerCase());
	});

	it("repeats the palette when there are more plotlines than colors", () => {
		const many = Array.from({ length: PLOTLINE_PALETTE.length + 3 }, (_, i) => ({ key: `p${i}`, color: null }));
		const colors = assignPlotlineColors(many);
		expect(colors.size).toBe(many.length);
		expect([...colors.values()].every((c) => PLOTLINE_PALETTE.includes(c))).toBe(true);
	});

	it("picks an unused color for a new plotline", () => {
		expect(unusedPlotlineColor([PLOTLINE_PALETTE[0], null, PLOTLINE_PALETTE[1]])).toBe(PLOTLINE_PALETTE[2]);
	});
});
