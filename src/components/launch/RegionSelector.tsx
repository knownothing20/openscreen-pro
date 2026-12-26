import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { type Drag, dragRegion, type Grip, type Ratio } from "@/lib/preciseRegion";
import { MIN_REGION_SIZE } from "@/lib/regionSource";
import { RegionFields, RegionGrips } from "./RegionFields";
import styles from "./RegionSelector.module.css";

interface SelectionRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

function isInside(rect: SelectionRect, x: number, y: number) {
	return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** A single monitor's viewport. The main process owns its origin and DPI. */
export function RegionSelector() {
	const t = useScopedT("launch");
	const td = useScopedT("dialogs");
	const [invalid, setInvalid] = useState(false);
	const [selection, setSelection] = useState<SelectionRect | null>(null);
	const [dragging, setDragging] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const anchorRef = useRef<Drag | null>(null);
	const [ratio, setRatio] = useState<Ratio>("");

	const hasValidSelection =
		selection !== null && selection.width >= MIN_REGION_SIZE && selection.height >= MIN_REGION_SIZE;

	const cancel = useCallback(() => {
		window.close();
	}, []);

	const confirm = useCallback(async () => {
		if (!selection || selection.width < MIN_REGION_SIZE || selection.height < MIN_REGION_SIZE) {
			return;
		}
		if (submitting || dragging) return;
		setSubmitting(true);
		try {
			const result = await window.electronAPI?.confirmRegionSelection?.({
				x: Math.round(selection.x),
				y: Math.round(selection.y),
				width: Math.round(selection.width),
				height: Math.round(selection.height),
			});
			if (!result?.success) {
				setInvalid(true);
				setSubmitting(false);
			}
		} catch (error) {
			console.error("Failed to confirm the region selection:", error);
			setInvalid(true);
			setSubmitting(false);
		}
	}, [selection, submitting, dragging]);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				cancel();
			} else if (
				event.key === "Enter" &&
				!(event.target instanceof HTMLElement && event.target.closest("button,select,input"))
			) {
				event.preventDefault();
				void confirm();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [cancel, confirm]);

	useEffect(() => {
		if (!dragging) return;
		const handleMove = (event: MouseEvent) => {
			const anchor = anchorRef.current;
			if (!anchor) return;
			setSelection(
				dragRegion(
					anchor,
					{ x: event.clientX, y: event.clientY },
					{ width: window.innerWidth, height: window.innerHeight },
					ratio,
					1,
				),
			);
		};
		const handleUp = (event: MouseEvent) => {
			const anchor = anchorRef.current;
			anchorRef.current = null;
			setDragging(false);
			if (!anchor) return;
			if (
				event.clientX < 0 ||
				event.clientY < 0 ||
				event.clientX > window.innerWidth ||
				event.clientY > window.innerHeight
			) {
				setInvalid(true);
				setSelection(null);
				return;
			}
			const rect = dragRegion(
				anchor,
				{ x: event.clientX, y: event.clientY },
				{ width: window.innerWidth, height: window.innerHeight },
				ratio,
				1,
			);
			if (!rect || rect.width < MIN_REGION_SIZE || rect.height < MIN_REGION_SIZE) {
				setSelection(null);
				return;
			}
			setSelection(rect);
		};
		window.addEventListener("mousemove", handleMove);
		window.addEventListener("mouseup", handleUp);
		return () => {
			window.removeEventListener("mousemove", handleMove);
			window.removeEventListener("mouseup", handleUp);
		};
	}, [dragging, ratio]);

	const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
		if (event.button !== 0 || submitting) return;
		const grip = (event.target as HTMLElement).dataset.grip as Grip | undefined;
		const inside = selection && isInside(selection, event.clientX, event.clientY);
		setInvalid(false);
		anchorRef.current = {
			anchor: { x: event.clientX, y: event.clientY },
			initial: selection,
			grip: grip ?? (inside ? "move" : "draw"),
		};
		setDragging(true);
		if (!grip && !inside) setSelection(null);
	};

	const showSelection = selection !== null && selection.width > 0 && selection.height > 0;
	const actionBarTop = selection
		? Math.min(
				selection.y + selection.height + 12,
				window.innerHeight - (window.innerWidth < 680 ? 114 : 62),
			)
		: 0;
	const actionBarLeft = selection ? Math.max(8, Math.min(selection.x, window.innerWidth - 660)) : 0;

	return (
		<div
			className={styles.overlay}
			data-testid="region-selector"
			onMouseDown={handleMouseDown}
			onDoubleClick={() => {
				if (hasValidSelection) void confirm();
			}}
		>
			{showSelection && selection ? (
				<div
					className={styles.selection}
					style={{
						left: selection.x,
						top: selection.y,
						width: selection.width,
						height: selection.height,
					}}
				>
					<RegionGrips />
					<span className={styles.sizeTag}>
						{Math.round(selection.width)} × {Math.round(selection.height)}
					</span>
				</div>
			) : null}

			{invalid ? (
				<div role="alert" className={styles.hint}>
					{td("regionInvalid")}
				</div>
			) : !showSelection && !dragging ? (
				<div className={styles.hint}>{t("regionSelector.hint")}</div>
			) : null}

			{selection && hasValidSelection && !dragging ? (
				<div
					className={styles.actions}
					style={{ left: actionBarLeft, top: actionBarTop }}
					onMouseDown={(event) => event.stopPropagation()}
					onDoubleClick={(event) => event.stopPropagation()}
				>
					<RegionFields
						rect={selection}
						frame={{ width: window.innerWidth, height: window.innerHeight }}
						step={1}
						setRect={setSelection}
						ratio={ratio}
						setRatio={setRatio}
					/>
					<button
						type="button"
						className={styles.confirmButton}
						data-testid="region-selector-confirm"
						disabled={submitting}
						onClick={() => void confirm()}
					>
						{t("regionSelector.confirm")}
					</button>
					<button
						type="button"
						className={styles.cancelButton}
						data-testid="region-selector-cancel"
						onClick={cancel}
					>
						{t("regionSelector.cancel")}
					</button>
				</div>
			) : null}
		</div>
	);
}
