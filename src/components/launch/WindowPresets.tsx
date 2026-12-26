import { useEffect, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { RegionRect } from "@/lib/regionSource";
import { layoutChanged, type WindowPreview } from "@/lib/windowRegion";
import type { PresetAction, WindowPreset } from "../../../electron/recording/windowPresets";
import styles from "./RegionSelector.module.css";

export function WindowPresets({
	frame,
	rect,
	audio,
	onLoad,
}: {
	frame: WindowPreview;
	rect: RegionRect | null;
	audio: boolean;
	onLoad: (r: RegionRect | null, sound: boolean, changed: boolean) => void;
}) {
	const t = useScopedT("launch");
	const [items, setItems] = useState<WindowPreset[]>([]);
	const [name, setName] = useState("");
	const [selected, setSelected] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(false);
	const [removing, setRemoving] = useState(false);
	const api = window.electronAPI?.windowPresets;
	useEffect(() => {
		let live = true;
		api?.({ type: "list" })
			.then((rows) => {
				if (live) setItems(rows);
			})
			.catch(() => {
				if (live) setError(true);
			});
		return () => {
			live = false;
		};
	}, [api]);
	if (!api) return null;
	async function change(action: PresetAction) {
		if (!api || busy) return;
		setBusy(true);
		setError(false);
		try {
			setItems(await api(action));
			setSelected(action.type === "save" ? action.preset.name : "");
			setName("");
			setRemoving(false);
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}
	const mismatch = items.some(
		(p) => p.name === selected && (p.width !== frame.width || p.height !== frame.height),
	);
	const valid =
		/^[\p{L}\p{N} _().-]{1,48}$/u.test(name.trim()) && !items.some((p) => p.name === name.trim());
	return (
		<div>
			<div className="flex gap-2 items-center text-xs">
				<select
					aria-label={t("precise.presets")}
					className={styles.preset + " min-w-0 flex-1"}
					value={selected}
					disabled={busy}
					onChange={(e) => {
						setRemoving(false);
						setSelected(e.target.value);
						const p = items.find((v) => v.name === e.target.value);
						if (p) {
							if (p.width === frame.width && p.height === frame.height)
								onLoad(p.rect, p.audio, layoutChanged(p.layout, frame.layout));
							else onLoad(null, false, false);
						}
					}}
				>
					<option value="">{t("precise.presets")}</option>
					{items.map((p) => (
						<option key={p.name} value={p.name}>
							{p.name} · {p.width}×{p.height}
						</option>
					))}
				</select>
				{selected && (
					<button
						type="button"
						className="text-red-300"
						disabled={busy}
						onClick={() =>
							removing ? void change({ type: "remove", name: selected }) : setRemoving(true)
						}
					>
						{removing ? t("precise.confirmRemove") : t("precise.remove")}
					</button>
				)}
				<input
					className={styles.preset + " w-36"}
					maxLength={48}
					placeholder={t("precise.name")}
					aria-label={t("precise.name")}
					value={name}
					onChange={(e) => {
						setRemoving(false);
						setName(e.target.value);
					}}
				/>
				<button
					type="button"
					className="text-emerald-300 disabled:opacity-40"
					disabled={!rect || !valid || busy}
					onClick={() =>
						rect &&
						void change({
							type: "save",
							preset: { name: name.trim(), width: frame.width, height: frame.height, rect, audio },
						})
					}
				>
					{t("precise.save")}
				</button>
			</div>
			{mismatch && !rect && (
				<span role="status" className="text-xs text-amber-300">
					{t("precise.mismatch")}
				</span>
			)}
			{(error || (!!name && !valid)) && (
				<span role="alert" className="text-xs text-amber-300">
					{t("precise.presetError")}
				</span>
			)}
		</div>
	);
}
