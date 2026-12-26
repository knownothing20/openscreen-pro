import { expect, it } from "vitest";
import { exportTiming, partialExportDocument } from "@/lib/exporter/partialExport";
import { buildNativeClipList, buildSceneDescription } from "@/native/sceneDescription";
import { createEmptyDocument, documentSchema } from "../schema";
import { getEditorSettings, patchEditorSettings } from "../store/editorSettings";
import {
	addKeyHints,
	applyCinema,
	cinema,
	frameAt,
	insertStill,
	motionCues,
	placeSounds,
	recordedHints,
	resizeStill,
} from "./studio";
import { insertAssetClip } from "./timeline";

function fixture() {
	const doc = createEmptyDocument({ title: "Studio", projectId: "studio" });
	doc.assets.push({
		id: "screen",
		kind: "video",
		label: "test",
		originalPath: "screen.mp4",
		durationSec: 8,
		cameraTrack: null,
		video: { width: 640, height: 360, fps: 30, codec: "h264" },
	});
	return insertAssetClip(doc, 0, {
		id: "first",
		assetId: "screen",
		origin: "user",
		reason: "",
		sourceStartSec: 2,
		sourceEndSec: 8,
	});
}
const still = { path: "freeze.mp4", duration: 10 };
it("splits once, retains the source crop, remaps trims and resizes the silent clip", () => {
	const doc = fixture();
	doc.timeline.clips[0].rotation = 180;
	doc.timeline.trimRanges.push({
		id: "cut",
		startSec: 6,
		endSec: 7,
		clipId: "first",
		assetId: "screen",
		origin: "user",
		reason: "",
	});
	const before = JSON.stringify(doc);
	expect(frameAt(doc, 4.5)).toBeNull();
	expect(frameAt(doc, 1.51)?.at).toBe(3.5);
	const next = documentSchema.parse(insertStill(doc, 2, still, 2, "Freeze"));
	expect(next.timeline.clips.map((c) => [c.timelineStartSec, c.timelineEndSec])).toEqual([
		[0, 2],
		[2, 4],
		[4, 8],
	]);
	expect(next.timeline.clips[1].rotation).toBe(180);
	expect(next.timeline.trimRanges[0].clipId).toBe(next.timeline.clips[2].id);
	expect(exportTiming(next).total).toBe(7);
	expect(buildNativeClipList(next).map((c) => [c.sourceStartSec, c.sourceEndSec])).toEqual([
		[2, 4],
		[0, 2],
		[4, 6],
		[7, 8],
	]);
	const resized = resizeStill(next, next.timeline.clips[1].id, 3.5);
	expect(exportTiming(resized).total).toBe(8.5);
	expect(() => resizeStill(next, next.timeline.clips[1].id, 11)).toThrow();
	expect(JSON.stringify(doc)).toBe(before);
});
it("can hold frame zero, never adds empty clips and supports partial export inside a hold", () => {
	const doc = insertStill(fixture(), 0, still, 2, "still");
	expect(doc.timeline.clips.length).toBe(2);
	const cut = partialExportDocument(doc, { start: 0.2, end: 1.2 });
	if (!cut) throw Error("no cut");
	expect(buildNativeClipList(cut)).toMatchObject([
		{ screenPath: still.path, sourceStartSec: 0.2, sourceEndSec: 1.2 },
	]);
});
it("uses recorded chords only, keeps edits across a save, and avoids duplicate cards", () => {
	const base = fixture();
	const doc = patchEditorSettings(base, {
		cursor: {
			shortcutOverlay: { ...getEditorSettings(base).cursor.shortcutOverlay, enabled: true },
		},
	});
	const hints = recordedHints(
		doc,
		new Map([
			[
				"screen.mp4",
				[
					{ timeMs: 500, combo: "F1" },
					{ timeMs: 3000, combo: "Ctrl+C" },
					{ timeMs: 4000, combo: "sensitive" },
				],
			],
		]),
	);
	expect(hints).toEqual([{ timeMs: 1000, combo: "Ctrl+C" }]);
	const next = documentSchema.parse(addKeyHints(doc, hints, 1.5, true));
	expect(next.annotations[0]).toMatchObject({
		keyHint: true,
		clipId: "first",
		startMs: 1000,
		endMs: 2500,
	});
	const card = next.annotations[0];
	expect(card.position.x + card.size.width / 2).toBeCloseTo(50);
	expect(card.position.y + card.size.height).toBeCloseTo(93);
	expect(getEditorSettings(next).cursor.shortcutOverlay.enabled).toBe(false);
	expect(getEditorSettings(doc).cursor.shortcutOverlay.enabled).toBe(true);
	expect(addKeyHints(next, hints, 1.5)).toBe(next);
	expect(buildSceneDescription(next).annotations[0]).toMatchObject({
		startSec: 3,
		endSec: 4.5,
		text: { content: "Ctrl+C" },
	});
	const moved = insertStill(next, 0, still, 1, "hold");
	expect(moved.annotations[0].startMs).toBe(2000);
});
it.each(
	Object.keys(cinema) as (keyof typeof cinema)[],
)("renders %s as editable screen motion with anchored audio", (key) => {
	const doc = documentSchema.parse(applyCinema(fixture(), key, 2, 3));
	const cues = motionCues(doc);
	expect(cues.map((c) => c.sound)).toEqual(["push", "pull"]);
	const files = new Map(cues.map((c) => [c.sound, { path: c.sound + ".wav", duration: 0.48 }]));
	const next = documentSchema.parse(placeSounds(doc, cues, files, -9, (s) => s));
	expect(placeSounds(next, cues, files, -9, (s) => s)).toBe(next);
	expect(next.audioTracks).toHaveLength(2);
	expect(next.audioTracks[0]).toMatchObject({ startMs: 2000, gainDb: -9, loop: false });
	const scene = buildSceneDescription(next);
	expect(scene.audioTracks).toHaveLength(2);
	expect(scene.audioTracks[0].startSec).toBe(2);
	expect(next.screenMotionRegions?.[0].target.scale).toBe(cinema[key].scale);
	expect(JSON.stringify(scene)).toContain("rotationY");
});
