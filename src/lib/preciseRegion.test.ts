import { expect, it } from "vitest";
import { dragRegion, editRect, fitSize, grips } from "./preciseRegion";

const frame = { width: 801, height: 601 };
const r = { x: 120, y: 100, width: 320, height: 180 };
it("draws inward from either corner, down to the encoder step", () => {
	for (const reverse of [true, false]) {
		const a = { x: 5.4, y: 7.1 },
			b = { x: 109.4, y: 91.6 };
		expect(
			dragRegion(
				{ initial: null, grip: "draw", anchor: reverse ? b : a },
				reverse ? a : b,
				frame,
				"",
				2,
			),
		).toEqual({ x: reverse ? 7 : 6, y: reverse ? 9 : 8, width: 102, height: 82 });
	}
	expect(fitSize(801, 601, frame, "", 1)).toEqual(frame);
	expect(fitSize(801, 601, frame, "", 2)).toEqual({ width: 800, height: 600 });
});
it.each(grips)("resizes %s with fixed ratio and a stationary opposite edge", (grip) => {
	const moved = dragRegion(
		{ initial: r, anchor: { x: 200, y: 200 }, grip },
		{ x: grip.includes("w") ? 120 : 280, y: grip.includes("n") ? 120 : 280 },
		frame,
		"16:9",
		2,
	);
	expect(moved?.width).toBeGreaterThan(r.width);
	if (!moved) throw Error("resize");
	expect(moved.width * 9).toBe(moved.height * 16);
	expect(moved.height % 2).toBe(0);
	expect(grip.includes("w") ? moved.x + moved.width : moved.x).toBe(grip.includes("w") ? 440 : r.x);
	expect(grip.includes("n") ? moved.y + moved.height : moved.y).toBe(
		grip.includes("n") ? 280 : r.y,
	);
});
it("keeps coordinates in frame and locks the edited axis", () => {
	expect(
		dragRegion(
			{ initial: r, anchor: { x: 0, y: 0 }, grip: "move" },
			{ x: 999, y: -3 },
			frame,
			"",
			2,
		),
	).toEqual({ ...r, x: 481, y: 97 });
	expect(editRect(r, "height", 320, frame, "9:16", 2)).toEqual({ ...r, width: 180, height: 320 });
	expect(editRect(r, "width", 999, frame, "", 2)).toEqual({ ...r, x: 1, width: 800 });
	expect(editRect(r, "x", 999, frame, "", 2).x).toBe(481);
});
