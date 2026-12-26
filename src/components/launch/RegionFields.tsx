import { useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { editRect, type FrameSize, fitSize, grips, type Ratio, ratios } from "@/lib/preciseRegion";
import type { RegionRect } from "@/lib/regionSource";
import styles from "./RegionSelector.module.css";

export function RegionGrips() {
	return (
		<>
			{grips.map((dir) => (
				<span
					key={dir}
					data-grip={dir}
					className={styles.grip}
					style={{
						left: dir.includes("w") ? "0%" : dir.includes("e") ? "100%" : "50%",
						top: dir.includes("n") ? "0%" : dir.includes("s") ? "100%" : "50%",
						cursor: `${dir}-resize`,
					}}
				/>
			))}
		</>
	);
}
export function RegionFields({
	rect,
	frame,
	ratio,
	step,
	setRect,
	setRatio,
}: {
	rect: RegionRect;
	frame: FrameSize;
	ratio: Ratio;
	step: number;
	setRect: (rect: RegionRect) => void;
	setRatio: (ratio: Ratio) => void;
}) {
	const t = useScopedT("launch");
	const [draft, setDraft] = useState<{ key: keyof RegionRect; value: string } | null>(null);
	return (
		<div className={styles.fields}>
			{(["x", "y", "width", "height"] as const).map((key) => {
				const commit = () => {
					if (draft?.key === key && draft.value.trim())
						setRect(editRect(rect, key, Number(draft.value), frame, ratio, step));
					setDraft(null);
				};
				return (
					<label key={key}>
						{key[0].toUpperCase()}
						<input
							type="number"
							aria-label={key}
							value={draft?.key === key ? draft.value : rect[key]}
							min={key === "width" || key === "height" ? 16 : 0}
							step={key === "width" || key === "height" ? step : 1}
							onChange={(e) => setDraft({ key, value: e.target.value })}
							onBlur={commit}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									e.stopPropagation();
									e.currentTarget.blur();
								}
							}}
						/>
					</label>
				);
			})}
			<select
				aria-label={t("precise.ratio")}
				value={ratio}
				onChange={(e) => {
					const next = e.target.value as Ratio;
					const size = fitSize(rect.width, rect.height, frame, next, step);
					if (size) {
						setRatio(next);
						setRect({
							...size,
							x: Math.min(rect.x, frame.width - size.width),
							y: Math.min(rect.y, frame.height - size.height),
						});
					}
				}}
			>
				{ratios.map((item) => (
					<option
						key={item}
						value={item}
						disabled={!fitSize(frame.width, frame.height, frame, item, step)}
					>
						{item || t("precise.free")}
					</option>
				))}
			</select>
		</div>
	);
}
