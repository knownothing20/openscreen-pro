import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useScopedT } from "@/contexts/I18nContext";
import {
	projectRawTimelineSecToPlayback,
	readSpeedRegions,
} from "@/lib/ai-edition/document/timeline";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { withShortcutOverlay } from "@/lib/ai-edition/timeline/shortcutOverlayScene";
import { exportTiming } from "@/lib/exporter/partialExport";
import { buildNativeClipList, buildSceneDescription } from "@/native/sceneDescription";

export type Review = {
	before: AxcutDocument;
	after: AxcutDocument;
	resolve: (ok: boolean) => void;
};
export function editStats(doc: AxcutDocument) {
	return [
		exportTiming(doc).total.toFixed(2) + " s",
		doc.timeline.clips.length,
		doc.timeline.trimRanges.length,
		doc.annotations.length,
		doc.zoomRanges.length +
			(doc.screenMotionRegions?.length ?? 0) +
			(doc.cameraMotionRegions?.length ?? 0),
		doc.audioTracks.length,
	];
}

export async function reviewFrames(doc: AxcutDocument, progress: number) {
	const duration = exportTiming(doc).total;
	if (!duration || !window.electronAPI?.editorReviewFrames) return [];
	const scene = await withShortcutOverlay(buildSceneDescription(doc), doc);
	const frame = Math.max(
		0,
		Math.min(Math.ceil(duration * 30) - 1, Math.floor(duration * 30 * progress)),
	);
	const images = await window.electronAPI.editorReviewFrames(
		buildNativeClipList(doc),
		JSON.stringify(scene),
		[frame],
	);
	return images;
}

// Point the comparison at changed regions, even when the totals are identical.
export function changedPositions(before: AxcutDocument, after: AxcutDocument) {
	const regions = (d: AxcutDocument) => [
		...d.annotations,
		...d.zoomRanges,
		...(d.screenMotionRegions ?? []),
		...(d.cameraMotionRegions ?? []),
		...d.audioTracks,
	];
	const old = new Map(regions(before).map((r) => [r.id, JSON.stringify(r)]));
	const duration = exportTiming(after).total;
	if (!duration) return [];
	const { clips, trimRanges } = after.timeline;
	const speeds = readSpeedRegions(after);
	const seen = new Set<number>();
	for (const r of regions(after)) {
		if (old.get(r.id) === JSON.stringify(r)) continue;
		const middle = (r.startMs + r.endMs) / 2000;
		const t = projectRawTimelineSecToPlayback(clips, trimRanges, middle, speeds);
		if (Number.isFinite(t) && t >= 0 && t < duration)
			seen.add(Math.round((t / duration) * 10000) / 100);
	}
	return [...seen].sort((a, b) => a - b);
}
export function TurnReview({ review }: { review: Review }) {
	const t = useScopedT("editor");
	const positions = useMemo(() => changedPositions(review.before, review.after), [review]);
	const [percent, setPercent] = useState(() => positions[0] ?? 50);
	const [frames, setFrames] = useState<string[] | null>(null);
	const [before, after] = useMemo(
		() => [editStats(review.before), editStats(review.after)],
		[review],
	);
	const fields = [
		t("phase.runtime"),
		t("phase.clips"),
		t("phase.cuts"),
		t("phase.labels"),
		t("studio.motion"),
		t("studio.audio"),
	];
	useEffect(() => {
		let live = true;
		setFrames(null);
		const id = setTimeout(async () => {
			const pair: string[] = [];
			for (const doc of [review.before, review.after]) {
				if (!live) return;
				try {
					pair.push((await reviewFrames(doc, percent / 100))[0]?.src ?? "");
				} catch {
					pair.push("");
				}
			}
			if (live) setFrames(pair);
		}, 160);
		return () => {
			live = false;
			clearTimeout(id);
		};
	}, [review, percent]);
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) review.resolve(false);
			}}
		>
			<DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
				<DialogTitle>{t("phase.review")}</DialogTitle>
				<DialogDescription>{t("phase.reviewNote")}</DialogDescription>
				<div className="grid grid-cols-2 gap-3">
					{[t("phase.before"), t("phase.after")].map((label, i) => (
						<div key={label}>
							<div className="mb-2 flex justify-between text-sm">
								{label}
								<span>{i ? after[0] : before[0]}</span>
							</div>
							<div className="grid aspect-video place-items-center overflow-hidden rounded-lg bg-black/70 text-xs text-zinc-400">
								{frames?.[i] ? (
									<img src={frames[i]} alt={label} className="h-full w-full object-contain" />
								) : frames ? (
									t("phase.noFrame")
								) : (
									t("phase.loading")
								)}
							</div>
						</div>
					))}
				</div>
				<label className="flex items-center gap-3 text-xs">
					{t("phase.position")}
					<input
						className="flex-1 accent-emerald-400"
						type="range"
						min={0}
						max={100}
						step="0.01"
						value={percent}
						onChange={(e) => setPercent(Number(e.target.value))}
					/>
					{percent}%
				</label>
				{positions.length > 0 && (
					<div className="flex max-h-20 flex-wrap gap-1 overflow-auto text-xs">
						{positions.map((pos) => (
							<button
								key={pos}
								type="button"
								className={
									"rounded-md px-2 py-1 " +
									(pos === percent ? "bg-emerald-400/20 text-emerald-300" : "bg-white/5")
								}
								onClick={() => setPercent(pos)}
							>
								{pos}%
							</button>
						))}
					</div>
				)}
				<div className="grid grid-cols-3 gap-2">
					{fields.map((name, i) => (
						<div key={name} className="rounded-md border border-white/10 px-3 py-2 text-xs">
							<div className="mb-1 text-zinc-400">{name}</div>
							<span className={before[i] !== after[i] ? "text-emerald-300" : ""}>
								{before[i]} → {after[i]}
							</span>
						</div>
					))}
				</div>
				<div className="flex justify-end gap-4 text-sm">
					<button type="button" onClick={() => review.resolve(false)}>
						{t("phase.skip")}
					</button>
					<button
						type="button"
						className="rounded-md bg-emerald-400 px-4 py-2 font-medium text-black"
						onClick={() => review.resolve(true)}
					>
						{t("phase.accept")}
					</button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
