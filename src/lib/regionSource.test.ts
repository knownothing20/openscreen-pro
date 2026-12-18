import { describe, expect, it } from "vitest";
import { buildRegionSourceId, isRegionSourceId, parseRegionSourceId } from "./regionSource";

describe("region sources", () => {
	it("round-trips a rectangle through the source id", () => {
		const id = buildRegionSourceId("1506917068", {
			x: 100.4,
			y: 50.6,
			width: 640.2,
			height: 360.9,
		});
		expect(id).toBe("region:1506917068:100:51:640:361");
		expect(isRegionSourceId(id)).toBe(true);
		expect(parseRegionSourceId(id)).toEqual({
			displayId: "1506917068",
			rect: { x: 100, y: 51, width: 640, height: 361 },
		});
	});

	it("rejects ids that are not regions or are malformed", () => {
		expect(parseRegionSourceId("screen:0:0")).toBeNull();
		expect(parseRegionSourceId("region:1:2:3")).toBeNull();
		expect(parseRegionSourceId("region::1:2:3:4")).toBeNull();
		expect(parseRegionSourceId("region:1:0:0:0:10")).toBeNull();
		expect(parseRegionSourceId("region:1:a:0:10:10")).toBeNull();
		expect(parseRegionSourceId(null)).toBeNull();
	});
});
