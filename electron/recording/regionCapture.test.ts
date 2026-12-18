import { describe, expect, it } from "vitest";
import {
	containsRegion,
	cropConfirmed,
	physicalRegionCrop,
	regionDisplayKey,
	resolveRegionDisplay,
} from "./regionCapture";

const display = {
	id: 7,
	scaleFactor: 2,
	rotation: 0,
	bounds: { x: -1440, y: -80, width: 1440, height: 900 },
};
const bounds = { x: -2880, y: -160, width: 2880, height: 1800 };
const area = { x: -1340, y: -30, width: 359, height: 469 };
const id = "region:7:-1340:-30:359:469";
const key = regionDisplayKey(display);

describe("single-display WGC regions", () => {
	it("keeps the origin local on a negative, 200% monitor", () => {
		expect(physicalRegionCrop(display, area, bounds)).toEqual({
			x: 200,
			y: 100,
			width: 718,
			height: 938,
		});
		expect(resolveRegionDisplay(id, "7", key, [display])?.rect).toEqual(area);
	});
	it("never clamps an off-monitor edge into a different picture", () => {
		for (const change of [
			{ x: -1441 },
			{ y: -81 },
			{ x: -100 },
			{ y: 800 },
			{ x: NaN },
			{ width: Infinity },
			{ height: 15 },
			{ width: 45.1 },
		]) {
			expect(physicalRegionCrop(display, { ...area, ...change }, bounds)).toBeNull();
		}
		expect(containsRegion(display.bounds, display.bounds)).toBe(true);
	});
	it("requires the original display layout on cold and live restores", () => {
		expect(resolveRegionDisplay(id, "7", key, [])).toBeNull();
		expect(resolveRegionDisplay(id, "8", key, [display])).toBeNull();
		expect(resolveRegionDisplay(id, "7", undefined, [display])).toBeNull();
		for (const change of [
			{ scaleFactor: 1.5 },
			{ rotation: 90 },
			{ bounds: { ...display.bounds, width: 1200 } },
			{ bounds: { ...display.bounds, x: -1441 } },
		]) {
			expect(resolveRegionDisplay(id, "7", key, [{ ...display, ...change }])).toBeNull();
		}
	});
	it("rounds both fractional edges inward and never enlarges odd dimensions", () => {
		for (const scaleFactor of [1, 1.25, 1.5, 1.75, 2, 2.25]) {
			for (const delta of [0, 1, 2, 3, 17, 111]) {
				const rect = { ...area, x: display.bounds.x + delta, y: display.bounds.y + delta };
				const crop = physicalRegionCrop({ ...display, scaleFactor }, rect, bounds);
				expect(crop).not.toBeNull();
				if (!crop) continue;
				expect(crop.x).toBeGreaterThanOrEqual(delta * scaleFactor);
				expect(crop.y).toBeGreaterThanOrEqual(delta * scaleFactor);
				expect(crop.x + crop.width).toBeLessThanOrEqual((delta + rect.width) * scaleFactor);
				expect(crop.y + crop.height).toBeLessThanOrEqual((delta + rect.height) * scaleFactor);
				expect((crop.width % 2) + (crop.height % 2)).toBe(0);
			}
		}
	});
	it("rejects old helpers, malformed receipts, wrong origins, wrong sizes and impossible frames", () => {
		const crop = { x: 200, y: 100, width: 718, height: 938 };
		const result = {
			event: "capture-crop",
			schemaVersion: 2,
			frameWidth: 2880,
			frameHeight: 1800,
			...crop,
		};
		expect(cropConfirmed("Recording started", crop)).toBe(false);
		expect(cropConfirmed('{"event":"capture-crop"', crop)).toBe(false);
		for (const patch of [
			{ x: 0 },
			{ y: 55 },
			{ width: 720 },
			{ height: 930 },
			{ frameWidth: 900 },
			{ frameHeight: 900 },
			{ schemaVersion: 1 },
		]) {
			expect(cropConfirmed(JSON.stringify({ ...result, ...patch }), crop)).toBe(false);
		}
		expect(
			cropConfirmed("noise\r\n" + JSON.stringify(result) + "\r\nRecording started", crop),
		).toBe(true);
	});
});
