import { expect, it } from "vitest";
import { partialExportDocument } from "@/lib/exporter/partialExport";
import { buildSceneDescription } from "@/native/sceneDescription";
import { createEmptyDocument, documentSchema } from "../schema";
import { insertAssetClip } from "./timeline";
import { makeTitle, type TitleTemplate, templates } from "./titleTemplates";

it.each(
	Object.keys(templates) as TitleTemplate[],
)("saves %s as editable animated text in full and partial scenes", (key) => {
	const source = createEmptyDocument({ projectId: "demo", title: "test" });
	source.assets.push({
		kind: "video",
		label: "test",
		originalPath: "screen.mp4",
		id: "a",
		durationSec: 5,
		cameraTrack: null,
		video: { codec: "h264", width: 640, height: 360, fps: 30 },
	});
	const doc = insertAssetClip(source, 0, {
		id: "c",
		assetId: "a",
		sourceStartSec: 1,
		sourceEndSec: 5,
		origin: "user",
		reason: "",
	});
	expect(makeTitle(doc, key, " ", "", 0, 2)).toBe(doc);
	const result = documentSchema.parse(makeTitle(doc, key, "新标题", "副标题", 1, 4));
	expect(result.annotations).toHaveLength(2);
	expect(result.annotations[0]).toMatchObject({
		clipId: "c",
		startMs: 1000,
		endMs: 4000,
		style: { textAnimation: templates[key].animation },
	});
	expect(doc.annotations).toEqual([]);
	const sub = partialExportDocument(result, { start: 0.5, end: 3 });
	if (!sub) throw Error("slice");
	for (const current of [sub, result])
		expect(buildSceneDescription(current).annotations.map((a) => a.text?.animation)).toEqual([
			templates[key].animation,
			"fade",
		]);
});
