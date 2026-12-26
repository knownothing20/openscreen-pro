// Export dialog for the new editor. Wires together:
// 1. pickExportSavePath (native save dialog)
// 2. the native D3D exporter (exportMultiNative / exportGifNative)
// 3. per-job cancellation (MP4 and GIF), with native cleanup before returning to options
//
// Format/quality/GIF options live in the dialog's local state. The
// dialog uses the new shell's modal style.

import { Download, FileVideo, FolderOpen, Loader2, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { prepareClickSound } from "@/lib/ai-edition/clickSound";
import {
	collectEffectiveClipDims,
	type Dims,
	pickExtremeDims,
	referenceClipDims,
	resolveAspectRatioValue,
} from "@/lib/ai-edition/document/outputFormat";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { getEditorSettings } from "@/lib/ai-edition/store/editorSettings";
import { assetCameraSource } from "@/lib/ai-edition/timeline/camera";
import { resolveClipSourceEndSec } from "@/lib/ai-edition/timeline/clipDuration";
import { withShortcutOverlay } from "@/lib/ai-edition/timeline/shortcutOverlayScene";
import { resolveEncoderDevice, type VideoCodec } from "@/lib/encoderDevices";
import {
	type ExportFormat,
	type ExportProgress,
	type ExportQuality,
	GIF_FRAME_RATES,
	GIF_SIZE_PRESETS,
	type GifFrameRate,
	type GifSizePreset,
	MP4_FRAME_RATES,
	type Mp4FrameRate,
} from "@/lib/exporter";
import { exportIsSilent, removeAudioStream } from "@/lib/exporter/audioExport";
import { gifPresetDims, gifSizeChoices } from "@/lib/exporter/gifSize";
import { calculateMp4ExportSettings, wouldUpscale } from "@/lib/exporter/mp4ExportSettings";
import { outputFrameCount } from "@/lib/exporter/outputFrameCount";
import {
	clipExportIntervals,
	type ExportInterval,
	exportTiming,
	partialExportDocument,
	sliceMix,
} from "@/lib/exporter/partialExport";
import {
	cancelExportNative,
	codecSupportNative,
	exportGifNative,
	exportMultiNative,
	listGpusNative,
	useIsCpuCompositor,
} from "@/native";
import { NativeBridgeRequestError } from "@/native/client";
import type { CompositorClipInput, CompositorGpuInfo } from "@/native/contracts";
import { buildSceneDescription, resolveVisibleClips } from "@/native/sceneDescription";
import {
	BatchExport,
	type BatchRow,
	type BatchStatus,
	BatchSummary,
	batchRow,
	planBatch,
} from "./BatchExport";
import { exportErrorMessage } from "./exportError";
import { ModalShell } from "./Modals";
import styles from "./NewEditorShell.module.css";
import { Toggle } from "./RightPanes";
import { StorageControls } from "./StorageControls";

type Phase = "idle" | "configuring" | "rendering" | "writing" | "done" | "error";

interface ActiveExport {
	id: string;
	cancelRequested: boolean;
	started: boolean;
	unsubscribe?: () => void;
}

function disposeExport(exportJob: ActiveExport | null) {
	exportJob?.unsubscribe?.();
	if (exportJob?.started) {
		void cancelExportNative(exportJob.id).catch((error) => {
			console.warn("[export] failed to cancel detached export", error);
		});
	}
}

/** hh:mm:ss (always shows hours, unlike the shared mm:ss `formatTimePadded`) — exports can run
 *  past an hour on either axis (video duration or render wall-time). */
function formatHms(totalSeconds: number): string {
	const s = Math.max(0, Math.round(totalSeconds));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = s % 60;
	return [h, m, sec].map((v) => v.toString().padStart(2, "0")).join(":");
}

/** Opens the exported file's containing folder, selecting the file itself where the OS supports
 *  it. The main handler owns the fallback (`shell.openPath` on the parent directory) for the
 *  cases `showItemInFolder` rejects — a file moved or deleted since the export, or a platform
 *  that cannot reveal — so nothing here has to pre-check that the file still exists.
 *
 *  Shared by the success toast's action and the done panel's button so the two can't drift.
 *  `revealInFolder` is a bare ipcRenderer.invoke, so it rejects when the main handler throws,
 *  and resolves `{ success: false }` when even the fallback failed. The export already
 *  succeeded — failing to open the folder is not worth a second error toast, but it is worth
 *  a line. */
/** The URL itself lives in electron/star-prompt.ts and is never sent from here: main opens the
 *  repo root for every surface that offers a star, so the app menu and this prompt cannot drift
 *  to different links — and a Store copy cannot be walked towards Releases or an .exe. */
function openRepoPage(): void {
	void window.electronAPI
		?.openRepoPage?.()
		.catch((err) => console.warn("[export] could not open the repo page:", err));
}

function revealExportedFile(filePath: string): void {
	void window.electronAPI
		?.revealInFolder?.(filePath)
		.then((result) => {
			if (!result?.success) {
				console.warn("[export] could not open the exported file's folder:", result?.error);
			}
		})
		.catch((err) => {
			console.warn("[export] failed to reveal the file in its folder:", err);
		});
}

/** Maps the document's timeline to the native multiclip export contract: ordered,
 *  trim-narrowed clips (`resolveVisibleClips` — shared with `buildSceneDescription` and
 *  `NativeCompositorOverlay`, so export/preview/scene all see the exact same clip stream),
 *  each with its asset's screen file + camera file (falls back to the screen when a clip has
 *  no camera — the no-webcam layout is a later step) and its source trim. */
export function buildNativeClipList(document: AxcutDocument): CompositorClipInput[] {
	const assetById = new Map(document.assets.map((a) => [a.id, a]));
	const hasAudio = !getEditorSettings(document).recordingMuted;
	return resolveVisibleClips(document).flatMap((clip) => {
		const asset = assetById.get(clip.assetId);
		if (!asset?.originalPath) {
			return [];
		}
		const camera = assetCameraSource(asset);
		// sourceEndSec is optional in the schema (unknown until probed) — fall back through
		// the single canonical precedence used by every consumer (clip.probe → asset.duration
		// → timeline-length guess). See `resolveClipSourceEndSec` for the full order.
		const sourceEndSec = resolveClipSourceEndSec(clip, asset);
		// ponytail: `hasAudio` stays optimistic for the same reason as in
		// `buildSceneDescription` — nothing populates `asset.audio` yet, and the
		// native side degrades cleanly on a stream-less file.
		return [
			{
				screenPath: asset.originalPath,
				webcamPath: camera.path,
				sourceStartSec: clip.sourceStartSec,
				sourceEndSec,
				webcamOffsetSec: camera.offsetSec,
				hasAudio,
			},
		];
	});
}

const QUALITY_OPTIONS: Array<{
	value: ExportQuality;
	labelKey: string;
}> = [
	{ value: "medium", labelKey: "exportQuality.low" },
	{ value: "good", labelKey: "exportQuality.medium" },
	{ value: "source", labelKey: "exportQuality.high" },
];

interface ExportDialogProps {
	open: boolean;
	onClose: () => void;
	document: AxcutDocument | null;
	selectedClipId?: string | null;
}

export function ExportDialog({
	open,
	onClose,
	document: original,
	selectedClipId,
}: ExportDialogProps) {
	const [portion, setPortion] = useState<{ start: string; end: string } | null>(null);
	const [batch, setBatch] = useState<BatchRow[] | null>(null);
	const [batchStatus, setBatchStatus] = useState<BatchStatus | null>(null);
	const timing = useMemo(
		() =>
			open && original ? exportTiming(original, selectedClipId) : { total: 0, selected: null },
		[open, original, selectedClipId],
	);
	const range = useMemo(
		() => (!batch && portion ? { start: Number(portion.start), end: Number(portion.end) } : null),
		[portion, batch],
	);
	const slice = useMemo(
		() =>
			range && original && portion?.start.trim() && portion.end.trim()
				? partialExportDocument(original, range)
				: null,
		[range, original, portion],
	);
	const document = slice ?? original;
	const t = useScopedT("editor");
	const ts = useScopedT("settings");
	// No usable GPU: the export still applies every effect (output is identical), it
	// just runs on the software encoder and takes minutes instead of seconds.
	const cpuCompositor = useIsCpuCompositor();
	const [format, setFormat] = useState<ExportFormat>("mp4");
	const [quality, setQuality] = useState<ExportQuality>("good");
	const [fps, setFps] = useState<Mp4FrameRate>(60);
	const [gifFrameRate, setGifFrameRate] = useState<GifFrameRate>(15);
	const [gifSize, setGifSize] = useState<GifSizePreset>("medium");
	const [gifLoop, setGifLoop] = useState(true);
	const [phase, setPhase] = useState<Phase>("idle");
	const [progress, setProgress] = useState<ExportProgress | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [savedPath, setSavedPath] = useState<string | null>(null);
	// Null until the main process says this export is the one that earns the ask, and null again
	// the moment the user answers. The renderer never sees the counters behind that decision.
	const [starPrompt, setStarPrompt] = useState<{ store: boolean } | null>(null);
	const activeExport = useRef<ActiveExport | null>(null);
	const [cancelPending, setCancelPending] = useState(false);
	/** What the pipeline reported for the running/last export, once it has said anything. */
	const [encoderLine, setEncoderLine] = useState<string | null>(null);
	const pickerGeneration = useRef(0);

	useEffect(
		() => () => {
			pickerGeneration.current += 1;
			disposeExport(activeExport.current);
			activeExport.current = null;
		},
		[],
	);

	// (Old behavior: the native compositor overlay used to be a top-level OS window outside the
	//  Chromium surface, so we'd hide it here to put this modal in front. The compositor now
	//  streams into a normal `<canvas>` inside the DOM — CSS z-index handles stacking naturally
	//  and there's no OS window to hide. The hide/show dance is now dead code; removed.)

	// Source dimensions come straight off `asset.video`. This dialog used to probe missing ones
	// into local state as a fallback for recordings that were never probed; `useTimeline` now
	// backfills them on editor load (before this dialog can open) and persists them, so every
	// consumer reads the one populated source instead of each re-probing on its own.
	const primaryAsset = useMemo(
		() =>
			document
				? (document.assets.find((a) => a.id === document.project.primaryAssetId) ??
					document.assets[0])
				: null,
		[document],
	);

	// Per-clip EFFECTIVE (post-crop) dims — single source of truth for both the "largest"
	// and "smallest" picks below, computed once instead of two near-identical hand-rolled
	// reduce+fallback loops. Crop is per-clip, so this must iterate clips, not assets: the
	// same recording can be cropped differently in two different clips on the timeline.
	const effectiveClipDims = useMemo<Dims[]>(
		() => (document ? collectEffectiveClipDims(document) : []),
		[document],
	);
	// (The "largest clip" pick lived here for the old renderer-side GIF path, which
	// sized to the best available footage independently of the quality tier. GIF now
	// goes through the same native exporter as MP4 and starts from its "Source" size, so
	// only the smallest-clip pick below is still needed.)

	// Smallest clip's true (cropped) footprint on the timeline — a multiclip timeline can mix
	// crops/resolutions, so this is what "Source" quality actually targets: sizing to the
	// SMALLEST clip's own resolution means no clip on the timeline is ever upscaled past its
	// true footprint by picking Source. It also feeds the upscale badge on the fixed
	// 720p/1080p tiers, which can still genuinely upscale a small clip.
	// Never null while there is a document: with no probed dims, `referenceClipDims` is the same
	// fallback the scene's output frame is built from. A null here used to send no size at all,
	// and the native side then encoded its own 1920x1080, a 16:9 file for a 9:16 preview.
	const smallestSource = useMemo(
		() =>
			pickExtremeDims(effectiveClipDims, "smallest") ??
			(document ? referenceClipDims(document) : null),
		[effectiveClipDims, document],
	);

	// Aspect the export normalizes to: the timeline's selected ratio (mirrors documentExporter),
	// so the sizes shown match what the export produces. Read through `getEditorSettings` — the
	// same typed façade the ratio dropdown writes through and `buildSceneDescription` reads — so
	// this dialog can't drift from the compositor if the storage ever moves. `resolveAspectRatioValue`
	// owns the legacy "native" case (uncropped reference asset), previously hand-rolled here.
	const EXPORT_ASPECT = useMemo(
		() => resolveAspectRatioValue(document, getEditorSettings(document).aspectRatio),
		[document],
	);
	// Output dimensions the export will produce for a given tier, from the (crop-aware)
	// SMALLEST clip on the timeline — see `smallestSource` above for why. Only "Source"
	// quality actually uses these as its target size; 720p/1080p target a fixed short side
	// regardless (`calculateDimensionsForShortSide`), so this only changes what "Source"
	// resolves to.
	const tierOutputDims = (value: ExportQuality) =>
		smallestSource
			? calculateMp4ExportSettings({
					quality: value,
					sourceWidth: smallestSource.width,
					sourceHeight: smallestSource.height,
					aspectRatioValue: EXPORT_ASPECT,
					frameRate: fps,
				})
			: null;

	// GIF is 8-bit indexed and grows fast with area, so the size preset caps the output
	// height. It starts from the "Source" size, never from the quality tier: that control is
	// MP4-only and hidden while GIF is picked, yet the tier an MP4 choice left behind used to
	// size the GIF (a 640x360 clip gave 852x480 after the 1080p tier, 640x360 after Source).
	// So no preset upscales and `original` is the source size. The native side falls back
	// to its own defaults when undefined.
	const gifOutputDims = (preset: GifSizePreset): { width?: number; height?: number } => {
		const source = tierOutputDims("source");
		return source ? gifPresetDims(preset, source) : {};
	};

	useEffect(() => {
		if (!open) {
			setPortion(null);
			setBatch(null);
			setBatchStatus(null);
			pickerGeneration.current += 1;
			disposeExport(activeExport.current);
			activeExport.current = null;
			setPhase("idle");
			setProgress(null);
			setError(null);
			setSavedPath(null);
			setCancelPending(false);
			// This component stays mounted across `open`, so an unanswered prompt would otherwise
			// survive the close and reappear on a later export's done panel — a second ask, which
			// is the one thing the whole feature is built to avoid.
			setStarPrompt(null);
		}
	}, [open]);

	const handleClose = () => {
		if (phase === "rendering" || phase === "writing" || phase === "configuring") return;
		onClose();
	};

	const handleCancel = async () => {
		const job = activeExport.current;
		if (phase !== "rendering" || !job?.id) {
			handleClose();
			return;
		}
		if (job.cancelRequested) return;
		job.cancelRequested = true;
		setCancelPending(true);
		if (!job.started) return;
		try {
			const { accepted } = await cancelExportNative(job.id);
			// Native settlement decides the winner and confirms file cleanup. A refusal means the
			// export finishes on its own (already publishing, or an addon too old to cancel an
			// MP4), so the dialog goes back to showing its progress.
			if (!accepted && !batch && activeExport.current === job) {
				job.cancelRequested = false;
				setCancelPending(false);
			}
		} catch (err) {
			if (activeExport.current !== job) return;
			const message = err instanceof Error ? err.message : String(err);
			// A queue still needs to wait for the current file before reporting its count.
			if (!batch) {
				job.cancelRequested = false;
				setCancelPending(false);
				setError(message);
				setPhase("error");
			}
			toast.error(message);
		}
	};

	const renderOne = async (
		document: AxcutDocument,
		range: ExportInterval | null,
		pickedPath: string,
		job: ActiveExport,
	) => {
		// Render the real timeline when there are clips; else fall back to the fixture.
		const clips = buildNativeClipList(document);
		// GIF runs at its own frame rate, so the progress total has to use it.
		const outFps = format === "gif" ? gifFrameRate : fps;
		// Total frames the encoder will produce, known upfront from the timeline — the
		// native side only reports frames AFTER composing one (onNativeExportProgress),
		// it doesn't know or send a total, so this is computed here to turn that raw
		// count into a percentage.
		//
		// It has to count SPEED-ADJUSTED frames, not source seconds: a clip under a 1.25x
		// region emits 80% of `duration * fps`, which is where the "frozen at ~80%" of
		// OpenScreen#371 came from — the bar climbed to 80% and the export finished
		// there. `outputFrameCount` mirrors the compositor's own span arithmetic.
		const sceneDesc = await withShortcutOverlay(buildSceneDescription(document), document);
		if (activeExport.current !== job || job.cancelRequested) return;
		if (range && original) {
			if (!clips.length) throw new Error(t("partial.invalid"));
			sceneDesc.audioTracks = sliceMix(buildSceneDescription(original).audioTracks, range);
		}
		const totalFrames = outputFrameCount(clips, sceneDesc.speedRegions, outFps);
		const startedAt = Date.now();
		const unsubscribeProgress = window.electronAPI?.onNativeExportProgress?.((frames, exportId) => {
			if (activeExport.current !== job || job.cancelRequested || exportId !== job.id) return;
			const elapsedS = (Date.now() - startedAt) / 1000;
			const fractionDone = Math.min(1, frames / totalFrames);
			const estimatedTimeRemaining = fractionDone > 0 ? elapsedS / fractionDone - elapsedS : 0;
			setProgress({
				currentFrame: frames,
				totalFrames,
				percentage: fractionDone * 100,
				estimatedTimeRemaining,
			});
		});
		job.unsubscribe = unsubscribeProgress;
		// The same stored choice the CLI reads: one setting, both entry points. Resolved before
		// the encoder opens so the dialog can say which device it is waiting on.
		const encoderPrefs = await window.electronAPI?.getEncoderPrefs?.().catch(() => null);
		const gpus = await listGpusNative().catch(() => [] as CompositorGpuInfo[]);
		const support = await codecSupportNative().catch(() => null);
		if (activeExport.current !== job || job.cancelRequested) return;
		// The format is the stored app-level choice, not a per-project field: the CLI reads the
		// same value, which is what keeps the two entry points producing the same file.
		const videoCodec: VideoCodec = encoderPrefs?.codec === "hevc" ? "hevc" : "h264";
		// Resolves the STORED identity (a PnP id) to this session's LUID, and throws when the
		// card is gone — a manual choice must stop the export rather than encode elsewhere.
		const encoderChoice = resolveEncoderDevice(
			encoderPrefs?.device ?? "auto",
			gpus,
			videoCodec,
			support,
		);
		const encoderDevice = encoderChoice.device;
		if (encoderChoice.migratedTo) {
			// A V2.2 LUID that still resolves: upgrade the stored value to the stable id once.
			void window.electronAPI?.setEncoderPrefs?.({ device: encoderChoice.migratedTo });
		}
		setEncoderLine(
			`${t("exportDialog.encoderPending", { device: encoderChoice.label })} · ${
				videoCodec === "hevc" ? "H.265/HEVC" : "H.264"
			}`,
		);
		// The webcam background effect is applied by the compositor from the scene,
		// so the clip list needs no pre-rendering pass.
		const exportClips = clips;

		const sceneJson = JSON.stringify(sceneDesc);
		const outDims = tierOutputDims(quality);
		if (exportClips.length === 0) {
			throw new Error(t("exportDialog.nothingToExport"));
		}
		job.started = true;
		const stats =
			format === "gif"
				? await exportGifNative(
						exportClips,
						pickedPath,
						sceneJson,
						{
							...gifOutputDims(gifSize),
							fps: gifFrameRate,
							// 0 = infinite, the historical GIF default; 1 = play once.
							loopCount: gifLoop ? 0 : 1,
						},
						job.id,
					)
				: await exportMultiNative(
						exportClips,
						pickedPath,
						sceneJson,
						{
							width: outDims?.width,
							height: outDims?.height,
							fps,
							// The format the user chose. Asking for HEVC and silently getting
							// H.264 is the one outcome this must never produce, so the native
							// side fails instead of falling back.
							codec: videoCodec === "hevc" ? "h265" : "h264",
							bitrate: outDims?.bitrate,
							encoderDevice,
						},
						// The dialog is not the CLI: it reads no file besides the clips, so it has
						// no extra protected paths to declare.
						undefined,
						job.id,
					);
		if (activeExport.current !== job) return;
		if (format !== "gif" && exportIsSilent(document, sceneDesc))
			await removeAudioStream(pickedPath);
		if (activeExport.current !== job) return;
		// What actually ran, not what was asked for. The GIF path has no hardware encoder at
		// all, and saying so is better than leaving the line from the MP4 branch up.
		const mp4Stats = "zeroCopy" in stats ? stats : null;
		setEncoderLine(
			mp4Stats
				? `${t("exportDialog.encoderDone", {
						encoder: mp4Stats.encoder ?? "?",
						adapter: mp4Stats.adapter ?? "?",
						path: mp4Stats.zeroCopy ? t("exportDialog.zeroCopy") : t("exportDialog.systemMemory"),
					})}${mp4Stats.fallbackReason ? t("exportDialog.encoderFallback", { reason: mp4Stats.fallbackReason }) : ""}`
				: t("exportDialog.encoderGif"),
		);

		return stats;
	};

	const plan = useMemo(
		() => (batch ? planBatch(batch, timing.total, format) : null),
		[batch, timing.total, format],
	);
	const invalidBatch = plan?.ranges.some((range) => !range) ?? false;
	const changeBatch = (rows: BatchRow[] | null) => {
		setBatch(rows);
		setBatchStatus(null);
		setPhase("idle");
		setError(null);
		setSavedPath(null);
	};

	const handleStart = async () => {
		if (invalidBatch || (range && !slice)) return;
		if (!original || !document || activeExport.current || phase === "configuring") return;
		const generation = ++pickerGeneration.current;
		if (!primaryAsset) {
			setError(t("exportDialog.addVideoBeforeExporting"));
			setPhase("error");
			return;
		}
		setPhase("configuring");
		setError(null);
		setProgress(null);
		setSavedPath(null);
		setCancelPending(false);
		setStarPrompt(null);
		setBatchStatus(null);
		const saved: string[] = [];
		let index = 0;
		const status = (state: BatchStatus["state"]) => {
			if (batch) setBatchStatus({ index, state, paths: [...saved] });
		};
		const stopped = () => {
			status("stopped");
			setPhase("idle");
			setProgress(null);
			setError(null);
		};
		try {
			let paths: string[];
			if (batch) {
				const picked = await window.electronAPI.pickBatchExportPaths(
					batch.map((row) => row.name),
					format,
				);
				if (generation !== pickerGeneration.current) return;
				if (!picked) {
					setPhase("idle");
					return;
				}
				if (picked.length !== batch.length) throw new Error(t("exportDialog.exportFailed"));
				paths = picked;
			} else {
				const safeName = (document.project.title || "OpenScreen")
					.replace(/[^a-z0-9-_]+/gi, "_")
					.replace(/^_+|_+$/g, "")
					.slice(0, 60);
				const suggested = `${safeName || "export"}${range ? "-clip" : ""}.${format}`;
				const picker = await window.electronAPI?.pickExportSavePath?.(suggested);
				if (generation !== pickerGeneration.current) return;
				if (!picker?.path) {
					setPhase("idle");
					return;
				}
				paths = [picker.path];
			}

			// Keep one immutable edit snapshot and run one native encoder at a time.
			// Each clip has a fresh cancellation handle, subscription and scene.
			let videoDuration = 0;
			let wallSeconds = 0;
			for (const pickedPath of paths) {
				const job: ActiveExport = {
					id: crypto.randomUUID(),
					cancelRequested: false,
					started: false,
				};
				activeExport.current = job;
				status("running");
				setPhase("rendering");
				setProgress(null);
				setEncoderLine(null);
				try {
					const interval = plan ? plan.ranges[index] : range;
					const part = batch ? interval && partialExportDocument(original, interval) : document;
					if (!part) throw new Error(t("partial.invalid"));
					if (index === 0) await prepareClickSound(document).catch(() => undefined);
					if (activeExport.current !== job) return;
					if (job.cancelRequested) return stopped();
					const stats = await renderOne(part, interval, pickedPath, job);
					if (activeExport.current !== job) return;
					if (!stats) return stopped();
					saved.push(pickedPath);
					videoDuration += stats.videoDurationS;
					wallSeconds += stats.wallS;
					// Publishing can win a race with cancellation. Keep that file, but
					// never start the next job after a request to stop the queue.
					if (job.cancelRequested && saved.length < paths.length) return stopped();
					index++;
				} finally {
					job.unsubscribe?.();
					if (activeExport.current === job) {
						activeExport.current = null;
						setCancelPending(false);
					}
				}
			}
			const pickedPath = saved[saved.length - 1];
			status("done");
			setSavedPath(pickedPath);
			setPhase("done");
			// Reported after the export succeeded, so a cancelled or failed run never counts.
			// Main owns the whole decision; a failure here simply means no ask, which is the
			// safe direction for something that may only ever happen once.
			void window.electronAPI
				?.starPromptExportFinished?.()
				.then((result) => {
					// The same generation guard the save picker uses: a close or a newer export
					// invalidates this answer, and an IPC round trip is long enough for either to
					// have happened. Without it a late "yes" lands on a dialog that has moved on.
					if (generation !== pickerGeneration.current) return;
					if (result?.offer) setStarPrompt({ store: result.store });
				})
				.catch((err) => console.warn("[export] star prompt check failed:", err));

			toast.success(
				batch
					? t("batch.saved", { saved: saved.length, files: paths.length })
					: t("exportDialog.exportedVideo"),
				{
					description: `${pickedPath} · ${formatHms(videoDuration)} ${t("exportDialog.exportedVideoOf")} ${formatHms(wallSeconds)}`,
					action: {
						label: t("exportDialog.showInFolder"),
						onClick: () => revealExportedFile(pickedPath),
					},
				},
			);
		} catch (err) {
			if (generation !== pickerGeneration.current) return;
			if (err instanceof NativeBridgeRequestError && err.code === "CANCELLED") return stopped();
			const message = exportErrorMessage(err instanceof Error ? err.message : String(err), t);
			status("failed");
			setError(message);
			setPhase("error");
			toast.error(t("exportDialog.exportFailed"), { description: message });
		}
	};

	const isBusy = phase === "rendering" || phase === "writing" || phase === "configuring";
	const pct = progress?.percentage ?? 0;
	// Only the presets that write different files, each showing the size it writes; the one
	// picked is whichever writes the same file as `gifSize`. Unknown source: every preset, unsized.
	const gifSource = tierOutputDims("source");
	const gifChoices = gifSource
		? gifSizeChoices(gifSource)
		: (Object.keys(GIF_SIZE_PRESETS) as GifSizePreset[]).map((preset) => ({
				preset,
				dims: null,
			}));
	const gifPicked = gifSource
		? gifChoices.find(({ dims }) => {
				const picked = gifPresetDims(gifSize, gifSource);
				return dims?.width === picked.width && dims.height === picked.height;
			})
		: gifChoices.find((c) => c.preset === gifSize);
	const gifSizeLabel = gifPicked
		? `${GIF_SIZE_PRESETS[gifPicked.preset].label}${gifPicked.dims ? ` (${gifPicked.dims.width} × ${gifPicked.dims.height})` : ""}`
		: GIF_SIZE_PRESETS[gifSize].label;

	return (
		<ModalShell
			open={open}
			onClose={handleClose}
			title={t("exportDialog.title")}
			subtitle={t("exportDialog.subtitle")}
			footer={
				<>
					{plan && (
						<BatchSummary
							plan={plan}
							onChange={changeBatch}
							status={batchStatus}
							reveal={revealExportedFile}
							percent={pct}
							stopping={cancelPending}
						/>
					)}
					<div
						style={{
							display: "flex",
							justifyContent: "flex-end",
							gap: 8,
							paddingTop: 12,
							borderTop: "1px solid var(--border-soft)",
						}}
					>
						<button
							type="button"
							className={`${styles.btn} ${styles.btnSecondary}`}
							onClick={handleCancel}
							disabled={isBusy && !(phase === "rendering" && !cancelPending)}
							aria-busy={cancelPending}
						>
							{cancelPending && <Loader2 size={14} className="animate-spin" />}
							{phase === "done" ? t("exportDialog.close") : t("exportDialog.cancel")}
						</button>
						<button
							type="button"
							className={`${styles.btn} ${styles.btnPrimary}`}
							onClick={handleStart}
							disabled={isBusy || !document || invalidBatch || (!!range && !slice)}
						>
							{isBusy ? (
								<>
									<Loader2 size={14} className="animate-spin" />
									{phase === "rendering"
										? t("exportDialog.rendering")
										: phase === "writing"
											? t("exportDialog.saving")
											: t("exportDialog.starting")}
								</>
							) : (
								<>
									<Download size={14} />
									{format === "gif" ? t("exportDialog.exportGif") : t("exportDialog.exportMp4")}
								</>
							)}
						</button>
					</div>
				</>
			}
		>
			<div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
				{!isBusy && <StorageControls />}
				{timing.total > 0 && original && (
					<fieldset disabled={isBusy} className="flex min-w-0 flex-col gap-2 text-xs">
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={!!batch}
								onChange={(event) => {
									if (!event.target.checked) return changeBatch(null);
									if (portion) return changeBatch([batchRow(portion.start, portion.end)]);
									const rows = clipExportIntervals(original).map(({ start, end }) =>
										batchRow(String(start), String(end)),
									);
									if (rows.length) changeBatch(rows);
								}}
							/>
							{t("batch.label")}
						</label>
						{plan && (
							<BatchExport
								key={original.project.id}
								document={original}
								plan={plan}
								total={timing.total}
								onChange={changeBatch}
								status={batchStatus}
							/>
						)}
					</fieldset>
				)}
				{!batch && timing.total > 0 && (
					<fieldset disabled={isBusy} className="flex flex-wrap items-center gap-2 text-xs">
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={!!portion}
								onChange={(e) =>
									setPortion(
										e.target.checked
											? { start: "0", end: String(Number(timing.total.toFixed(7))) }
											: null,
									)
								}
							/>
							{t("partial.label")}
						</label>
						{timing.selected && (
							<button
								type="button"
								className="rounded-md border border-white/20 px-2 py-1"
								onClick={() => {
									if (timing.selected)
										setPortion({
											start: String(Number(timing.selected.start.toFixed(7))),
											end: String(Number(timing.selected.end.toFixed(7))),
										});
								}}
							>
								{t("partial.selected")}
							</button>
						)}
						<span className="ml-auto tabular-nums">
							{(range && slice ? range.end - range.start : timing.total).toFixed(2)} s
						</span>
						{portion && (
							<div className="flex w-full flex-wrap gap-3">
								{(["start", "end"] as const).map((key) => (
									<label key={key}>
										{key === "start" ? t("partial.start") : t("partial.end")}{" "}
										<input
											type="number"
											className="w-28 rounded-md border border-white/20 bg-transparent px-2 py-1"
											step="any"
											min={0}
											max={timing.total}
											value={portion[key]}
											onChange={(e) => setPortion({ ...portion, [key]: e.target.value })}
										/>
									</label>
								))}
								{!slice && (
									<span role="alert" className="text-red-400">
										{t("partial.invalid")}
									</span>
								)}
							</div>
						)}
					</fieldset>
				)}
				<div
					style={{
						display: "grid",
						gridTemplateColumns: "1fr 1fr",
						gap: 8,
					}}
				>
					<FormatToggle
						active={format === "mp4"}
						label={ts("exportFormat.mp4")}
						icon={<FileVideo size={18} />}
						onClick={() => {
							if (batch && format !== "mp4") changeBatch(batch);
							setFormat("mp4");
						}}
						disabled={isBusy}
					/>
					<FormatToggle
						active={format === "gif"}
						label={ts("exportFormat.gif")}
						icon={<Download size={18} />}
						onClick={() => {
							if (batch && format !== "gif") changeBatch(batch);
							setFormat("gif");
						}}
						disabled={isBusy}
					/>
				</div>

				{format === "mp4" ? (
					<section>
						<div className={styles.groupLabel}>{t("exportDialog.quality")}</div>
						<div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
							{QUALITY_OPTIONS.map((q) => (
								<button
									type="button"
									key={q.value}
									disabled={isBusy}
									onClick={() => setQuality(q.value)}
									style={{
										display: "flex",
										flexDirection: "column",
										gap: 2,
										padding: "10px 12px",
										...choiceStyle(quality === q.value),
										color: "var(--fg-2)",
										cursor: "pointer",
										font: "500 13px/1 var(--font-body)",
									}}
								>
									<span style={{ color: "var(--fg)", fontWeight: 600 }}>{ts(q.labelKey)}</span>
									{(() => {
										const dims = tierOutputDims(q.value);
										if (!dims) return null;
										// Downscale badge removed everywhere — restated what picking a lower
										// tier already means, not actionable. The upscale badge asks whether
										// the clip has to be STRETCHED to fill this frame (`wouldUpscale`),
										// which is a contain-fit question: a short-side compare read the
										// letterbox rows a non-16:9 source gets in a 16:9 project as if they
										// were stretched pixels, and flagged "1080p" on the very frame
										// "Source" produced unflagged. No "Source" special case any more —
										// its frame is the source's long side at the project ratio, so its
										// contain scale is never above 1 and the general test covers it.
										const isUpscale = smallestSource !== null && wouldUpscale(dims, smallestSource);
										return (
											<span
												style={{
													font: "500 12px var(--font-body)",
													fontVariantNumeric: "tabular-nums",
													color: isUpscale ? "var(--warn)" : "var(--muted)",
												}}
											>
												{dims.width} × {dims.height}
												{isUpscale ? ` · ${t("exportDialog.qualityUpscaleWarning")}` : ""}
											</span>
										);
									})()}
								</button>
							))}
						</div>
						<div style={{ marginTop: 12 }}>
							<div className={styles.groupLabel}>{t("exportDialog.frameRate")}</div>
							<div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
								{MP4_FRAME_RATES.map((r) => (
									<button
										type="button"
										key={r}
										disabled={isBusy}
										onClick={() => setFps(r)}
										style={segStyle(fps === r)}
									>
										{r}
									</button>
								))}
							</div>
						</div>
					</section>
				) : (
					<section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
						<div>
							<div className={styles.groupLabel}>{t("exportDialog.frameRate")}</div>
							<div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
								{GIF_FRAME_RATES.map((r) => (
									<button
										type="button"
										key={r.value}
										disabled={isBusy}
										onClick={() => setGifFrameRate(r.value)}
										style={segStyle(gifFrameRate === r.value)}
									>
										{r.value} FPS
									</button>
								))}
							</div>
						</div>
						<div>
							<div className={styles.groupLabel}>{t("exportDialog.size")}</div>
							<div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 6 }}>
								{gifChoices.map((choice) => {
									const active = choice === gifPicked;
									return (
										<button
											type="button"
											key={choice.preset}
											disabled={isBusy}
											onClick={() => setGifSize(choice.preset)}
											style={{
												...segStyle(active),
												display: "flex",
												flexDirection: "column",
												alignItems: "flex-start",
												gap: 4,
											}}
										>
											<span>{GIF_SIZE_PRESETS[choice.preset].label}</span>
											{choice.dims ? (
												<span style={{ font: "500 12px var(--font-body)", color: "var(--muted)" }}>
													{choice.dims.width} × {choice.dims.height}
												</span>
											) : null}
										</button>
									);
								})}
							</div>
						</div>
						<div className={styles.paneRow} style={{ margin: 0 }}>
							<span className={styles.label}>{t("exportDialog.loopGif")}</span>
							<Toggle
								checked={gifLoop}
								ariaLabel={t("exportDialog.loopGif")}
								disabled={isBusy}
								onChange={setGifLoop}
							/>
						</div>
						<div
							style={{
								font: "500 12px/1.4 var(--font-body)",
								fontVariantNumeric: "tabular-nums",
								color: "var(--muted)",
							}}
						>
							{gifFrameRate} FPS · {gifSizeLabel} ·{" "}
							{gifLoop ? t("exportDialog.loopOn") : t("exportDialog.loopOff")}
						</div>
					</section>
				)}

				<ProgressBlock
					format={format}
					phase={phase}
					progress={progress}
					error={error}
					pct={pct}
					savedPath={savedPath}
					starPrompt={starPrompt}
					encoderLine={encoderLine}
					onAnswerStarPrompt={() => {
						// Starring and declining are the same answer here: the ask is over. Cleared
						// locally first so the block goes away on the click, not on the round trip.
						setStarPrompt(null);
						void window.electronAPI
							?.dismissStarPrompt?.()
							.catch((err) => console.warn("[export] could not record the star answer:", err));
					}}
				/>

				{cpuCompositor && phase !== "done" && (
					// Placed next to the export button, not in a toast: it has to land while
					// the user is still deciding. A CPU export renders every effect correctly
					// but takes minutes rather than seconds, and an unexplained ten-minute
					// wait reads as a hang.
					<p
						data-testid="export-cpu-warning"
						// Amber as a tint, not as the text colour: --warn text is ~2:1 on the light theme.
						style={{
							margin: "0 0 4px",
							padding: "10px 12px",
							borderRadius: 10,
							background: "var(--warn-soft)",
							fontSize: "0.8125rem",
							lineHeight: 1.4,
							color: "var(--fg-2)",
						}}
					>
						{t("cpuCompositor.exportWarning")}
					</p>
				)}
			</div>
		</ModalShell>
	);
}

function FormatToggle({
	active,
	label,
	icon,
	onClick,
	disabled,
}: {
	active: boolean;
	label: string;
	icon: React.ReactNode;
	onClick: () => void;
	disabled?: boolean;
}) {
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={onClick}
			style={{
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				gap: 8,
				padding: "12px 16px",
				...choiceStyle(active),
				// Selection is conveyed by border + tinted background (like the quality
				// cards below), not by swapping text color -- `--accent-on` is meant
				// for text on a SOLID accent fill, and paired with a near-transparent
				// tint it read as near-invisible dark-on-dark text.
				color: "var(--fg)",
				cursor: "pointer",
				font: "600 14px/1 var(--font-body)",
			}}
		>
			{icon}
			{label}
		</button>
	);
}

function ProgressBlock({
	format,
	phase,
	progress,
	error,
	pct,
	savedPath,
	starPrompt,
	onAnswerStarPrompt,
	encoderLine,
}: {
	format: ExportFormat;
	phase: Phase;
	progress: ExportProgress | null;
	error: string | null;
	pct: number;
	savedPath: string | null;
	starPrompt: { store: boolean } | null;
	onAnswerStarPrompt: () => void;
	/** Which device/encoder is doing the work, as reported by the pipeline — shown while it
	 *  runs and after it finishes, because "I picked the NVIDIA card" and "NVIDIA encoded this
	 *  file" are different claims and only the second one can be checked. */
	encoderLine?: string | null;
}) {
	const t = useScopedT("editor");
	// Same string as the permanent app-menu entry and the native Help menu. It lives in `common`
	// rather than in the orphaned `settings.support` block because the main process only bundles
	// `common` and `dialogs`, and one label split across two namespaces is one label that drifts.
	const tCommon = useScopedT("common");
	// Nothing to say before an export: the format is the first control on screen and
	// already picked. The old "Pick a format and press Export to start" plate was written
	// for the UI that hid the format toggle under Advanced, and stayed up through the save
	// picker where it was simply false.
	if (phase === "idle" || phase === "configuring") return null;
	if (phase === "done") {
		return (
			<div
				style={{
					padding: "16px",
					border: "1px solid var(--brand)",
					borderRadius: 12,
					background: "var(--success-soft)",
					color: "var(--fg-2)",
					font: "500 12px var(--font-body)",
					display: "flex",
					flexDirection: "column",
					alignItems: "flex-start",
					gap: 12,
				}}
			>
				<div>
					{t("exportDialog.savedTo")}{" "}
					<span style={{ fontFamily: "var(--font-mono)" }}>{savedPath}</span>
				</div>
				{savedPath ? (
					<button
						type="button"
						data-testid="export-show-in-folder"
						className={`${styles.btn} ${styles.btnSecondary}`}
						onClick={() => revealExportedFile(savedPath)}
					>
						<FolderOpen size={14} />
						{t("exportDialog.showInFolder")}
					</button>
				) : null}
				{starPrompt ? (
					<div className={styles.starPrompt} data-testid="export-star-prompt">
						<span className={styles.starPromptText}>{t("exportDialog.starPrompt")}</span>
						<div className={styles.starPromptActions}>
							<button
								type="button"
								data-testid="export-star-prompt-star"
								className={`${styles.btn} ${styles.btnSecondary}`}
								onClick={() => {
									openRepoPage();
									onAnswerStarPrompt();
								}}
							>
								<Star size={14} />
								{tCommon("actions.starOnGithub")}
							</button>
							{starPrompt.store ? (
								// Deliberately NOT an answer: rating on the Store and starring the repo
								// are different favours, and dismissing on the first would quietly cost
								// the user the second.
								<button
									type="button"
									data-testid="export-star-prompt-store"
									className={`${styles.btn} ${styles.btnSecondary}`}
									onClick={() => {
										void window.electronAPI
											?.openStoreReview?.()
											.catch((err) => console.warn("[export] could not open the Store:", err));
									}}
								>
									{t("exportDialog.rateOnStore")}
								</button>
							) : null}
							<button
								type="button"
								data-testid="export-star-prompt-no"
								className={styles.starPromptDecline}
								onClick={onAnswerStarPrompt}
							>
								{t("exportDialog.starPromptNoThanks")}
							</button>
						</div>
					</div>
				) : null}
			</div>
		);
	}
	if (phase === "error") {
		return (
			<div
				style={{
					padding: "16px",
					border: "1px solid var(--danger)",
					borderRadius: 12,
					background: "var(--danger-soft)",
					color: "var(--danger)",
					font: "500 12px var(--font-body)",
				}}
			>
				{error ?? t("exportDialog.exportFailedGeneric")}
			</div>
		);
	}
	const current = progress?.currentFrame ?? 0;
	const total = progress?.totalFrames ?? 0;
	const eta = progress?.estimatedTimeRemaining ?? 0;
	return (
		<div
			style={{
				padding: "12px 14px",
				borderRadius: 12,
				background: "color-mix(in oklab, var(--fg) 5%, transparent)",
				display: "flex",
				flexDirection: "column",
				gap: 8,
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
				}}
			>
				<span style={{ font: "500 13px var(--font-body)", color: "var(--fg-2)" }}>
					{phase === "writing"
						? t("exportDialog.writingFile")
						: format === "gif"
							? t("exportDialog.renderingGif")
							: t("exportDialog.renderingFrames")}
				</span>
				<span
					style={{
						font: "600 13px/1 var(--font-body)",
						fontVariantNumeric: "tabular-nums",
						color: "var(--fg)",
					}}
				>
					{Math.round(pct)}%
				</span>
			</div>
			<div
				style={{
					position: "relative",
					height: 8,
					background: "var(--surface-3)",
					borderRadius: 999,
					overflow: "hidden",
				}}
			>
				<div
					style={{
						position: "absolute",
						inset: 0,
						width: `${Math.max(0, Math.min(100, pct))}%`,
						background: "var(--brand)",
						transition: "width 200ms var(--ease)",
					}}
				/>
			</div>
			<div
				style={{
					font: "400 12px/1.4 var(--font-body)",
					fontVariantNumeric: "tabular-nums",
					color: "var(--muted)",
				}}
			>
				{total > 0
					? t("exportDialog.framesEta", { current, total, eta: Math.max(0, Math.round(eta)) })
					: t("exportDialog.preparingEncoder")}
			</div>
			{encoderLine ? (
				<div
					style={{
						font: "400 12px/1.4 var(--font-body)",
						color: "var(--muted)",
						wordBreak: "break-word",
					}}
				>
					{encoderLine}
				</div>
			) : null}
		</div>
	);
}

/** The one selected look, shared by every choice in this dialog: accent border + accent-soft
 *  fill when picked, a soft fill otherwise. The segments used to go solid mint while the cards
 *  above them were tinted — two ways of saying "selected" on one screen. */
function choiceStyle(active: boolean): React.CSSProperties {
	return {
		border: `1px solid ${active ? "var(--accent)" : "transparent"}`,
		borderRadius: 10,
		background: active ? "var(--accent-soft)" : "color-mix(in oklab, var(--fg) 5%, transparent)",
	};
}

function segStyle(active: boolean): React.CSSProperties {
	return {
		padding: "10px 12px",
		...choiceStyle(active),
		color: active ? "var(--fg)" : "var(--fg-2)",
		cursor: "pointer",
		font: `${active ? 600 : 500} 13px/1 var(--font-body)`,
		fontVariantNumeric: "tabular-nums",
	};
}
