import { expect, it } from "vitest";
import { createEmptyDocument, parseDocumentFile } from "./index";

it("round-trips local v8 edits alongside v9 layout, rotation and shader fields", () => {
	const original = {
		...createEmptyDocument({ title: "compatibility", projectId: "compat" }),
		schemaVersion: 8,
		assets: [
			{
				id: "asset1",
				kind: "video",
				label: "sample",
				originalPath: "synthetic.mp4",
				durationSec: 10,
				cameraTrack: null,
			},
		],
		timeline: {
			clips: [
				{
					id: "clip0",
					assetId: "asset1",
					sourceStartSec: 0,
					sourceEndSec: 5,
					timelineStartSec: 0,
					timelineEndSec: 5,
					wordRefs: [],
					origin: "user",
					reason: "",
					cropRegion: { x: 0.2, y: 0.2, width: 0.4, height: 0.5 },
					hardCutAfter: true,
				},
				{
					id: "clip1",
					assetId: "asset1",
					sourceStartSec: 5,
					sourceEndSec: 10,
					timelineStartSec: 5,
					timelineEndSec: 10,
					wordRefs: [],
					origin: "user",
					reason: "",
				},
			],
			gaps: [],
			trimRanges: [],
			muteRanges: [],
			speedRanges: [],
			captionRanges: [],
		},
		markers: [
			{
				id: "marker1",
				assetId: "asset1",
				sourceTimeSec: 1,
				label: "bookmark",
				createdAt: "2026-12-18T08:00:00.000Z",
			},
		],
		cameraMotionRegions: [
			{
				id: "motion1",
				startMs: 800,
				endMs: 1600,
				timing: { leadInSec: 0.6, returnSec: 0.9, easing: "cubic" },
				target: {
					layout: "shape",
					shape: "square",
					position: { x: 0.78, y: 0.78 },
					size: 0.32,
					roundness: 0.22,
					opacity: 1,
				},
			},
		],
		screenMotionRegions: [
			{
				id: "pan1",
				startMs: 1700,
				endMs: 2500,
				timing: { leadInSec: 0.6, returnSec: 0.9, easing: "cubic" },
				target: {
					position: { x: 0.5, y: 0.5 },
					scale: 1.1,
					rotationX: 0,
					rotationY: 0,
					rotationZ: 0,
					perspective: 0.65,
				},
			},
		],
		opening: {
			enabled: true,
			preset: "sideSlide",
			durationSec: 2.2,
			staggerSec: 0.16,
			curve: "swift",
			elementOrder: ["screen", "camera", "stickers"],
			includedElements: [],
		},
		zoomRanges: [
			{
				id: "zoom",
				startMs: 0,
				endMs: 500,
				depth: 2,
				focus: { cx: 0.5, cy: 0.5 },
				focusEffect: { shape: "radial", size: 0.45 },
			},
		],
		annotations: [
			{
				id: "image",
				type: "image",
				startMs: 0,
				endMs: 500,
				position: { x: 10, y: 10 },
				size: { width: 30, height: 30 },
				style: {},
				zIndex: 1,
				openingSticker: true,
			},
		],
	};
	const upgraded = parseDocumentFile(original);
	expect(upgraded.schemaVersion).toBe(9);
	const mixed = {
		...upgraded,
		layoutRegions: [
			{
				id: "layout1",
				startMs: 0,
				endMs: 5000,
				preset: "no-webcam",
				clipId: "clip0",
				sourceStartSec: 0,
				sourceEndSec: 5,
			},
		],
		shaderEffects: [{ id: "effect", contract: 1, name: "example", code: "// fixture" }],
	};
	mixed.timeline.clips[0].rotation = 180;
	const saved = parseDocumentFile(JSON.parse(JSON.stringify(mixed)));
	expect(saved).toMatchObject({
		markers: original.markers,
		cameraMotionRegions: original.cameraMotionRegions,
		screenMotionRegions: original.screenMotionRegions,
		opening: original.opening,
		layoutRegions: mixed.layoutRegions,
		shaderEffects: mixed.shaderEffects,
		annotations: [{ openingSticker: true }],
		zoomRanges: [{ focusEffect: original.zoomRanges[0].focusEffect }],
	});
	expect(saved.timeline.clips[0]).toMatchObject({
		hardCutAfter: true,
		rotation: 180,
		cropRegion: original.timeline.clips[0].cropRegion,
	});
});
