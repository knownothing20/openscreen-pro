import { useEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { MIN_REGION_SIZE, type RegionRect } from "@/lib/regionSource";
import { cropFromPreview, type WindowPreview, windowRegionId } from "@/lib/windowRegion";
import { Button } from "../ui/button";
import styles from "./SourceSelector.module.css";

export function WindowCropPicker({ frame, cancel }: { frame: WindowPreview; cancel: () => void }) {
	const t = useScopedT("launch");
	const td = useScopedT("dialogs");
	const start = useRef<number[] | null>(null);
	const [rect, setRect] = useState<RegionRect | null>(null);
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [audio, setAudio] = useState(false);
	const valid = !!rect && rect.width >= MIN_REGION_SIZE && rect.height >= MIN_REGION_SIZE;
	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !busy) {
				e.preventDefault();
				cancel();
			}
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [cancel, busy]);
	const submit = async () => {
		if (!valid || busy) return;
		setBusy(true);
		try {
			if (!(await window.electronAPI.selectWindowRegion?.(windowRegionId(frame, rect, audio))))
				setFailed(true);
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	};
	const update = (e: React.PointerEvent<HTMLImageElement>) => {
		if (start.current)
			setRect(
				cropFromPreview(frame, e.currentTarget.getBoundingClientRect(), start.current, [
					e.clientX,
					e.clientY,
				]),
			);
	};
	return (
		<div className={styles.glassContainer + " flex h-screen flex-col gap-3 p-4 text-white"}>
			<div className="flex items-center justify-between gap-3">
				<h2 className="text-sm font-semibold">{t("sourceSelector.windowCrop")}</h2>
				<span className="text-xs text-zinc-400 tabular-nums">
					{frame.width} × {frame.height} px
				</span>
			</div>
			<div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-xl bg-black/70">
				<div
					className="relative overflow-hidden"
					style={{ width: "fit-content", height: "fit-content" }}
				>
					<img
						src={frame.image}
						alt={t("sourceSelector.windowCrop")}
						draggable={false}
						className="block cursor-crosshair touch-none select-none"
						style={{
							width: "auto",
							height: "auto",
							maxHeight: "calc(100vh - 192px)",
							maxWidth: "calc(100vw - 36px)",
						}}
						onPointerDown={(e) => {
							if (busy || e.button !== 0) return;
							e.currentTarget.setPointerCapture(e.pointerId);
							start.current = [e.clientX, e.clientY];
							setRect(null);
						}}
						onPointerMove={update}
						onPointerUp={(e) => {
							update(e);
							start.current = null;
						}}
						onPointerCancel={() => {
							start.current = null;
							setRect(null);
						}}
					/>
					{rect && (
						<div
							className="pointer-events-none absolute border-2 border-emerald-400"
							style={{
								boxShadow: "0 0 0 3000px rgb(0 0 0 / 58%)",
								left: (rect.x / frame.width) * 100 + "%",
								top: (rect.y / frame.height) * 100 + "%",
								width: (rect.width / frame.width) * 100 + "%",
								height: (rect.height / frame.height) * 100 + "%",
							}}
						/>
					)}
				</div>
			</div>
			<p className="text-xs text-zinc-300" role="status">
				{failed ? td("windowChanged") : t("sourceSelector.windowHint")}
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
					onClick={() => void submit()}
				>
					{t("regionSelector.confirm")}
				</Button>
			</div>
		</div>
	);
}
