import { visibleMarkers } from "@/lib/ai-edition/document/markers";
import {
	projectRawTimelineSecToPlayback,
	readSpeedRegions,
} from "@/lib/ai-edition/document/timeline";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { keptRawSpans } from "@/lib/ai-edition/timeline/programme-time";
import { type ExportInterval, exportTiming } from "./partialExport";

export type NamedRange = ExportInterval & { name: string };

export function splitAtMarkers(doc: AxcutDocument): NamedRange[] {
	const { clips, trimRanges } = doc.timeline;
	const spans = keptRawSpans(clips, trimRanges);
	const speeds = readSpeedRegions(doc);
	const { total } = exportTiming(doc);
	const cuts: NamedRange[] = [];
	let start = 0;
	let name = "";
	for (const { marker, rawTimeSec } of visibleMarkers(doc)) {
		// Projecting a removed marker would silently snap it to the next cut.
		if (!spans.some((s) => s.startSec <= rawTimeSec && rawTimeSec < s.endSec)) continue;
		const next = projectRawTimelineSecToPlayback(clips, trimRanges, rawTimeSec, speeds);
		if (next < start || next >= total) continue;
		if (next > start) {
			cuts.push({ start, end: next, name });
			start = next;
			name = "";
		}
		if (!name) name = marker.label?.trim().slice(0, 56) ?? "";
	}
	if (!cuts.length) return [];
	return [...cuts, { start, end: total, name }];
}

// One explicit list per project/profile. Store no source paths, media, export
// destinations or job handles. Only restore against the same edit timeline.
function timelineKey(doc: AxcutDocument) {
	return JSON.stringify([
		doc.timeline.clips.map((c) => [
			c.id,
			c.assetId,
			c.sourceStartSec,
			c.sourceEndSec,
			c.timelineStartSec,
			c.timelineEndSec,
		]),
		doc.timeline.trimRanges.map((t) => [t.clipId, t.assetId, t.startSec, t.endSec]),
		readSpeedRegions(doc).map((s) => [s.startMs, s.endMs, s.speed]),
	]);
}
const key = (doc: AxcutDocument) => "openscreen.batch.v1:" + doc.project.id;

function validate(data: unknown, total: number): NamedRange[] {
	if (!Array.isArray(data) || !data.length) throw Error("Invalid list");
	return data.map((row) => {
		if (
			!row ||
			typeof row.name !== "string" ||
			!Number.isFinite(row.start) ||
			!Number.isFinite(row.end) ||
			row.start < 0 ||
			row.end <= row.start ||
			row.end > total + 1e-7
		)
			throw Error("Invalid range");
		return { name: row.name, start: row.start, end: row.end };
	});
}
export function saveBatchList(doc: AxcutDocument, rows: NamedRange[]) {
	const ranges = validate(rows, exportTiming(doc).total);
	localStorage.setItem(key(doc), JSON.stringify({ timeline: timelineKey(doc), ranges }));
}
export function loadBatchList(doc: AxcutDocument): NamedRange[] | null {
	const raw = localStorage.getItem(key(doc));
	if (!raw) return null;
	const saved = JSON.parse(raw);
	if (saved?.timeline !== timelineKey(doc)) throw Error("Timeline changed");
	return validate(saved.ranges, exportTiming(doc).total);
}
