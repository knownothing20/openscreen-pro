import { Check, X } from "lucide-react";
import { memo, useEffect, useRef } from "react";
import { useAudioLevelMeter } from "../../hooks/useAudioLevelMeter";
import type { CameraDevice } from "../../hooks/useCameraDevices";
import { useCameraPreviewStream } from "../../hooks/useCameraPreviewStream";
import type { MicrophoneDevice } from "../../hooks/useMicrophoneDevices";
import { WEBCAM_QUALITY_IDS, type WebcamQualityId } from "../../hooks/webcamCaptureTarget";
import { MARKER_TOAST_OPACITY_LEVELS } from "../../lib/markerToast";
import { Tooltip } from "../ui/tooltip";
import styles from "./LaunchWindow.module.css";

const LEVEL_SEGMENTS = 12;
const LEVEL_SEGMENT_KEYS = Array.from({ length: LEVEL_SEGMENTS }, (_, i) => `segment-${i}`);

export interface HudDeviceSettingsLabels {
	title: string;
	close: string;
	microphone: string;
	camera: string;
	micLevel: string;
	micHint: string;
	noMicrophones: string;
	searching: string;
	noCameras: string;
	cameraUnavailable: string;
	preview: string;
	previewUnavailable: string;
	about: string;
	checkForUpdates: string;
	checkingForUpdates: string;
	cameraQuality: string;
	cameraQualityOptions: Record<WebcamQualityId, string>;
	/** The HUD's transient notices ("Marker added") — how much they intrude on what the
	 *  user is recording. `noticeOpacityOptions` is aligned with
	 *  `MARKER_TOAST_OPACITY_LEVELS`, most opaque first. */
	noticeOpacity: string;
	noticeOpacityOptions: string[];
	/** Post-recording behaviour: minimal mode asks save-or-edit instead of opening the editor. */
	afterRecording: string;
	afterRecordingEdit: string;
	afterRecordingAsk: string;
	minimalModeHint: string;
	/** Recording start behaviour: instant mode skips the picker and the 3-2-1 countdown. */
	recordStart: string;
	recordStartStandard: string;
	recordStartInstant: string;
	instantRecordHint: string;
}

/** Segmented input-level bar, driven by the live analyser. */
const LevelMeter = memo(function LevelMeter({ level }: { level: number }) {
	const lit = Math.round((Math.min(100, Math.max(0, level)) / 100) * LEVEL_SEGMENTS);
	return (
		<div className={styles.levelMeter} role="meter" aria-valuenow={Math.round(level)}>
			{LEVEL_SEGMENT_KEYS.map((key, index) => (
				<span
					key={key}
					className={`${styles.levelSegment} ${index < lit ? styles.levelSegmentOn : ""}`}
				/>
			))}
		</div>
	);
});

function CameraPreview({
	stream,
	error,
	unavailableLabel,
}: {
	stream: MediaStream | null;
	error: string | null;
	unavailableLabel: string;
}) {
	const videoRef = useRef<HTMLVideoElement | null>(null);

	useEffect(() => {
		const video = videoRef.current;
		if (!video) return;
		video.srcObject = stream;
		return () => {
			video.srcObject = null;
		};
	}, [stream]);

	if (error || !stream) {
		return (
			<div className={styles.cameraPreview}>
				<span className={styles.cameraPreviewFallback}>{error ? unavailableLabel : ""}</span>
			</div>
		);
	}

	// No <track>: this is a live self-view with no audio and nothing to caption.
	return <video ref={videoRef} className={styles.cameraPreview} autoPlay muted playsInline />;
}

/**
 * Device selection *and* verification in one place.
 *
 * Picking a device here never turns anything on: the HUD's mic and camera
 * buttons are plain on/off toggles that use whatever is selected here, which is
 * what separates "choose my hardware" from "start capturing it". While this
 * panel is open it holds its own preview stream and analyser so the user can
 * confirm the device actually works before recording — those are torn down with
 * the panel and are entirely separate from the recorder's capture streams.
 */
export const HudDeviceSettings = memo(function HudDeviceSettings({
	showMicrophone,
	micDevices,
	cameraDevices,
	activeMicId,
	activeCameraId,
	cameraLoading,
	cameraError,
	labels,
	versionLabel,
	canCheckForUpdates,
	checkingForUpdates,
	cameraQuality,
	onSelectCameraQuality,
	noticeOpacity,
	onSelectNoticeOpacity,
	minimalMode,
	onSelectMinimalMode,
	instantRecord,
	onSelectInstantRecord,
	stopAfter = 0,
	onSetStopAfter,
	timerLabel,
	timerDisabled,
	onSelectMic,
	onSelectCamera,
	onCheckForUpdates,
	onClose,
	panelRef,
}: {
	/** False where a take cannot record the microphone (see `canRecordMicrophone`). */
	showMicrophone: boolean;
	micDevices: MicrophoneDevice[];
	cameraDevices: CameraDevice[];
	activeMicId: string | undefined;
	activeCameraId: string | undefined;
	cameraLoading: boolean;
	cameraError: string | null;
	labels: HudDeviceSettingsLabels;
	/** Already interpolated ("Version 1.9.6"), or null while the main process has not
	 *  answered — the About block stays out rather than reading "Version undefined". */
	versionLabel: string | null;
	canCheckForUpdates: boolean;
	checkingForUpdates: boolean;
	cameraQuality: WebcamQualityId;
	onSelectCameraQuality: (quality: WebcamQualityId) => void;
	/** Current notice opacity (0.2–1), one of `MARKER_TOAST_OPACITY_LEVELS`. */
	noticeOpacity: number;
	onSelectNoticeOpacity: (value: number) => void;
	/** When true, a finished recording asks save-or-edit instead of opening the editor. */
	minimalMode: boolean;
	onSelectMinimalMode: (minimalMode: boolean) => void;
	/** When true, pressing Record starts right away without the picker or countdown. */
	instantRecord: boolean;
	onSelectInstantRecord: (instantRecord: boolean) => void;
	stopAfter?: number;
	onSetStopAfter?: (seconds: number) => void;
	timerLabel?: string;
	timerDisabled?: boolean;
	onSelectMic: (device: MicrophoneDevice) => void;
	onSelectCamera: (device: CameraDevice) => void;
	onCheckForUpdates: () => void;
	onClose: () => void;
	panelRef: (el: HTMLDivElement | null) => void;
}) {
	// Only reach for hardware that is actually there — otherwise opening the panel
	// on a machine with no webcam fires a getUserMedia that can only fail.
	const hasCamera = cameraDevices.length > 0 && !cameraError && !cameraLoading;
	const { level } = useAudioLevelMeter({
		enabled: showMicrophone && micDevices.length > 0,
		deviceId: activeMicId && activeMicId !== "default" ? activeMicId : undefined,
	});
	const { stream, error: previewError } = useCameraPreviewStream({
		enabled: hasCamera,
		deviceId: activeCameraId,
	});

	return (
		<div
			ref={panelRef}
			data-hud-interactive="true"
			data-testid="hud-device-settings"
			role="dialog"
			aria-label={labels.title}
			className={`${styles.hudModal} ${styles.hudScrollbar} animate-mic-panel-in ${styles.electronNoDrag}`}
		>
			<div className={styles.hudModalHeader}>
				<span className={styles.hudModalTitle}>{labels.title}</span>
				{/* Beside the X, not above it: the panel is the tallest thing the window reserves
				    room for, so there may be little left over its header. */}
				<Tooltip content={labels.close} side="left">
					<button
						type="button"
						aria-label={labels.close}
						onClick={onClose}
						className={styles.hudModalClose}
					>
						<X size={16} />
					</button>
				</Tooltip>
			</div>

			{onSetStopAfter && (
				<fieldset className="flex flex-col gap-1 px-1 pb-2" disabled={timerDisabled}>
					<legend className={styles.hudMenuSectionLabel}>{timerLabel}</legend>
					<div className="flex items-center gap-1.5 text-sm tabular-nums">
						{[3600, 60, 1].map((unit, i) => {
							const value = Math.floor(stopAfter / unit) % (i === 0 ? 24 : 60);
							const max = i === 0 ? 23 : 59;
							return (
								<label className="flex items-center gap-1" key={unit}>
									<input
										aria-label={timerLabel + " " + ["HH", "MM", "SS"][i]}
										type="number"
										min={0}
										max={max}
										value={value || ""}
										placeholder="00"
										className="w-14 rounded-md border border-white/15 bg-black/25 p-1.5 text-center text-white"
										onChange={(e) =>
											onSetStopAfter(
												stopAfter +
													(Math.min(max, Math.max(0, Math.floor(Number(e.target.value) || 0))) -
														value) *
														unit,
											)
										}
									/>
									{i < 2 ? ":" : ""}
								</label>
							);
						})}
						<button
							type="button"
							className="ml-auto rounded-md px-2 py-1 text-[#34d399] hover:bg-white/10"
							onClick={() => onSetStopAfter(0)}
						>
							↺
						</button>
					</div>
				</fieldset>
			)}
			{/* Recording start behaviour, first because it is the setting a new user
			    is most likely to look for: instant mode is "start recording what I
			    am looking at right now" — no source picker, no 3-2-1. */}
			<div className={styles.hudMenuSectionLabel}>{labels.recordStart}</div>
			<button
				type="button"
				role="menuitemradio"
				aria-checked={!instantRecord}
				data-testid="record-start-standard"
				onClick={() => onSelectInstantRecord(false)}
				className={`${styles.languageMenuItem} ${!instantRecord ? styles.languageMenuItemActive : ""}`}
			>
				<span className="truncate">{labels.recordStartStandard}</span>
				{!instantRecord ? <Check size={11} className="text-white/85" /> : null}
			</button>
			<button
				type="button"
				role="menuitemradio"
				aria-checked={instantRecord}
				data-testid="record-start-instant"
				onClick={() => onSelectInstantRecord(true)}
				className={`${styles.languageMenuItem} ${instantRecord ? styles.languageMenuItemActive : ""}`}
			>
				<span className="truncate">{labels.recordStartInstant}</span>
				{instantRecord ? <Check size={11} className="text-white/85" /> : null}
			</button>
			<div className={styles.hudModalHint}>{labels.instantRecordHint}</div>

			{showMicrophone ? (
				<>
					<div className={styles.hudMenuSectionLabel}>{labels.microphone}</div>
					{micDevices.length === 0 ? (
						<div className={styles.hudModalEmpty}>{labels.noMicrophones}</div>
					) : (
						micDevices.map((device) => {
							const isActive = device.deviceId === activeMicId;
							return (
								<button
									key={device.deviceId}
									type="button"
									role="menuitemradio"
									aria-checked={isActive}
									onClick={() => onSelectMic(device)}
									className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
								>
									<span className="truncate">{device.label}</span>
									{isActive ? <Check size={14} className="text-white/85" /> : null}
								</button>
							);
						})
					)}
					<div className={styles.hudModalMeterRow}>
						<span className={styles.hudModalMeterLabel}>{labels.micLevel}</span>
						<LevelMeter level={level} />
					</div>
					<div className={styles.hudModalHint}>{labels.micHint}</div>
				</>
			) : null}

			<div className={styles.hudMenuSectionLabel}>{labels.camera}</div>
			{cameraLoading ? (
				<div className={styles.hudModalEmpty}>{labels.searching}</div>
			) : cameraError ? (
				<div className={styles.hudModalEmpty}>{labels.cameraUnavailable}</div>
			) : cameraDevices.length === 0 ? (
				<div className={styles.hudModalEmpty}>{labels.noCameras}</div>
			) : (
				cameraDevices.map((device) => {
					const isActive = device.deviceId === activeCameraId;
					return (
						<button
							key={device.deviceId}
							type="button"
							role="menuitemradio"
							aria-checked={isActive}
							onClick={() => onSelectCamera(device)}
							className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
						>
							<span className="truncate">{device.label}</span>
							{isActive ? <Check size={14} className="text-white/85" /> : null}
						</button>
					);
				})
			)}
			{hasCamera ? (
				<>
					{/* Below the device list, because it qualifies the camera picked
					    above. Hidden with no camera present -- a resolution control
					    over "No camera found" cannot do anything. */}
					<div className={styles.hudModalMeterRow}>
						<span className={styles.hudModalMeterLabel}>{labels.cameraQuality}</span>
					</div>
					{WEBCAM_QUALITY_IDS.map((quality) => {
						const isActive = quality === cameraQuality;
						return (
							<button
								key={quality}
								type="button"
								role="menuitemradio"
								aria-checked={isActive}
								data-testid={`camera-quality-${quality}`}
								onClick={() => onSelectCameraQuality(quality)}
								className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
							>
								<span className="truncate">{labels.cameraQualityOptions[quality]}</span>
								{isActive ? <Check size={11} className="text-white/85" /> : null}
							</button>
						);
					})}
					<div className={styles.hudModalMeterRow}>
						<span className={styles.hudModalMeterLabel}>{labels.preview}</span>
					</div>
					<CameraPreview
						stream={stream}
						error={previewError}
						unavailableLabel={labels.previewUnavailable}
					/>
				</>
			) : null}

			{/* Post-recording behaviour. The editor is the heaviest renderer the app has, so
			    minimal mode keeps a quick take from ever starting it: the finished recording
			    opens a native save-or-edit dialog instead, and "save" returns to the tray. */}
			<div className={styles.hudMenuSectionLabel}>{labels.afterRecording}</div>
			<button
				type="button"
				role="menuitemradio"
				aria-checked={!minimalMode}
				data-testid="after-recording-editor"
				onClick={() => onSelectMinimalMode(false)}
				className={`${styles.languageMenuItem} ${!minimalMode ? styles.languageMenuItemActive : ""}`}
			>
				<span className="truncate">{labels.afterRecordingEdit}</span>
				{!minimalMode ? <Check size={11} className="text-white/85" /> : null}
			</button>
			<button
				type="button"
				role="menuitemradio"
				aria-checked={minimalMode}
				data-testid="after-recording-minimal"
				onClick={() => onSelectMinimalMode(true)}
				className={`${styles.languageMenuItem} ${minimalMode ? styles.languageMenuItemActive : ""}`}
			>
				<span className="truncate">{labels.afterRecordingAsk}</span>
				{minimalMode ? <Check size={11} className="text-white/85" /> : null}
			</button>
			<div className={styles.hudModalHint}>{labels.minimalModeHint}</div>

			{/* The HUD has no other settings surface, and an app the user cannot ask "which
			    version am I running?" is an app whose bug reports arrive without one. The
			    update button is absent — not disabled — where a package manager owns the
			    update; see electron/install-channel.ts. */}
			{versionLabel ? (
				<>
					{/* The HUD's own transient notices. Last of the working blocks and above About,
			    because it is the only setting here that is not about a device — the notices
			    sit over whatever is being recorded, so how solid they are is a recording
			    decision, and this is the only settings surface the HUD has. */}
					<div className={styles.hudMenuSectionLabel}>{labels.noticeOpacity}</div>
					{MARKER_TOAST_OPACITY_LEVELS.map((level, index) => {
						const isActive = Math.abs(level - noticeOpacity) < 0.01;
						return (
							<button
								key={level}
								type="button"
								role="menuitemradio"
								aria-checked={isActive}
								data-testid={`notice-opacity-${level}`}
								onClick={() => onSelectNoticeOpacity(level)}
								className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
							>
								<span className="truncate">{labels.noticeOpacityOptions[index]}</span>
								{isActive ? <Check size={11} className="text-white/85" /> : null}
							</button>
						);
					})}
					<div className={styles.hudMenuSectionLabel}>{labels.about}</div>
					<div className={styles.hudModalAboutRow}>
						<span className={styles.hudModalVersion}>{versionLabel}</span>
						{canCheckForUpdates ? (
							<button
								type="button"
								data-testid="hud-check-for-updates"
								onClick={onCheckForUpdates}
								disabled={checkingForUpdates}
								className={styles.hudModalAboutAction}
							>
								{checkingForUpdates ? labels.checkingForUpdates : labels.checkForUpdates}
							</button>
						) : null}
					</div>
				</>
			) : null}
		</div>
	);
});
