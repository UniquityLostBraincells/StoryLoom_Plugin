import { describe, expect, it } from "vitest";
import { planSetup } from "../src/ops/setupPlan";

const FOLDERS = { chapters: "Chapters", characters: "Characters", places: "Places", factions: "Factions", lore: "Lore", plotlines: "Plotlines", manuscript: "Manuscript" };

function exists(paths: string[]) {
	const set = new Set(paths.map((p) => p.toLowerCase()));
	return (p: string) => set.has(p.toLowerCase());
}

describe("planSetup", () => {
	it("in an empty vault creates every folder and no notes", () => {
		expect(planSetup({ folders: FOLDERS, exists: exists([]) })).toEqual([
			"Chapters", "Plotlines", "Characters", "Places", "Factions", "Lore", "Manuscript",
		]);
	});

	it("only creates missing folders, ignoring letter case", () => {
		const plan = planSetup({ folders: FOLDERS, exists: exists(["chapters", "Lore"]) });
		expect(plan).not.toContain("Chapters");
		expect(plan).not.toContain("Lore");
		expect(plan).toContain("Places");
	});

	it("doesn't list a folder twice if two note types share it", () => {
		expect(planSetup({ folders: { ...FOLDERS, places: "World", lore: "World" }, exists: exists([]) }).filter((f) => f === "World")).toHaveLength(1);
	});
});
