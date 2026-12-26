import { AppWindow, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { WindowPreview } from "@/lib/windowRegion";
import { Button } from "../ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import styles from "./SourceSelector.module.css";
import { WindowCropPicker } from "./WindowCropPicker";

type DesktopSource = ProcessedDesktopSource;

function validImage(url: string | null) {
	return !!url && url !== "data:," && url !== "data:image/png;base64,";
}
function labelFor(source: DesktopSource) {
	const app = source.appName;
	return app && !source.name.toLowerCase().includes(app.toLowerCase())
		? app + " · " + source.name
		: source.name;
}

export function SourceSelector() {
	const t = useScopedT("launch");
	const tc = useScopedT("common");
	const td = useScopedT("dialogs");
	const [preview, setPreview] = useState<WindowPreview | null>(null);
	const [preparing, setPreparing] = useState(false);
	const [regionFailed, setRegionFailed] = useState(false);
	const canPickRegion =
		window.electronAPI.getPlatform?.() === "win32" && !!window.electronAPI.openRegionSelector;
	const pickRegion = async () => {
		try {
			const result = await window.electronAPI.openRegionSelector?.();
			setRegionFailed(!result?.opened);
		} catch {
			setRegionFailed(true);
		}
	};
	const [tab, setTab] = useState("");
	const generation = useRef(0);
	const [sources, setSources] = useState<DesktopSource[]>([]);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const selectedSource = sources.find((row) => row.id === selectedId && !row.minimized) ?? null;
	const [restoring, setRestoring] = useState<string | null>(null);
	const [restoreError, setRestoreError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadFailed, setLoadFailed] = useState(false);

	const fetchSources = useCallback(async () => {
		const batch = ++generation.current;
		setLoading(true);
		setRestoreError(null);
		setLoadFailed(false);
		try {
			const rawSources = await window.electronAPI.getSources({
				types: ["screen", "window"],
				thumbnailSize: { width: 320, height: 180 },
				fetchWindowIcons: true,
			});
			if (batch !== generation.current) return;
			setSources(
				rawSources.map((source) => ({
					...source,
					thumbnail: validImage(source.thumbnail) ? source.thumbnail : null,
					appIcon: validImage(source.appIcon) ? source.appIcon : null,
				})),
			);
			setTab((current) => {
				if (!rawSources.length) return "";
				if (current === "windows" && rawSources.some((source) => source.id.startsWith("window:")))
					return current;
				return rawSources.some((source) => source.id.startsWith("screen:")) ? "screens" : "windows";
			});
			setRegionFailed(false);
			setSelectedId(null);
		} catch (error) {
			if (batch !== generation.current) return;
			console.error("Error loading sources:", error);
			setSources([]);
			setSelectedId(null);
			setLoadFailed(true);
		} finally {
			if (batch === generation.current) setLoading(false);
		}
	}, []);

	useEffect(() => {
		void fetchSources();
	}, [fetchSources]);

	const hasNativeWindows = sources.some((item) => typeof item.minimized === "boolean");
	// The picker can stay open while the user restores a window from the taskbar.
	// Poll only metadata, never reopen or capture a minimized window automatically.
	useEffect(() => {
		const read = window.electronAPI.pickerWindowStates;
		if (!read || !hasNativeWindows || tab !== "windows" || loading || preview || preparing) return;
		let cancelled = false,
			busy = false;
		const batch = generation.current;
		const check = async () => {
			if (cancelled || busy || document.hidden) return;
			busy = true;
			try {
				const states = await read();
				if (cancelled || batch !== generation.current) return;
				setSources((rows) => {
					let changed = false;
					const next = rows.map((item) => {
						const minimized = states[item.id];
						if (typeof minimized !== "boolean" || item.minimized === minimized) return item;
						changed = true;
						return {
							...item,
							minimized,
							thumbnail: minimized ? item.thumbnail : null,
							canRetryThumbnail: !minimized,
						};
					});
					return changed ? next : rows;
				});
				setSelectedId((id) => (id && states[id] === true ? null : id));
				setRestoreError((id) => (id && states[id] === false ? null : id));
			} catch {
				/* Keep the last snapshot if a probe times out. */
			} finally {
				busy = false;
			}
		};
		const timer = window.setInterval(check, 1600);
		window.addEventListener("focus", check);
		void check();
		return () => {
			cancelled = true;
			window.clearInterval(timer);
			window.removeEventListener("focus", check);
		};
	}, [hasNativeWindows, tab, loading, preview, preparing]);

	// Keep the grid interactive while missing thumbnails are recovered, at
	// most two at a time. A refresh invalidates every outstanding reply.
	const inFlight = useRef(new Set<string>());
	useEffect(() => {
		const read = window.electronAPI.pickerWindowThumbnail;
		if (tab !== "windows" || !read || loading || preview || preparing) return;
		const batch = generation.current;
		for (const source of sources) {
			if (inFlight.current.size >= 2) break;
			if (
				source.thumbnail ||
				!source.canRetryThumbnail ||
				source.minimized ||
				inFlight.current.has(source.id)
			)
				continue;
			inFlight.current.add(source.id);
			void read(source.id)
				.catch(() => null)
				.then((image) => {
					inFlight.current.delete(source.id);
					setSources((rows) =>
						rows.map((item) =>
							batch === generation.current &&
							item.id === source.id &&
							!item.minimized &&
							!item.thumbnail
								? { ...item, thumbnail: validImage(image) ? image : null, canRetryThumbnail: false }
								: item,
						),
					);
				});
		}
	}, [sources, tab, loading, preview, preparing]);
	const onImageError = (source: DesktopSource, key: "thumbnail" | "appIcon") => {
		setSources((rows) =>
			rows.map((item) =>
				item.id === source.id && item[key] === source[key] ? { ...item, [key]: null } : item,
			),
		);
	};

	const screenSources = sources.filter((s) => s.id.startsWith("screen:"));
	const windowSources = sources.filter((s) => s.id.startsWith("window:"));
	const hasNoSources = !loading && sources.length === 0;

	const handleSourceSelect = async (source: DesktopSource) => {
		if (preparing) return;
		setRestoreError(null);
		if (!source.minimized) {
			setSelectedId(source.id);
			return;
		}
		const batch = generation.current;
		setSelectedId(null);
		setPreparing(true);
		setRestoring(source.id);
		try {
			const ok = await window.electronAPI.restorePickerWindow?.(source.id);
			if (batch !== generation.current) return;
			if (!ok) {
				setRestoreError(source.id);
				return;
			}
			setSources((rows) =>
				rows.map((item) =>
					item.id === source.id
						? { ...item, minimized: false, thumbnail: null, canRetryThumbnail: true }
						: item,
				),
			);
			setSelectedId(source.id);
		} catch {
			setRestoreError(source.id);
		} finally {
			setRestoring(null);
			setPreparing(false);
		}
	};
	const handleShare = async () => {
		if (selectedSource) await window.electronAPI.selectSource(selectedSource);
	};

	if (preview) return <WindowCropPicker frame={preview} cancel={() => setPreview(null)} />;
	const canCropWindow =
		canPickRegion &&
		selectedSource?.id.startsWith("window:") &&
		!!window.electronAPI.previewWindowRegion;
	const previewWindow = async () => {
		if (preparing || !selectedSource) return;
		setPreparing(true);
		setRegionFailed(false);
		try {
			const result = await window.electronAPI.previewWindowRegion?.(selectedSource.id);
			if (result) setPreview(result);
			else setRegionFailed(true);
		} catch {
			setRegionFailed(true);
		} finally {
			setPreparing(false);
		}
	};

	if (loading) {
		return (
			<div
				className={`h-full flex items-center justify-center ${styles.glassContainer}`}
				style={{ minHeight: "100vh" }}
			>
				<div className="text-center">
					<div className="animate-spin duration-500 rounded-[50%] h-6 w-6 border-2 border-b-transparent border-[#10b981] mx-auto mb-2" />
					<p className="text-xs text-[#828c99]">{t("sourceSelector.loading")}</p>
				</div>
			</div>
		);
	}

	if (hasNoSources) {
		return (
			<div
				className={`h-full flex items-center justify-center ${styles.glassContainer}`}
				style={{ minHeight: "100vh" }}
			>
				<div className="max-w-[320px] px-6 text-center">
					<h2 className="text-sm font-semibold text-[#ffffff]">{t("sourceSelector.emptyTitle")}</h2>
					<p className="mt-2 text-xs leading-5 text-[#828c99]">
						{loadFailed
							? t("sourceSelector.loadFailedDescription")
							: t("sourceSelector.emptyDescription")}
					</p>
					<Button
						onClick={() => void fetchSources()}
						className="mt-4 h-9 rounded-[9px] bg-[#10b981] px-5 text-[13px] font-semibold text-[#08090d] transition-transform duration-150 hover:bg-[#10b981]/85 active:scale-95"
					>
						{tc("actions.reload")}
					</Button>
				</div>
			</div>
		);
	}

	const renderSourceCard = (source: DesktopSource) => {
		const isSelected = selectedSource?.id === source.id;
		const label = labelFor(source);
		const sourceKind = source.id.startsWith("screen:") ? "screen" : "window";
		return (
			<button
				key={source.id}
				type="button"
				data-testid="source-selector-card"
				data-source-kind={sourceKind}
				className={`${styles.sourceCard} ${isSelected ? styles.selected : ""} flex flex-col text-left`}
				title={label}
				disabled={preparing || (source.minimized && !window.electronAPI.restorePickerWindow)}
				aria-pressed={isSelected}
				onClick={() => {
					setRegionFailed(false);
					void handleSourceSelect(source);
				}}
			>
				<div className={styles.thumb}>
					{source.thumbnail ? (
						<img
							src={source.thumbnail}
							alt=""
							onError={() => onImageError(source, "thumbnail")}
							className="w-full h-full object-contain"
						/>
					) : (
						<div className="flex h-full flex-col items-center justify-center gap-2 px-2 text-center text-xs text-zinc-400">
							<AppWindow size={24} aria-hidden="true" />
							{!source.minimized &&
								(source.canRetryThumbnail && window.electronAPI.pickerWindowThumbnail
									? t("sourceSelector.loading")
									: t("sourceSelector.noThumbnail"))}
						</div>
					)}
					{source.minimized && (
						<span className={styles.restoreAction}>
							{restoring === source.id
								? t("sourceSelector.loading")
								: restoreError === source.id
									? t("sourceSelector.restoreWindow")
									: t("sourceSelector.restorePreview")}
						</span>
					)}
				</div>
				<div className="flex w-full min-w-0 items-center gap-[7px] px-[11px] py-[9px]">
					{source.appIcon ? (
						<img
							src={source.appIcon}
							onError={() => onImageError(source, "appIcon")}
							alt=""
							className={styles.icon}
						/>
					) : (
						<span className={styles.iconFallback}>
							<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
								<circle cx="12" cy="12" r="10" />
							</svg>
						</span>
					)}
					<div className={`${styles.name} truncate`}>{label}</div>
				</div>
			</button>
		);
	};

	return (
		<div className={`h-screen flex flex-col ${styles.glassContainer}`}>
			<Tabs
				value={tab}
				onValueChange={(next) => {
					if (preparing) return;
					setTab(next);
					setSelectedId(null);
					setRegionFailed(false);
				}}
				className="flex-1 flex flex-col min-h-0"
			>
				<TabsList className="flex items-center gap-1.5 h-auto p-3.5 rounded-none bg-transparent border-b border-[#191d24] flex-shrink-0">
					<TabsTrigger
						value="screens"
						className="flex-1 h-10 rounded-[11px] text-[13.5px] font-medium text-[#828c99] border border-transparent transition-all data-[state=active]:bg-[#232830] data-[state=active]:border-[#333a45] data-[state=active]:text-[#ffffff] data-[state=active]:font-semibold data-[state=active]:shadow-none"
					>
						{t("sourceSelector.screens", { count: String(screenSources.length) })}
					</TabsTrigger>
					<TabsTrigger
						value="windows"
						className="flex-1 h-10 rounded-[11px] text-[13.5px] font-medium text-[#828c99] border border-transparent transition-all data-[state=active]:bg-[#232830] data-[state=active]:border-[#333a45] data-[state=active]:text-[#ffffff] data-[state=active]:font-semibold data-[state=active]:shadow-none"
					>
						{t("sourceSelector.windows", { count: String(windowSources.length) })}
					</TabsTrigger>
					<button
						type="button"
						aria-label={tc("actions.reload")}
						title={tc("actions.reload")}
						className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-40"
						disabled={preparing}
						onClick={() => void fetchSources()}
					>
						<RefreshCw size={17} aria-hidden="true" />
					</button>
				</TabsList>
				<div className="flex-1 min-h-0 px-[18px] pt-[18px] pb-1.5">
					<TabsContent value="screens" className="h-full mt-0">
						<div
							className={`grid h-full auto-rows-min grid-cols-2 gap-3.5 overflow-y-auto pr-1.5 ${styles.sourceGridScroll}`}
						>
							{screenSources.map(renderSourceCard)}
						</div>
					</TabsContent>
					<TabsContent value="windows" className="h-full mt-0">
						<div
							className={`grid h-full auto-rows-min grid-cols-2 gap-3.5 overflow-y-auto pr-1.5 ${styles.sourceGridScroll}`}
						>
							{windowSources.length === 0 && (
								<p className="col-span-2 py-10 text-center text-sm text-zinc-400">
									{t("sourceSelector.noWindows")}
								</p>
							)}
							{windowSources.map(renderSourceCard)}
						</div>
					</TabsContent>
				</div>
			</Tabs>
			<div className="flex items-center justify-between gap-2.5 border-t border-[#191d24] px-[18px] py-4">
				{canPickRegion ? (
					<Button
						data-testid="source-selector-region-button"
						variant="ghost"
						disabled={preparing}
						onClick={() => void (canCropWindow ? previewWindow() : pickRegion())}
						className="h-9 rounded-[9px] border border-[#10b981]/45 px-4 text-[13px] font-medium text-[#10b981] transition-colors duration-150 hover:bg-[#10b981]/10 hover:text-[#10b981]"
					>
						{preparing
							? "…"
							: canCropWindow
								? t("sourceSelector.windowCrop")
								: t("sourceSelector.selectRegion")}
					</Button>
				) : (
					<span />
				)}
				{regionFailed && (
					<span role="alert">{canCropWindow ? td("windowChanged") : td("regionUnavailable")}</span>
				)}
				<div className="flex gap-2.5">
					<Button
						data-testid="source-selector-cancel-button"
						variant="ghost"
						onClick={() => window.close()}
						className="h-9 rounded-[9px] border border-[#333a45] px-4 text-[13px] font-medium text-[#f5f7fa] transition-colors duration-150 hover:bg-white/[0.08] hover:text-[#f5f7fa]"
					>
						{tc("actions.cancel")}
					</Button>
					<Button
						data-testid="source-selector-share-button"
						onClick={handleShare}
						disabled={!selectedSource || preparing}
						className="h-9 rounded-[9px] bg-[#10b981] px-5 text-[13px] font-semibold text-[#08090d] transition-transform duration-150 hover:bg-[#10b981]/85 active:scale-95 disabled:bg-[#232830] disabled:border disabled:border-[#242932] disabled:text-[#565f6b] disabled:opacity-100"
					>
						{tc("actions.share")}
					</Button>
				</div>
			</div>
		</div>
	);
}
