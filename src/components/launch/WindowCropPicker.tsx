import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { type Drag, dragRegion, type Grip, type Ratio } from "@/lib/preciseRegion";
import { MIN_REGION_SIZE, type RegionRect } from "@/lib/regionSource";
import { type WindowPreview, windowRegionId } from "@/lib/windowRegion";
import { Button } from "../ui/button";
import { RegionFields, RegionGrips } from "./RegionFields";
import styles from "./SourceSelector.module.css";
import { WindowPresets } from "./WindowPresets";

export function WindowCropPicker({ frame, cancel }: { frame: WindowPreview; cancel: () => void }) {
	const t = useScopedT("launch");
	const td = useScopedT("dialogs");
	const start = useRef<Drag | null>(null);
	const [ratio, setRatio] = useState<Ratio>("");
	const [rect, setRect] = useState<RegionRect | null>(null);
	const [changed, setChanged] = useState(false);
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [audio, setAudio] = useState(false);
	const valid = !!rect && rect.width >= MIN_REGION_SIZE && rect.height >= MIN_REGION_SIZE;
	const submit = useCallback(
		async (acknowledged = false) => {
			if ((changed && !acknowledged) || !valid || busy || failed || start.current) return;
			setBusy(true);
			try {
				if (!(await window.electronAPI.selectWindowRegion?.(windowRegionId(frame, rect, audio))))
					setFailed(true);
			} catch {
				setFailed(true);
			} finally {
				setBusy(false);
			}
		},
		[audio, busy, failed, frame, rect, valid, changed],
	);
	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !busy) {
				e.preventDefault();
				cancel();
			} else if (
				e.key === "Enter" &&
				!(e.target instanceof HTMLElement && e.target.closest("button,input,select"))
			) {
				e.preventDefault();
				void submit();
			}
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [busy, cancel, submit]);
	const at = (e: React.PointerEvent<HTMLDivElement>) => {
		const bounds = e.currentTarget.getBoundingClientRect();
		return {
			x: Math.max(
				0,
				Math.min(frame.width, ((e.clientX - bounds.left) * frame.width) / bounds.width),
			),
			y: Math.max(
				0,
				Math.min(frame.height, ((e.clientY - bounds.top) * frame.height) / bounds.height),
			),
		};
	};
	const update = (e: React.PointerEvent<HTMLDivElement>) => {
		if (start.current) setRect(dragRegion(start.current, at(e), frame, ratio, 2));
	};
	return (
		<div className={styles.glassContainer + " flex h-screen flex-col gap-2 p-4 text-white"}>
			<div className="flex items-center justify-between gap-3">
				<h2 className="text-sm font-semibold">{t("sourceSelector.windowCrop")}</h2>
				<span className="text-xs text-zinc-400 tabular-nums">
					{frame.width} × {frame.height} px
				</span>
			</div>
			<div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-xl bg-black/70">
				<div
					className="relative touch-none select-none cursor-crosshair"
					style={{ width: "fit-content", height: "fit-content" }}
					onPointerDown={(e) => {
						if (busy || e.button !== 0) return;
						e.currentTarget.setPointerCapture(e.pointerId);
						const grip = ((e.target as HTMLElement).dataset.grip ?? "draw") as Grip;
						start.current = { anchor: at(e), grip, initial: rect };
						if (grip === "draw") {
							setRect(null);
							setChanged(false);
						}
					}}
					onPointerMove={update}
					onPointerUp={(e) => {
						update(e);
						start.current = null;
					}}
					onPointerCancel={() => {
						setRect(start.current?.initial ?? null);
						start.current = null;
					}}
				>
					<img
						src={frame.image}
						alt={t("sourceSelector.windowCrop")}
						draggable={false}
						className="block pointer-events-none"
						style={{
							width: "auto",
							height: "auto",
							maxHeight: "calc(100vh - 254px)",
							maxWidth: "calc(100vw - 50px)",
						}}
					/>
					{rect && (
						<div
							data-grip="move"
							className="cursor-move absolute border-2 border-emerald-400"
							style={{
								boxShadow: "0 0 0 3000px rgb(0 0 0 / 58%)",
								left: (rect.x / frame.width) * 100 + "%",
								top: (rect.y / frame.height) * 100 + "%",
								width: (rect.width / frame.width) * 100 + "%",
								height: (rect.height / frame.height) * 100 + "%",
							}}
						>
							<RegionGrips />
						</div>
					)}
				</div>
			</div>
			<WindowPresets
				frame={frame}
				rect={rect}
				audio={audio}
				onLoad={(box, sound, warning) => {
					setChanged(warning);
					setRect(box);
					setAudio(sound);
					setRatio("");
				}}
			/>
			{rect && (
				<RegionFields
					rect={rect}
					frame={frame}
					step={2}
					setRect={setRect}
					ratio={ratio}
					setRatio={setRatio}
				/>
			)}
			<p
				className={changed || failed ? "text-xs text-amber-300" : "text-xs text-zinc-300"}
				role={changed || failed ? "alert" : "status"}
			>
				{failed
					? td("windowChanged")
					: changed
						? t("precise.changed")
						: t("sourceSelector.windowHint")}
			</p>
			<label className="flex items-center gap-2 text-xs">
				<input
					type="checkbox"
					checked={audio}
					disabled={busy}
					onChange={(e) => setAudio(e.target.checked)}
					className="accent-emerald-400"
				/>
				{t("sourceSelector.windowAudio")}
			</label>
			<div className="flex items-center gap-2">
				<span className="mr-auto text-sm tabular-nums text-emerald-300">
					{rect ? rect.width + " × " + rect.height + " px" : "—"}
				</span>
				<Button variant="ghost" disabled={busy} onClick={cancel}>
					{t("regionSelector.cancel")}
				</Button>
				<Button
					className="bg-emerald-400 text-black hover:bg-emerald-300"
					disabled={!valid || busy || failed}
					onClick={() => void submit(true)}
				>
					{changed ? t("precise.proceed") : t("regionSelector.confirm")}
				</Button>
			</div>
		</div>
	);
}
