import { ANNOTATION_REFERENCE_HEIGHT } from "../annotationScale";
import { type EffectFile, freezeLimit, type Sound } from "../effectMedia";
import { type AxcutAnnotationRegion, type AxcutDocument, createAudioTrack } from "../schema";
import { SCREEN_MOTION_DEFAULT_TARGET } from "../screenMotion/presets";
import { getEditorSettings, patchEditorSettings } from "../store/editorSettings";
import { keptRawSpans } from "../timeline/programme-time";
import { looksLikeChord, type RecordedShortcut } from "../timeline/shortcutOverlay";
import { anchorRegionsWithDerivedMs } from "../timeline/timelineMap";
import { anchorAudioTrackFragments } from "./audioTracks";
import { createId } from "./ids";
import { resolveAspectRatioValue } from "./outputFormat";
import {
	insertAssetClip,
	projectPlaybackSecToRawTimeline,
	projectRawTimelineSecToPlayback,
	readSpeedRegions,
	reanchorAcrossCut,
	setClipSourceRange,
} from "./timeline";

export function frameAt(doc: AxcutDocument, time: number) {
	const { clips, trimRanges } = doc.timeline;
	const index = clips.findIndex((c) => time >= c.timelineStartSec && time < c.timelineEndSec);
	const clip = clips[index];
	const asset = doc.assets.find((a) => a.id === clip?.assetId);
	if (
		!clip ||
		!asset?.originalPath ||
		!keptRawSpans(clips, trimRanges).some((s) => time >= s.startSec && time < s.endSec)
	)
		return null;
	const at = clip.sourceStartSec + (time - clip.timelineStartSec);
	const fps = asset.video?.fps || 30;
	const end =
		clip.sourceEndSec ?? clip.sourceStartSec + clip.timelineEndSec - clip.timelineStartSec;
	return {
		clip,
		asset,
		index,
		at: Math.max(0, Math.min(Math.floor(at * fps + 0.0001) / fps, end - 1 / fps)),
	};
}

export function insertStill(
	doc: AxcutDocument,
	time: number,
	file: EffectFile,
	seconds: number,
	label: string,
) {
	const point = frameAt(doc, time);
	if (
		!point ||
		!Number.isFinite(seconds) ||
		seconds < 0.2 ||
		seconds > Math.min(file.duration, freezeLimit)
	)
		throw Error("Invalid still");
	const { asset, clip, index } = point;
	const id = createId("still");
	const existing = doc.assets.find((a) => a.originalPath === file.path && a.kind === "video");
	const assetId = existing?.id ?? createId("asset");
	let next: AxcutDocument = existing
		? doc
		: {
				...doc,
				assets: [
					...doc.assets,
					{
						id: assetId,
						kind: "video",
						label,
						originalPath: file.path,
						durationSec: file.duration,
						cameraTrack: null,
						video: {
							width: asset.video?.width ?? 0,
							height: asset.video?.height ?? 0,
							codec: "h264",
							fps: 15,
						},
					},
				],
			};
	let position = index;
	if (time - clip.timelineStartSec > 0.001) {
		position++;
		if (clip.timelineEndSec - time > 0.001) {
			const boundary = clip.sourceStartSec + time - clip.timelineStartSec;
			const tailId = createId("clip");
			const clips = doc.timeline.clips.flatMap((c) =>
				c.id === clip.id
					? [
							{ ...c, sourceEndSec: boundary, timelineEndSec: time, hardCutAfter: true },
							{ ...c, id: tailId, sourceStartSec: boundary, timelineStartSec: time },
						]
					: [c],
			);
			next = reanchorAcrossCut(
				{ ...next, timeline: { ...next.timeline, clips } },
				clip.id,
				tailId,
				boundary * 1000,
				createId,
			);
		}
	}
	next = insertAssetClip(next, position, {
		id,
		assetId,
		origin: "user",
		reason: "Freeze frame",
		sourceStartSec: 0,
		sourceEndSec: seconds,
	});
	return {
		...next,
		timeline: {
			...next.timeline,
			clips: next.timeline.clips.map((c) =>
				c.id === id
					? { ...c, cropRegion: clip.cropRegion, rotation: clip.rotation, hardCutAfter: true }
					: c,
			),
		},
	};
}

export function resizeStill(doc: AxcutDocument, id: string, duration: number) {
	const clip = doc.timeline.clips.find((c) => c.id === id);
	if (
		!clip ||
		!id.startsWith("still_") ||
		!Number.isFinite(duration) ||
		duration < 0.2 ||
		duration > freezeLimit
	)
		throw Error("Invalid still");
	return setClipSourceRange(doc, id, 0, duration);
}

export const cinema = {
	dolly: { scale: 1.24, x: 0.5, y: 0.5, rx: 0, ry: 0, rz: 0, lead: 0.52, back: 0.32 },
	left: { scale: 0.86, x: 0.46, y: 0.51, rx: 5, ry: -19, rz: -3, lead: 0.29, back: 0.36 },
	right: { scale: 0.86, x: 0.54, y: 0.51, rx: 5, ry: 19, rz: 3, lead: 0.29, back: 0.36 },
	lift: { scale: 0.8, x: 0.5, y: 0.45, rx: 17, ry: 0, rz: 0, lead: 0.35, back: 0.4 },
} as const;
export type Cinema = keyof typeof cinema;

export function applyCinema(doc: AxcutDocument, key: Cinema, at: number, length: number) {
	const point = frameAt(doc, at);
	if (!point || !Number.isFinite(length)) throw Error("No frame");
	const p = cinema[key];
	const end = Math.min(point.clip.timelineEndSec, at + length);
	if (end - at < 0.2) throw Error("Move too short");
	const duration = end - at;
	const region = {
		id: createId("screenmotion"),
		startMs: Math.round(at * 1000),
		endMs: Math.round(end * 1000),
		timing: {
			leadInSec: Math.min(5, duration * p.lead),
			returnSec: Math.min(5, duration * p.back),
			easing: "cubic" as const,
		},
		target: {
			...SCREEN_MOTION_DEFAULT_TARGET,
			scale: p.scale,
			position: { x: p.x, y: p.y },
			rotationX: p.rx,
			rotationY: p.ry,
			rotationZ: p.rz,
		},
	};
	const rows = anchorRegionsWithDerivedMs([region], doc.timeline.clips, () =>
		createId("screenmotion"),
	);
	return { ...doc, screenMotionRegions: [...(doc.screenMotionRegions ?? []), ...rows] };
}

export function recordedHints(doc: AxcutDocument, events: Map<string, RecordedShortcut[]>) {
	const results: RecordedShortcut[] = [];
	const { clips, trimRanges } = doc.timeline;
	const kept = keptRawSpans(clips, trimRanges);
	for (const clip of clips) {
		const asset = doc.assets.find((a) => a.id === clip.assetId);
		for (const event of events.get(asset?.originalPath ?? "") ?? []) {
			const at = clip.timelineStartSec + event.timeMs / 1000 - clip.sourceStartSec;
			if (
				at >= clip.timelineStartSec &&
				at < clip.timelineEndSec &&
				kept.some((s) => at >= s.startSec && at < s.endSec) &&
				looksLikeChord(event.combo)
			)
				results.push({ timeMs: Math.round(1000 * at), combo: event.combo });
		}
	}
	return results;
}

export function addKeyHints(
	doc: AxcutDocument,
	hints: RecordedShortcut[],
	duration: number,
	imported = false,
): AxcutDocument {
	const overlay = getEditorSettings(doc).cursor.shortcutOverlay;
	const { clips, trimRanges } = doc.timeline;
	const aspect = resolveAspectRatioValue(doc, getEditorSettings(doc).aspectRatio);
	const speeds = readSpeedRegions(doc);
	const keys = new Set(
		doc.annotations.filter((a) => a.keyHint).map((a) => a.startMs + "|" + a.content),
	);
	const rows: AxcutAnnotationRegion[] = [];
	const sorted = [...hints].sort((a, b) => a.timeMs - b.timeMs);
	for (const [index, { timeMs, combo }] of sorted.entries()) {
		if (
			!combo.trim() ||
			combo.length > 48 ||
			!Number.isFinite(timeMs) ||
			keys.has(timeMs + "|" + combo)
		)
			continue;
		const point = frameAt(doc, timeMs / 1000);
		if (!point) continue;
		keys.add(timeMs + "|" + combo);
		const out = projectRawTimelineSecToPlayback(clips, trimRanges, timeMs / 1000, speeds);
		const nextHint = sorted[index + 1]?.timeMs;
		const endMs = Math.min(
			nextHint ?? Infinity,
			Math.round(
				1000 *
					Math.min(
						point.clip.timelineEndSec,
						projectPlaybackSecToRawTimeline(clips, trimRanges, out + duration, speeds),
					),
			),
		);
		if (endMs <= timeMs) continue;
		// Frame-space annotation positions use the top-left corner. Keep the whole
		// plate on the canvas, including narrow vertical video.
		const font = Math.min(overlay.fontSizeRel, (0.88 * aspect) / (combo.length * 0.64 + 1.6));
		const width = Math.min(90, Math.max(12, (100 * font * (combo.length * 0.64 + 1.6)) / aspect));
		const height = Math.min(20, Math.max(8, 230 * font));
		const x =
			overlay.position === "bottom-left"
				? 5
				: overlay.position === "bottom-right"
					? 95 - width
					: (100 - width) / 2;
		const region: AxcutAnnotationRegion = {
			id: createId("key"),
			type: "text",
			keyHint: true,
			content: combo,
			space: "frame",
			startMs: timeMs,
			endMs,
			position: { x, y: overlay.position === "top-center" ? 7 : 93 - height },
			size: { width, height },
			style: {
				fontWeight: "bold",
				fontSize: Math.max(8, Math.round(font * ANNOTATION_REFERENCE_HEIGHT)),
				fontFamily: "Inter",
				fontStyle: "normal",
				textAlign: "center",
				textDecoration: "none",
				textAnimation: "none",
				color: overlay.color,
				backgroundColor: overlay.background,
			},
			zIndex: 900 + rows.length,
		};
		rows.push(...anchorRegionsWithDerivedMs([region], clips, () => createId("key")));
	}
	if (!rows.length) return doc;
	const base = imported
		? patchEditorSettings(doc, { cursor: { shortcutOverlay: { ...overlay, enabled: false } } })
		: doc;
	return { ...base, annotations: [...base.annotations, ...rows] };
}

export type Cue = { time: number; sound: Sound; burst?: boolean };
export function motionCues(doc: AxcutDocument): Cue[] {
	const list: Cue[] = [];
	for (const m of [
		...(doc.screenMotionRegions ?? []),
		...doc.zoomRanges,
		...(doc.cameraMotionRegions ?? []),
	]) {
		const seconds = (m.endMs - m.startMs) / 1000;
		const back = "timing" in m ? (m.timing?.returnSec ?? 0.48) : 0.48;
		list.push({ time: m.startMs / 1000, sound: "push" });
		if (back > 0 && seconds > 0.35)
			list.push({ time: m.endMs / 1000 - Math.min(seconds / 2, back, 0.48), sound: "pull" });
	}
	return list;
}

export function placeSounds<T extends Sound | "custom" = Sound>(
	doc: AxcutDocument,
	cues: { time: number; sound: T }[],
	files: ReadonlyMap<T, EffectFile>,
	gainDb: number,
	label: (s: T) => string,
) {
	let next = doc;
	const { clips, trimRanges } = doc.timeline;
	const spans = keptRawSpans(clips, trimRanges);
	const assets = [...doc.assets],
		audioTracks = [...doc.audioTracks];
	const ids = new Set(audioTracks.map((t) => t.assetId + "|" + t.startMs));
	for (const { time, sound } of cues) {
		const file = files.get(sound);
		if (!file || !spans.some((s) => time >= s.startSec && time < s.endSec)) continue;
		const existing = assets.find((a) => a.kind === "audio" && a.originalPath === file.path);
		const assetId = existing?.id ?? createId("sfx");
		const key = assetId + "|" + Math.round(1000 * time);
		if (ids.has(key)) continue;
		ids.add(key);
		if (!existing)
			assets.push({
				id: assetId,
				kind: "audio",
				originalPath: file.path,
				durationSec: file.duration,
				label: label(sound),
				cameraTrack: null,
				...(sound === "custom"
					? {}
					: { audio: { codec: "pcm_s16le", sampleRate: 48000, channels: 1 } }),
			});
		const track = createAudioTrack({
			assetId,
			durationSec: file.duration,
			timelineStartSec: time,
			label: label(sound),
		});
		const fragments = anchorAudioTrackFragments(
			{ ...track, gainDb, loop: false, fadeInMs: 0, fadeOutMs: 0 },
			clips,
			() => createId("audio"),
		);
		audioTracks.push(...fragments);
	}
	if (audioTracks.length > doc.audioTracks.length) next = { ...doc, assets, audioTracks };
	return next;
}
