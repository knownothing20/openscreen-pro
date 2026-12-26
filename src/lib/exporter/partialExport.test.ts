import { expect, it } from "vitest";
import { createMarker } from "@/lib/ai-edition/document/markers";
import { defaultOpeningSequence } from "@/lib/ai-edition/opening/opening";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { buildNativeClipList, buildSceneDescription } from "@/native/sceneDescription";
import { splitAtMarkers } from "./batchList";
import {
	clipExportIntervals,
	exportTiming,
	partialExportDocument,
	sliceMix,
} from "./partialExport";

const doc = {
	project: { id: "test", title: "demo" },
	assets: [
		{ id: "a", kind: "video", originalPath: "a.mp4", video: { width: 1280, height: 720, fps: 30 } },
	],
	timeline: {
		clips: [0, 1].map((i) => ({
			id: "c" + i,
			assetId: "a",
			timelineStartSec: i * 6,
			timelineEndSec: i * 6 + 6,
			sourceStartSec: 10,
			sourceEndSec: 16,
			wordRefs: [],
		})),
		trimRanges: [{ clipId: "c0", assetId: "a", startSec: 11, endSec: 13, id: "trim" }],
		muteRanges: [],
		gaps: [],
		speedRanges: [],
		captionRanges: [],
	},
	opening: defaultOpeningSequence(),
	legacyEditor: { speedRegions: [{ id: "fast", startMs: 4000, endMs: 8000, speed: 2 }] },
	annotations: [],
	zoomRanges: [],
	audioTracks: [],
	markers: [],
	cameraMotionRegions: [],
	screenMotionRegions: [],
	transcripts: [],
	transcript: null,
} as unknown as AxcutDocument;
it("cuts on edited time across repeated source clips, a trim and a 2x section", () => {
	const old = JSON.stringify(doc);
	expect(exportTiming(doc, "c1")).toEqual({ total: 8, selected: { start: 3, end: 8 } });
	const selected = partialExportDocument(doc, { start: 2.5, end: 6 });
	if (!selected) throw Error("interval");
	const clips = buildNativeClipList(selected);
	expect(clips.map((c) => [c.sourceStartSec, c.sourceEndSec])).toEqual([
		[15, 16],
		[10, 14],
	]);
	expect(buildSceneDescription(selected).speedRegions.length).toBeGreaterThan(0);
	expect(exportTiming(selected).total).toBe(3.5);
	expect(JSON.stringify(doc)).toBe(old);
});
it("preserves both sides of a removed interval and excludes other clips", () => {
	const selected = partialExportDocument(doc, { start: 0.5, end: 3 });
	if (!selected) throw Error("interval");
	expect(buildNativeClipList(selected).map((c) => [c.sourceStartSec, c.sourceEndSec])).toEqual([
		[10.5, 11],
		[13, 16],
	]);
	for (const [start, end] of [
		[0, 0],
		[-1, 5],
		[3, 2],
		[0, 9],
		[Number.NaN, 1],
	])
		expect(partialExportDocument(doc, { start, end })).toBeNull();
});
it("retains the original loop phase and drops tracks outside the export", () => {
	const track = { startSec: 0, trimStartSec: 1, trimEndSec: 5, fadeInSec: 0.5, fadeOutSec: 0.2 };
	expect(
		sliceMix([track, { ...track, startSec: 4 }, { ...track, startSec: 8 }], { start: 3, end: 6 }),
	).toEqual([
		{ ...track, trimStartSec: 4, fadeInSec: 0 },
		{ ...track, startSec: 1, trimEndSec: 3, fadeOutSec: 0 },
	]);
});
it("splits a batch in playback order with trim gaps and speed changes inside clips", () => {
	const reversed = {
		...doc,
		timeline: { ...doc.timeline, clips: [...doc.timeline.clips].reverse() },
	};
	const ranges = clipExportIntervals(reversed);
	expect(ranges).toEqual([
		{ start: 0, end: 3 },
		{ start: 3, end: 8 },
	]);
	expect(
		ranges.map((range) => {
			const slice = partialExportDocument(doc, range);
			if (!slice) throw Error("interval");
			return buildNativeClipList(slice).map((clip) => [clip.sourceStartSec, clip.sourceEndSec]);
		}),
	).toEqual([
		[
			[10, 11],
			[13, 16],
		],
		[[10, 16]],
	]);
	const hidden = {
		...doc,
		timeline: {
			...doc.timeline,
			trimRanges: [{ ...doc.timeline.trimRanges[0], startSec: 10, endSec: 16 }],
		},
	};
	expect(clipExportIntervals(hidden)).toEqual([{ start: 0, end: 5 }]);
});
it("splits at visible markers only, honors speed and labels, and deduplicates equal times", () => {
	const marked = {
		...doc,
		markers: [10, 12, 15, 15, 16].map((sourceTimeSec) =>
			createMarker({ sourceTimeSec, assetId: "a", label: "M" + sourceTimeSec }),
		),
	};
	const cuts = splitAtMarkers(marked);
	expect(cuts[0]).toEqual({ start: 0, end: 2.5, name: "M10" });
	expect(cuts.at(-1)?.end).toBe(8);
	expect(cuts.every((range) => range.start < range.end && range.name !== "M12")).toBe(true);
	expect(splitAtMarkers({ ...doc, markers: [createMarker({ sourceTimeSec: 12 })] })).toEqual([]);
});
