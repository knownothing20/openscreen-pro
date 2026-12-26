import { describe, expect, it } from "vitest";
import { cropFromPreview, layoutChanged, parseWindowRegion, windowRegionId } from "./windowRegion";

const frame = { handle: "400", pid: 88, width: 1001, height: 773 };
describe("window region", () => {
	it("rounds inward from a reversed drag, independently of display scale", () => {
		const crop = cropFromPreview(
			frame,
			{ x: 20, y: 70, width: 500.5, height: 386.5 },
			[900, 800],
			[21.25, 72.25],
		);
		expect(crop).toEqual({ x: 3, y: 5, width: 998, height: 768 });
		expect(parseWindowRegion(windowRegionId(frame, crop, true))).toEqual({
			...frame,
			rect: crop,
			audio: true,
		});
	});
	it.each([
		"window-region:1:1:200:200:0:0:199:180:0",
		"window-region:1:1:200:200:-1:2:20:20:0",
		"window-region:1:0:20:20:0:0:20:20:0",
		"window-region:1:2:200:200:1:0:200:200:0",
		"window-region:1:2:200:200:0:0:200:200:2",
		"window:400:0",
	])("rejects malformed or stale crops %s", (id) => expect(parseWindowRegion(id)).toBeNull());
});

it("compares dividers with native tolerance and supports legacy presets", () => {
	expect(layoutChanged(undefined, "v1,100")).toBe(false);
	expect(layoutChanged("v1,100,800", "v1,106,794")).toBe(false);
	expect(layoutChanged("v1,100", "v1,107")).toBe(true);
	expect(layoutChanged("v1", "v1,100")).toBe(true);
	expect(layoutChanged("v1,100,900", "v1,100")).toBe(true);
});
