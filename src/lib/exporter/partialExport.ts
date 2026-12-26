import {
	outputDurationOfRawSpan,
	projectPlaybackSecToRawTimeline,
	projectRawTimelineSecToPlayback,
	readSpeedRegions,
} from "@/lib/ai-edition/document/timeline";
import type { AxcutDocument, AxcutTrimRange } from "@/lib/ai-edition/schema";
import { keptRawSpans } from "@/lib/ai-edition/timeline/programme-time";

export interface ExportInterval {
	start: number;
	end: number;
}

export function exportTiming(doc: AxcutDocument, clipId?: string | null) {
	const { clips, trimRanges } = doc.timeline;
	const speeds = readSpeedRegions(doc);
	const spans = keptRawSpans(clips, trimRanges);
	const total = spans.reduce(
		(sum, s) => sum + outputDurationOfRawSpan(s.startSec, s.endSec, speeds),
		0,
	);
	const clip = clips.find((c) => c.id === clipId);
	const project = (time: number) =>
		projectRawTimelineSecToPlayback(clips, trimRanges, time, speeds);
	const selected = clip
		? { start: project(clip.timelineStartSec), end: Math.min(total, project(clip.timelineEndSec)) }
		: null;
	const ready = clips.every(
		(c) =>
			c.sourceEndSec != null &&
			c.sourceEndSec > c.sourceStartSec &&
			doc.assets.some((a) => a.id === c.assetId && a.originalPath),
	);
	return {
		total: ready ? total : 0,
		selected: selected && selected.end > selected.start ? selected : null,
	};
}

// A clip may contain several kept spans. Join them within that one file and
// advance on the same trimmed, speed-adjusted clock as the single-range export.
export function clipExportIntervals(doc: AxcutDocument): ExportInterval[] {
	const { clips, trimRanges } = doc.timeline;
	const speeds = readSpeedRegions(doc);
	let cursor = 0;
	const ranges: ExportInterval[] = [];
	for (const clip of [...clips].sort((a, b) => a.timelineStartSec - b.timelineStartSec)) {
		const start = cursor;
		for (const span of keptRawSpans([clip], trimRanges)) {
			cursor += outputDurationOfRawSpan(span.startSec, span.endSec, speeds);
		}
		if (cursor > start) ranges.push({ start, end: cursor });
	}
	return ranges;
}

// Keep the original clocks, anchors and project untouched. The regular renderer
// projects these extra per-clip trims through the same path as normal timeline cuts.
export function partialExportDocument(
	doc: AxcutDocument,
	range: ExportInterval,
): AxcutDocument | null {
	const { start, end } = range;
	const { total } = exportTiming(doc);
	if (
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start < 0 ||
		end > total + 1e-7 ||
		start >= end
	)
		return null;
	const { clips, trimRanges } = doc.timeline;
	const speeds = readSpeedRegions(doc);
	const raw = (s: number) => projectPlaybackSecToRawTimeline(clips, trimRanges, s, speeds);
	const first = raw(start),
		last = raw(end);
	const extra: AxcutTrimRange[] = [];
	for (const clip of clips) {
		const from = clip.sourceStartSec,
			to = clip.sourceEndSec ?? from;
		const source = (s: number) => Math.min(to, Math.max(from, from + (s - clip.timelineStartSec)));
		const trim = (startSec: number, endSec: number) => {
			if (endSec > startSec)
				extra.push({
					id: "export-" + extra.length,
					clipId: clip.id,
					assetId: clip.assetId,
					startSec,
					endSec,
					reason: "export",
					origin: "system",
				});
		};
		trim(from, source(first));
		trim(source(last), to);
	}
	const result = { ...doc, timeline: { ...doc.timeline, trimRanges: [...trimRanges, ...extra] } };
	return Math.abs(exportTiming(result).total - (end - start)) < 0.0001 ? result : null;
}

// Imported tracks run at 1x on the finished programme, including loop repeats.
// Slice the original mix to retain its phase across edits and speed regions.
export function sliceMix<
	T extends {
		startSec: number;
		trimStartSec: number;
		trimEndSec: number;
		fadeInSec: number;
		fadeOutSec: number;
	},
>(tracks: T[], range: ExportInterval): T[] {
	return tracks.flatMap((track) => {
		const head = Math.max(0, range.start - track.startSec);
		const tail = Math.min(track.trimEndSec - track.trimStartSec, range.end - track.startSec);
		if (tail <= head) return [];
		return [
			{
				...track,
				startSec: Math.max(0, track.startSec - range.start),
				trimStartSec: track.trimStartSec + head,
				trimEndSec: track.trimStartSec + tail,
				fadeInSec: Math.max(0, track.fadeInSec - head),
				fadeOutSec: Math.max(0, track.fadeOutSec - (track.trimEndSec - track.trimStartSec - tail)),
			},
		];
	});
}
