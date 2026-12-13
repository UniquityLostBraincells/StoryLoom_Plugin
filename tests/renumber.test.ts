import { describe, expect, it } from "vitest";
import { folderOf, moveItem, numbersForReorder, planReorder, tempPathFor } from "../src/ops/renumberPlan";

const ch = (path: string, number: number | null, title: string) => ({ path, number, title });

describe("numbersForReorder", () => {
	it("keeps the story's own numbers, gaps included", () => {
		expect(numbersForReorder([5, 2, 3])).toEqual([2, 3, 5]);
	});
	it("fixes duplicate numbers", () => {
		expect(numbersForReorder([2, 2, 3])).toEqual([2, 3, 4]);
	});
	it("gives unnumbered chapters the next numbers", () => {
		expect(numbersForReorder([1, null, 2, null])).toEqual([1, 2, 3, 4]);
		expect(numbersForReorder([null, null])).toEqual([1, 2]);
	});
});

describe("moveItem", () => {
	it("moves forward and back", () => {
		expect(moveItem(["a", "b", "c", "d"], 0, 3)).toEqual(["b", "c", "a", "d"]);
		expect(moveItem(["a", "b", "c", "d"], 0, 4)).toEqual(["b", "c", "d", "a"]);
		expect(moveItem(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
		expect(moveItem(["a", "b", "c", "d"], 2, 0)).toEqual(["c", "a", "b", "d"]);
	});
});

describe("planReorder", () => {
	it("swaps two chapters' numbers and names", () => {
		const order = [ch("Chapters/02 North.md", 2, "North"), ch("Chapters/01 Start.md", 1, "Start")];
		expect(planReorder(order, "auto")).toEqual([
			{ path: "Chapters/02 North.md", number: 1, numberChanged: true, newPath: "Chapters/01 North.md" },
			{ path: "Chapters/01 Start.md", number: 2, numberChanged: true, newPath: "Chapters/02 Start.md" },
		]);
	});

	it("leaves chapters that are already right alone", () => {
		const order = [
			ch("Chapters/01 A.md", 1, "A"),
			ch("Chapters/03 C.md", 3, "C"),
			ch("Chapters/02 B.md", 2, "B"),
			ch("Chapters/04 D.md", 4, "D"),
		];
		expect(planReorder(order, "auto").map((c) => c.path)).toEqual(["Chapters/03 C.md", "Chapters/02 B.md"]);
	});

	it("keeps each file in its own folder", () => {
		const order = [ch("Chapters/Part 2/05 Late.md", 5, "Late"), ch("Chapters/03 Early.md", 3, "Early")];
		expect(planReorder(order, "auto").map((c) => c.newPath)).toEqual([
			"Chapters/Part 2/03 Late.md",
			"Chapters/05 Early.md",
		]);
	});

	it("fixes a file name that was out of step, even if the number stays", () => {
		const order = [ch("Chapters/1 the market.md", 1, "The Market")];
		expect(planReorder(order, "auto")).toEqual([
			{ path: "Chapters/1 the market.md", number: 1, numberChanged: false, newPath: "Chapters/01 The Market.md" },
		]);
	});

	it("uses the padding setting", () => {
		const order = [ch("Chapters/02 B.md", 2, "B"), ch("Chapters/01 A.md", 1, "A")];
		expect(planReorder(order, 3).map((c) => c.newPath)).toEqual(["Chapters/001 B.md", "Chapters/002 A.md"]);
	});
});

describe("paths", () => {
	it("folderOf and tempPathFor", () => {
		expect(folderOf("Chapters/07 X.md")).toBe("Chapters");
		expect(folderOf("07 X.md")).toBe("");
		expect(tempPathFor("Chapters/07 X.md", 2)).toBe("Chapters/story-loom-moving-2.md");
	});
});
