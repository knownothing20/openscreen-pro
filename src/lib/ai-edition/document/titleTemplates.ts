import type { AxcutAnnotationRegion, AxcutDocument } from "../schema";
import { getEditorSettings } from "../store/editorSettings";
import { anchorRegionsWithDerivedMs } from "../timeline/timelineMap";
import { createId } from "./ids";
import { resolveAspectRatioValue } from "./outputFormat";
import { frameAt } from "./studio";

export const templates = {
	chapter: {
		x: 9,
		y: 36,
		width: 82,
		fg: "#FFFFFF",
		bg: "#10172A",
		accent: "#6EF0CC",
		animation: "rise",
		align: "center",
	},
	lower: {
		x: 6,
		y: 68,
		width: 54,
		fg: "#FFFFFF",
		bg: "#10283B",
		accent: "#9BEAFF",
		animation: "slide-left",
		align: "left",
	},
	note: {
		x: 10,
		y: 14,
		width: 80,
		fg: "#181512",
		bg: "#FDD775",
		accent: "#FFE2A0",
		animation: "pop",
		align: "center",
	},
	code: {
		x: 8,
		y: 40,
		width: 84,
		fg: "#88F7C1",
		bg: "#101916",
		accent: "#E2FFF1",
		animation: "typewriter",
		align: "left",
	},
} as const;
export type TitleTemplate = keyof typeof templates;
export function makeTitle(
	doc: AxcutDocument,
	key: TitleTemplate,
	title: string,
	subtitle: string,
	at: number,
	duration: number,
): AxcutDocument {
	const p = templates[key];
	const point = frameAt(doc, at);
	if (!point || !title.trim() || !Number.isFinite(duration) || duration <= 0) return doc;
	const startMs = Math.round(at * 1000);
	const endMs = Math.round(1000 * Math.min(at + duration, point.clip.timelineEndSec));
	if (endMs - startMs < 150) return doc;
	const aspect = resolveAspectRatioValue(doc, getEditorSettings(doc).aspectRatio);
	const z = doc.annotations.reduce((max, row) => Math.max(max, row.zIndex), 0) + 1;
	const rows = [title.trim(), subtitle.trim()].flatMap((line, index) => {
		if (!line) return [];
		const units = Array.from(line).reduce((sum, c) => sum + (/[ -~]/.test(c) ? 0.65 : 1), 0);
		const fontSize = Math.max(
			10,
			Math.min(index ? 42 : 78, Math.floor((1080 * aspect * (p.width / 100 - 0.04)) / (units + 1))),
		);
		const label: AxcutAnnotationRegion = {
			id: createId("ann"),
			type: "text",
			content: line,
			space: "frame",
			zIndex: z + index,
			startMs: startMs + (index ? Math.min(180, Math.floor((endMs - startMs) * 0.2)) : 0),
			endMs,
			position: { x: p.x, y: p.y + (index ? 13 : 0) },
			size: { width: p.width, height: index ? 8 : 12 },
			style: {
				color: index ? p.accent : p.fg,
				backgroundColor: index ? "#10172A" : p.bg,
				fontSize,
				fontFamily: "Inter",
				fontWeight: index ? "normal" : "bold",
				fontStyle: "normal",
				textDecoration: "none",
				textAlign: p.align,
				textAnimation: index ? "fade" : p.animation,
			},
		};
		return anchorRegionsWithDerivedMs([label], doc.timeline.clips, () => createId("ann"));
	});
	return { ...doc, annotations: [...doc.annotations, ...rows] };
}
