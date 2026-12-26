import {
	DEFAULT_EDITOR_LAYOUT_SETTINGS,
	DEFAULT_EXPORT_SETTINGS,
} from "@/components/video-editor/editorDefaults";
import type { ExportFormat, ExportQuality } from "@/lib/exporter";
import { type AspectRatio, isAspectRatio } from "@/utils/aspectRatioUtils";

const PREFS_KEY = "openscreen_user_preferences";

/**
 * Stored preferences schema version. Version 1 records were written before
 * `minimalMode` / `instantRecord` were on by default, so an old saved `false`
 * there is the old default, not a deliberate choice — the first load upgrades
 * it to `true`. Later toggles are saved with the current version and win.
 */
const PREFS_VERSION = 2;

export interface UserPreferences {
	/** Default padding % */
	padding: number;
	/** Default aspect ratio */
	aspectRatio: AspectRatio;
	/** Default export quality */
	exportQuality: ExportQuality;
	/** Default export format */
	exportFormat: ExportFormat;
	/** Folder used for the most recent successful export, if any */
	exportFolder: string | null;
	/** Folder of the most recently opened project, if any */
	projectFolder: string | null;
	/** Recording HUD control layout */
	trayLayout: "horizontal" | "vertical";
	/** Force the Windows native recorder to use the software H.264 encoder */
	preferSoftwareEncoder: boolean;
	/** Stop showing the notice that recording fell back to software encoding */
	hideSoftwareEncoderFallbackNotice: boolean;
	/**
	 * Minimal mode: after a recording is saved, ask with a lightweight native dialog
	 * whether to just keep the file (reveal it and return to the tray) or open the
	 * editor — instead of always spawning the editor window. On by default; the
	 * editor-directly flow stays available from the HUD's settings panel.
	 */
	minimalMode: boolean;
	/**
	 * Instant recording: one click on Record starts right away — no source picker
	 * (the current source is used, or the primary display when none is selected) and
	 * no 3-2-1 countdown overlay. On by default; the standard flow stays available
	 * from the HUD's settings panel.
	 */
	instantRecord: boolean;
	/** Stored schema version, used to migrate old default values once. */
	prefsVersion: number;
	/**
	 * Transcribe media in the background as soon as it lands in a project. The first run
	 * downloads the Whisper model from huggingface.co, so turning this off is what keeps
	 * the app off the network for a user who never asks for a transcript (issue #1419).
	 */
	autoTranscribe: boolean;
}

export const DEFAULT_PREFS: UserPreferences = {
	padding: DEFAULT_EDITOR_LAYOUT_SETTINGS.padding,
	aspectRatio: DEFAULT_EDITOR_LAYOUT_SETTINGS.aspectRatio,
	exportQuality: DEFAULT_EXPORT_SETTINGS.quality,
	exportFormat: DEFAULT_EXPORT_SETTINGS.format,
	exportFolder: null,
	projectFolder: null,
	trayLayout: "horizontal",
	preferSoftwareEncoder: false,
	hideSoftwareEncoderFallbackNotice: false,
	minimalMode: true,
	instantRecord: true,
	prefsVersion: PREFS_VERSION,
	autoTranscribe: true,
};

/** Parses stored preferences without throwing on malformed JSON. */
function safeJsonParse(text: string | null): Record<string, unknown> | null {
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/** Run once at HUD startup, outside React render. Keep unrelated fields intact. */
export function migrateRecordingPreferences(): void {
	try {
		const raw = safeJsonParse(localStorage.getItem(PREFS_KEY));
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
		if (typeof raw.prefsVersion === "number" && raw.prefsVersion >= PREFS_VERSION) return;
		localStorage.setItem(
			PREFS_KEY,
			JSON.stringify({
				...raw,
				minimalMode: true,
				instantRecord: true,
				prefsVersion: PREFS_VERSION,
			}),
		);
	} catch {
		// Read-only storage still uses the migrated values in memory.
	}
}

/** Load preferences from localStorage, falling back to defaults for missing or invalid fields. */
export function loadUserPreferences(): UserPreferences {
	let raw: Record<string, unknown> | null = null;
	try {
		raw = safeJsonParse(localStorage.getItem(PREFS_KEY));
	} catch {
		return { ...DEFAULT_PREFS };
	}
	if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
	const storedVersion = typeof raw.prefsVersion === "number" ? raw.prefsVersion : 1;
	const legacy = storedVersion < PREFS_VERSION;

	return {
		padding:
			typeof raw.padding === "number" &&
			Number.isFinite(raw.padding) &&
			raw.padding >= 0 &&
			raw.padding <= 100
				? raw.padding
				: DEFAULT_PREFS.padding,
		aspectRatio: isAspectRatio(raw.aspectRatio) ? raw.aspectRatio : DEFAULT_PREFS.aspectRatio,
		exportQuality:
			raw.exportQuality === "medium" ||
			raw.exportQuality === "good" ||
			raw.exportQuality === "source"
				? (raw.exportQuality as ExportQuality)
				: DEFAULT_PREFS.exportQuality,
		exportFormat:
			raw.exportFormat === "gif" || raw.exportFormat === "mp4"
				? (raw.exportFormat as ExportFormat)
				: DEFAULT_PREFS.exportFormat,
		exportFolder:
			typeof raw.exportFolder === "string" && raw.exportFolder.length > 0
				? raw.exportFolder
				: DEFAULT_PREFS.exportFolder,
		projectFolder:
			typeof raw.projectFolder === "string" && raw.projectFolder.length > 0
				? raw.projectFolder
				: DEFAULT_PREFS.projectFolder,
		trayLayout:
			raw.trayLayout === "horizontal" || raw.trayLayout === "vertical"
				? raw.trayLayout
				: DEFAULT_PREFS.trayLayout,
		preferSoftwareEncoder:
			typeof raw.preferSoftwareEncoder === "boolean"
				? raw.preferSoftwareEncoder
				: DEFAULT_PREFS.preferSoftwareEncoder,
		hideSoftwareEncoderFallbackNotice:
			typeof raw.hideSoftwareEncoderFallbackNotice === "boolean"
				? raw.hideSoftwareEncoderFallbackNotice
				: DEFAULT_PREFS.hideSoftwareEncoderFallbackNotice,
		minimalMode: legacy
			? true
			: typeof raw.minimalMode === "boolean"
				? raw.minimalMode
				: DEFAULT_PREFS.minimalMode,
		instantRecord: legacy
			? true
			: typeof raw.instantRecord === "boolean"
				? raw.instantRecord
				: DEFAULT_PREFS.instantRecord,
		prefsVersion: PREFS_VERSION,
		autoTranscribe:
			typeof raw.autoTranscribe === "boolean" ? raw.autoTranscribe : DEFAULT_PREFS.autoTranscribe,
	};
}

/**
 * Parent directory of a saved file path. Handles both POSIX and Windows
 * separators since the path comes from the OS save dialog. Root dirs keep their
 * trailing separator so the result stays a valid directory ("/video.mp4" -> "/",
 * "C:\\video.mp4" -> "C:\\"). Returns null if no separator is found.
 */
export function parentDirectoryOf(filePath: string): string | null {
	const lastSep = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
	if (lastSep < 0) return null;

	// POSIX root, e.g. "/video.mp4" -> "/"
	if (lastSep === 0) return filePath[0];

	// Windows drive root, e.g. "C:\\video.mp4" -> "C:\\"
	if (lastSep === 2 && /^[A-Za-z]:[/\\]/.test(filePath)) {
		return filePath.slice(0, lastSep + 1);
	}

	return filePath.slice(0, lastSep);
}

/** Remembered export folder as `string | undefined`, for IPC handlers that treat absence as "use the default". */
export function getExportFolder(): string | undefined {
	return loadUserPreferences().exportFolder ?? undefined;
}

/** Remembered open-project folder as `string | undefined`, for IPC handlers that treat absence as "use the default". */
export function getProjectFolder(): string | undefined {
	return loadUserPreferences().projectFolder ?? undefined;
}

/** Persist preferences to localStorage; only the provided fields are updated. */
export function saveUserPreferences(partial: Partial<UserPreferences>): void {
	const current = loadUserPreferences();
	const merged = { ...current, ...partial };
	try {
		localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
	} catch {
		// localStorage may be unavailable (e.g. private browsing, quota exceeded)
	}
}
