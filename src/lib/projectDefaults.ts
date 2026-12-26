import {
	DEFAULT_SHORTCUT_OVERLAY,
	type ShortcutOverlaySettings,
} from "./ai-edition/timeline/shortcutOverlay";
import type { CursorKind } from "./cursor/cursorThemes";

/**
 * The frame drawn around the recording, a project setting like the wallpaper. "none" draws
 * nothing and renders exactly as before the setting existed.
 *
 * Two families, and the difference is not cosmetic: the window chrome is drawn FLAT in the
 * screen's own plane (shader mode 14), while the three devices are modelled in real 3D around it
 * (mode 17) — a body with thickness, a micro-chamfer and a bezel, ray-marched in the same camera
 * as the footage. Which is why the camera can move around them.
 *
 * `monitor` is labelled "Screen" in the pane: the wire value names the object, the label names
 * what a user calls it.
 */
export type RecordingFrame = "none" | "window" | "laptop" | "phone" | "monitor";

export const RECORDING_FRAMES = [
	"none",
	"window",
	"laptop",
	"phone",
	"monitor",
] as const satisfies readonly RecordingFrame[];

/**
 * The devices modelled in 3D, in menu order. They are the values that shader mode 17 draws;
 * `window` is flat.
 */
export const DEVICE_FRAMES = [
	"laptop",
	"phone",
	"monitor",
] as const satisfies readonly RecordingFrame[];

export function isRecordingFrame(value: unknown): value is RecordingFrame {
	return typeof value === "string" && (RECORDING_FRAMES as readonly string[]).includes(value);
}

/**
 * Light or dark, for EVERY frame: the window chrome and the three modelled devices alike. Light
 * is a silver body with light chrome, dark a graphite body with dark chrome.
 */
export type FrameTheme = "light" | "dark";

export const FRAME_THEMES = ["light", "dark"] as const satisfies readonly FrameTheme[];

export function isFrameTheme(value: unknown): value is FrameTheme {
	return value === "light" || value === "dark";
}

/**
 * Reads a stored `frame` value, including the two the theme used to be baked into.
 *
 * `window-light` / `window-dark` were one setting doing two jobs. They are split here rather
 * than by a document migration pass, so a project written by an older build opens with the same
 * frame AND the same theme without being rewritten — and a project that a newer build wrote
 * still opens, frameless, instead of failing.
 *
 * Returns `null` for a value this build does not know, which the caller reads as "no frame".
 */
export function readRecordingFrame(
	value: unknown,
): { frame: RecordingFrame; theme?: FrameTheme } | null {
	if (value === "window-light") return { frame: "window", theme: "light" };
	if (value === "window-dark") return { frame: "window", theme: "dark" };
	return isRecordingFrame(value) ? { frame: value } : null;
}

/**
 * Where the picture-in-picture camera sits: a corner or the middle of an edge, always the
 * same distance from the border of the frame. Never a free position: a camera dropped
 * anywhere else ended up against an edge or over the middle of the screen.
 */
export const WEBCAM_ANCHORS = [
	"top-left",
	"top",
	"top-right",
	"left",
	"right",
	"bottom-left",
	"bottom",
	"bottom-right",
] as const;

export type WebcamAnchor = (typeof WEBCAM_ANCHORS)[number];

export function isWebcamAnchor(value: unknown): value is WebcamAnchor {
	return (WEBCAM_ANCHORS as readonly unknown[]).includes(value);
}

/** The anchor grid, row by row. The middle cell is no place for a camera. */
export const WEBCAM_ANCHOR_GRID = [
	["top-left", "top", "top-right"],
	["left", null, "right"],
	["bottom-left", "bottom", "bottom-right"],
] as const satisfies readonly (readonly (WebcamAnchor | null)[])[];

/**
 * The anchor nearest a point of the frame, in fractions of it: the cell of a 3x3 grid, and
 * from the middle cell the nearer edge. What the camera snaps to when it is dragged, and what
 * a free position stored by an older build reads as.
 */
export function webcamAnchorAt(cx: number, cy: number): WebcamAnchor {
	const cell = (v: number) => (v < 1 / 3 ? 0 : v > 2 / 3 ? 2 : 1);
	let col = cell(cx);
	let row = cell(cy);
	if (col === 1 && row === 1) {
		if (Math.abs(cy - 0.5) >= Math.abs(cx - 0.5)) row = cy < 0.5 ? 0 : 2;
		else col = cx < 0.5 ? 0 : 2;
	}
	return WEBCAM_ANCHOR_GRID[row][col] ?? "bottom-right";
}

/** An anchor as the share of the free room the camera leaves it, per axis: 0, 0.5 or 1. */
export function webcamAnchorFractions(anchor: WebcamAnchor): [number, number] {
	const fx = anchor.endsWith("left") ? 0 : anchor.endsWith("right") ? 1 : 0.5;
	const fy = anchor.startsWith("top") ? 0 : anchor.startsWith("bottom") ? 1 : 0.5;
	return [fx, fy];
}

/** Reads a stored anchor, falling back to the free `{ cx, cy }` position older builds stored. */
export function readWebcamAnchor(anchor: unknown, legacyPosition: unknown): WebcamAnchor {
	if (isWebcamAnchor(anchor)) return anchor;
	const p = legacyPosition as { cx?: unknown; cy?: unknown } | null | undefined;
	if (p && typeof p.cx === "number" && typeof p.cy === "number") {
		return webcamAnchorAt(p.cx, p.cy);
	}
	return "bottom-right";
}

/**
 * The camera's proportions: a square crop, or the camera's own ("rectangle", shown as
 * "Original": a portrait camera stays portrait). Its roundness is a setting of its own,
 * `webcamRoundness`.
 */
export type WebcamMask = "rectangle" | "square";

/**
 * The camera's corner rounding, 0 square to 1 fully round, as a fraction of half the camera's
 * short side. A fraction, so the same value draws the same shape at any size and resolution;
 * at 1 a square camera is a circle. Each proportion starts at its own: a square takes more
 * rounding than a wide camera before it reads as a blob.
 */
export const DEFAULT_WEBCAM_ROUNDNESS: Record<WebcamMask, number> = { square: 0.7, rectangle: 0.4 };

/** What a stored `rectangle` or `square` drew before the roundness was a setting. */
const LEGACY_WEBCAM_ROUNDNESS = 0.3;

/**
 * The picture-in-picture camera's size, in percent of the frame's short side: the camera's
 * long side, so a 16:9 camera at 60 is 34% of a 1080p frame's height. Below 15 a face no
 * longer reads, and less still once a zoom shrinks it; older builds allowed 10, read back as 15.
 */
export const WEBCAM_SIZE_MIN = 15;
export const WEBCAM_SIZE_MAX = 60;

/**
 * Reads a stored camera shape and roundness. `circle` and `rounded` were a proportion and a
 * rounding folded into one value; they split here into the two settings, the way
 * `readRecordingFrame` splits the old window themes. A stored roundness wins; with no shape
 * stored at all, both are the factory default.
 */
export function readWebcamMask(
	shape: unknown,
	roundness: unknown,
): { shape: WebcamMask; roundness: number } {
	const proportion: WebcamMask =
		shape === "square" || shape === "circle"
			? "square"
			: shape === "rectangle" || shape === "rounded"
				? "rectangle"
				: DEFAULT_PROJECT_APPEARANCE.webcamMaskShape;
	const fromShape =
		shape === "circle"
			? 1
			: shape === "rounded"
				? 0.6
				: shape === "rectangle" || shape === "square"
					? LEGACY_WEBCAM_ROUNDNESS
					: DEFAULT_WEBCAM_ROUNDNESS[proportion];
	return {
		shape: proportion,
		roundness:
			typeof roundness === "number" && Number.isFinite(roundness)
				? Math.min(1, Math.max(0, roundness))
				: fromShape,
	};
}

/**
 * The click ripple (V2.7.2): the ring drawn under the cursor on every click.
 *
 * One switch per button, because the three are not equally interesting — a left-click is the
 * beat of a tutorial, a right-click menu often is not. Colours are stored as `#rrggbb` and
 * converted once, in `buildSceneDescription`; a per-button switch off draws nothing at all,
 * rather than a transparent quad per click.
 *
 * A project that has never written this object reads `undefined`: the scene then keeps the
 * pre-V2.7.2 rule (`clickBounce > 0` = rings, default look), so an old project's picture does
 * not change when it is opened by this build.
 */
export interface CursorRippleSettings {
	/** The master switch. Off = no ring at all, whatever the per-button switches say. */
	enabled: boolean;
	/** Ring lifetime, in ms. */
	durationMs: number;
	/** Side of the quad at the end of the animation, in output pixels. */
	sizePx: number;
	/** Peak opacity, 0..1. */
	opacity: number;
	left: CursorRippleButton;
	right: CursorRippleButton;
	middle: CursorRippleButton;
	/** The two halves of mode 4 (V2.7.2). Both on = the ring of V2.7.1. */
	dot: boolean;
	ring: boolean;
}

/** One button's ring: whether it draws, and in which colour (`#rrggbb`). */
export interface CursorRippleButton {
	enabled: boolean;
	color: string;
}

/**
 * The cursor trail (V2.7.2): the copies the compositor already painted for motion blur, opened
 * on a longer window. Off by default — a trail is a look, and an existing project must not
 * acquire one by being opened.
 */
export interface CursorTrailSettings {
	enabled: boolean;
	/** Window the copies cover, in ms. */
	lengthMs: number;
	/** Multiplier on each copy's weight, 0..1. */
	opacity: number;
	/** Scale of the last copy relative to the cursor, 0.1..1 (1 = no taper). */
	thickness: number;
}

/**
 * The halo that follows the pointer (V2.7.2): a soft disc drawn under the cursor, so the tip
 * stays sharp. Its size never reacts to clicks — it is a lamp, not an effect.
 */
export interface CursorApertureSettings {
	enabled: boolean;
	/** Radius in output pixels. */
	radiusPx: number;
	opacity: number;
	color: string;
}

export const DEFAULT_CURSOR_TRAIL: CursorTrailSettings = {
	enabled: false,
	lengthMs: 220,
	opacity: 0.5,
	thickness: 0.45,
};

export const DEFAULT_CURSOR_APERTURE: CursorApertureSettings = {
	enabled: false,
	radiusPx: 120,
	opacity: 0.25,
	color: "#59b3ff",
};

/** White / orange / blue: the colours V2.7.1 hard-coded, now the defaults a project edits. */
export const DEFAULT_CURSOR_RIPPLE: CursorRippleSettings = {
	enabled: true,
	durationMs: 450,
	sizePx: 72,
	opacity: 0.55,
	left: { enabled: true, color: "#ffffff" },
	right: { enabled: true, color: "#ff9e33" },
	middle: { enabled: true, color: "#59b3ff" },
	dot: true,
	ring: true,
};

export interface ProjectAppearanceDefaults {
	wallpaper: string;
	wallpaperMotion: "none" | "drift" | "aurora" | "waves";
	frame: RecordingFrame;
	/** Light or dark, for whichever frame is on. Inert with `frame: "none"`. */
	frameTheme: FrameTheme;
	aspectRatio: `${number}:${number}` | "auto" | "native";
	shadowIntensity: number;
	/** 0 sharp to 1, how much the wallpaper behind the recording is blurred. */
	backgroundBlur: number;
	motionBlurAmount: number;
	/** Defocus a 3D-tilted screen by its depth; inert on flat zooms. */
	depthOfField: boolean;
	borderRadius: number;
	padding: number;
	webcamLayoutPreset: import("./layoutTypes").LayoutPreset;
	/** The camera's proportions: cropped square or its own ("rectangle"). See `readWebcamMask`. */
	webcamMaskShape: WebcamMask;
	/** 0 square corners to 1 fully round. See `DEFAULT_WEBCAM_ROUNDNESS`. */
	webcamRoundness: number;
	webcamMirrored: boolean;
	webcamReactiveZoom: boolean;
	webcamSizePreset: number;
	webcamShadowIntensity: number;
	webcamAnchor: WebcamAnchor;
	webcamBackgroundMode: "none" | "transparent" | "blur" | "custom";
	webcamWallpaper: string;
	webcamBlurIntensity: number;
	cursor: {
		size: number;
		smoothing: number;
		motionBlur: number;
		clickBounce: number;
		model3d: boolean;
		asArrow: CursorKind[];
		clickImpact: boolean;
		clickSound: boolean;
		clickSoundGainDb: number;
		autoHide: boolean;
		ripple: CursorRippleSettings;
		trail: CursorTrailSettings;
		aperture: CursorApertureSettings;
		/** The shortcut cards (V2.8); off unless a project turns them on. */
		shortcutOverlay: ShortcutOverlaySettings;
	};
	cursorShow: boolean;
	cursorAutoHide: boolean;
	cursorTheme: string;
	autoFocusAll: boolean;
}

/** The factory appearance every new project starts from. */
export const DEFAULT_PROJECT_APPEARANCE: ProjectAppearanceDefaults = {
	wallpaper: "/wallpapers/wallpaper11.jpg",
	wallpaperMotion: "none",
	frame: "none",
	frameTheme: "light",
	// Auto: the frame follows the recording, its crop, the camera layout and the padding.
	// Documents from before it stored no ratio and read 16:9; the v8 upgrader pins that.
	aspectRatio: "auto",
	// 0.2 peaked at 9% opacity: a shadow nobody could see. 0.6 is 27%, the card lifts off the
	// wallpaper without a halo.
	shadowIntensity: 0.6,
	backgroundBlur: 0,
	motionBlurAmount: 0.2,
	// On: it only acts on tilted zooms, where the blur already scales with the real angle.
	depthOfField: true,
	borderRadius: 40,
	padding: 50,
	webcamLayoutPreset: "picture-in-picture",
	webcamMaskShape: "square",
	webcamRoundness: DEFAULT_WEBCAM_ROUNDNESS.square,
	webcamMirrored: false,
	webcamReactiveZoom: true,
	webcamSizePreset: 40,
	webcamShadowIntensity: 0.6,
	webcamAnchor: "bottom-right",
	webcamBackgroundMode: "none",
	webcamWallpaper: "/wallpapers/wallpaper11.jpg",
	webcamBlurIntensity: 0.5,
	cursor: {
		// 3.6 draws a 98 px arrow in a 1080p export, about five times the system one: the cursor
		// effects are part of the product, and a smaller arrow plays them down. 6 reaches 164 px.
		size: 3.6,
		// About 95 ms of spring lag: 0.67 trailed the pointer by 190 ms, 150 px on a quick click.
		smoothing: 0.3,
		motionBlur: 0.35,
		// A light tap: 2.5 squashed the arrow to 40% and threw it to 140% in 260 ms on every click.
		clickBounce: 1,
		model3d: false,
		// The arrow and the hand, the two cursors a viewer follows; every other one is drawn as the
		// arrow until picked (`CURSOR_KINDS`). A test holds this to every kind but the hand.
		asArrow: ["text", "grab", "resize", "busy", "crosshair", "not-allowed", "help", "up-arrow"],
		clickImpact: false,
		clickSound: false,
		clickSoundGainDb: 0,
		autoHide: false,
		// The same numbers V2.7.1 hard-coded, so a project that never edits them renders the
		// identical ring: 450 ms, 72 px, 0.55, white / orange / blue.
		ripple: DEFAULT_CURSOR_RIPPLE,
		// Both off: a trail and a halo are looks, and an existing project must not acquire one.
		trail: DEFAULT_CURSOR_TRAIL,
		aperture: DEFAULT_CURSOR_APERTURE,
		shortcutOverlay: DEFAULT_SHORTCUT_OVERLAY,
	},
	cursorShow: true,
	cursorAutoHide: false,
	cursorTheme: "default",
	autoFocusAll: false,
};

/**
 * The range of every number a project stores for its look and its speed regions, in stored
 * units. One table, and everything that takes such a value in reads it: `getEditorSettings`
 * clamps a stored value into it, a style preset is clamped by it, the AI agent is held to it, and
 * the sliders offer exactly these ranges. A bound that lived only in a slider was one the agent,
 * a preset or a hand-edited project went straight past.
 *
 * Import-free on purpose, like the rest of this module: the main process reads it too.
 */
export const SETTING_BOUNDS = {
	shadowIntensity: [0, 1],
	webcamShadowIntensity: [0, 1],
	backgroundBlur: [0, 1],
	motionBlurAmount: [0, 1],
	// `ROUNDNESS_SLIDER_MAX_PX` (src/native/paramUnits.ts); a test holds the two together.
	borderRadius: [0, 64],
	padding: [0, 100],
	webcamSizePreset: [WEBCAM_SIZE_MIN, WEBCAM_SIZE_MAX],
	webcamRoundness: [0, 1],
	webcamBlurIntensity: [0, 1],
	// 1.5 is the floor: nothing smaller reads in a demo. At 6 the arrow is 164 px tall in a
	// 1080p export, eight times the system one.
	cursorSize: [1.5, 6],
	cursorSmoothing: [0, 1],
	cursorMotionBlur: [0, 1],
	// Past about 4.2 the arrow shrank to nothing on every click.
	cursorClickBounce: [0, 2],
	// The click ripple (V2.7.2), in stored units: ms, output pixels, 0..1. 80 ms is the shortest
	// ring that still reads as a ring; 2000 ms is longer than any tutorial beat.
	rippleDuration: [80, 2000],
	rippleSize: [16, 240],
	rippleOpacity: [0, 1],
	// The trail (V2.7.2): 40 ms is the shortest that reads as a trail rather than a smear.
	// The taper floor is 0.1 — below it the tail copies are sub-pixel and simply vanish.
	trailLength: [40, 800],
	trailOpacity: [0, 1],
	trailThickness: [0.1, 1],
	// The halo (V2.7.2): 24 px is barely wider than the cursor; 400 px covers a 1080p fifth.
	apertureRadius: [24, 400],
	apertureOpacity: [0, 1],
	// The click sound's level in dB. The bundled hits are cut to a 0.7 peak, which the export's
	// −1.5 dBFS limiter already reaches by about +1.6: measured, +6 dB came out only 1.6 dB
	// louder. So 0 is the top, and the slider only turns them down.
	cursorClickSoundGainDb: [-24, 0],
	// 16 is Chromium's `playbackRate` ceiling: past it the preview could not show what the
	// export rendered.
	playbackSpeed: [0.25, 16],
	// Text annotations, in pixels at 1080 (see annotationScale.ts).
	annotationFontSize: [8, 200],
} as const satisfies Record<string, readonly [number, number]>;

export type SettingBound = keyof typeof SETTING_BOUNDS;

/** A value clamped into its bound. */
export function clampToBound(value: number, bound: SettingBound): number {
	const [min, max] = SETTING_BOUNDS[bound];
	return Math.min(max, Math.max(min, value));
}

/**
 * The background blur was an on/off switch (`showBlur`) before it was an amount. On reads as the
 * one amount it had: the compositor draws exactly the old blur at this value.
 */
export const LEGACY_BACKGROUND_BLUR_ON = 0.5;

/** `backgroundBlur`, or the old `showBlur` switch it replaced when only that one is stored. */
export function readBackgroundBlur(
	stored: { backgroundBlur?: unknown; showBlur?: unknown } | null | undefined,
	fallback: number,
): number {
	if (stored?.backgroundBlur === undefined && typeof stored?.showBlur === "boolean") {
		return stored.showBlur ? LEGACY_BACKGROUND_BLUR_ON : 0;
	}
	return readBounded(stored?.backgroundBlur, "backgroundBlur", fallback);
}

/** A stored value read into its bound: anything but a finite number reads as `fallback`. */
export function readBounded(value: unknown, bound: SettingBound, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value)
		? clampToBound(value, bound)
		: fallback;
}

const RIPPLE_COLOUR = /^#[0-9a-f]{6}$/i;

/** Whether a value is the `#rrggbb` a ripple colour must be. */
export function isRippleColour(value: unknown): value is string {
	return typeof value === "string" && RIPPLE_COLOUR.test(value);
}

/**
 * The click ripple as stored, validated field by field. Every number lands in its
 * `SETTING_BOUNDS` range and every colour must be `#rrggbb`: this object travels to the
 * compositor's scene JSON, so a hand-edited or half-written one must not reach a shader.
 * A malformed button falls back whole, never half-read — a colour with no switch (or the
 * reverse) is not a state the UI can render.
 *
 * Shared by the editor settings and the style presets, because a preset is another way in.
 */
export function readCursorRipple(
	stored: unknown,
	fallback: CursorRippleSettings = DEFAULT_CURSOR_RIPPLE,
): CursorRippleSettings {
	if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return fallback;
	const value = stored as Record<string, unknown>;
	const button = (raw: unknown, def: CursorRippleButton): CursorRippleButton => {
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return def;
		const b = raw as Record<string, unknown>;
		return {
			enabled: typeof b.enabled === "boolean" ? b.enabled : def.enabled,
			color: isRippleColour(b.color) ? b.color.toLowerCase() : def.color,
		};
	};
	return {
		enabled: typeof value.enabled === "boolean" ? value.enabled : fallback.enabled,
		durationMs: readBounded(value.durationMs, "rippleDuration", fallback.durationMs),
		sizePx: readBounded(value.sizePx, "rippleSize", fallback.sizePx),
		opacity: readBounded(value.opacity, "rippleOpacity", fallback.opacity),
		left: button(value.left, fallback.left),
		right: button(value.right, fallback.right),
		middle: button(value.middle, fallback.middle),
		// Absent = the V2.7.1 ring, which drew both halves.
		dot: typeof value.dot === "boolean" ? value.dot : fallback.dot,
		ring: typeof value.ring === "boolean" ? value.ring : fallback.ring,
	};
}

/** The trail as stored, bounded field by field. */
export function readCursorTrail(
	stored: unknown,
	fallback: CursorTrailSettings = DEFAULT_CURSOR_TRAIL,
): CursorTrailSettings {
	if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return fallback;
	const value = stored as Record<string, unknown>;
	return {
		enabled: typeof value.enabled === "boolean" ? value.enabled : fallback.enabled,
		lengthMs: readBounded(value.lengthMs, "trailLength", fallback.lengthMs),
		opacity: readBounded(value.opacity, "trailOpacity", fallback.opacity),
		thickness: readBounded(value.thickness, "trailThickness", fallback.thickness),
	};
}

/** The halo as stored, bounded field by field; a colour that is not `#rrggbb` keeps the default. */
export function readCursorAperture(
	stored: unknown,
	fallback: CursorApertureSettings = DEFAULT_CURSOR_APERTURE,
): CursorApertureSettings {
	if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return fallback;
	const value = stored as Record<string, unknown>;
	return {
		enabled: typeof value.enabled === "boolean" ? value.enabled : fallback.enabled,
		radiusPx: readBounded(value.radiusPx, "apertureRadius", fallback.radiusPx),
		opacity: readBounded(value.opacity, "apertureOpacity", fallback.opacity),
		color: isRippleColour(value.color) ? value.color.toLowerCase() : fallback.color,
	};
}

/**
 * The shortcut overlay as stored, bounded field by field.
 *
 * Bounded here rather than in the panel: a hand-edited project must not be able to put a
 * forty-second card on screen or hand the compositor a colour it cannot parse. Absent means off,
 * which is what every project written before V2.8 gets.
 */
export function readShortcutOverlay(
	stored: unknown,
	fallback: ShortcutOverlaySettings = DEFAULT_SHORTCUT_OVERLAY,
): ShortcutOverlaySettings {
	if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return fallback;
	const value = stored as Record<string, unknown>;
	const bounded = (key: string, low: number, high: number, fallbackValue: number) => {
		const raw = value[key];
		if (typeof raw !== "number" || !Number.isFinite(raw)) return fallbackValue;
		return Math.min(high, Math.max(low, raw));
	};
	const position = value.position;
	const known =
		position === "top-center" ||
		position === "bottom-center" ||
		position === "bottom-left" ||
		position === "bottom-right";
	return {
		enabled: typeof value.enabled === "boolean" ? value.enabled : fallback.enabled,
		durationMs: bounded("durationMs", 300, 6000, fallback.durationMs),
		position: known ? position : fallback.position,
		fontSizeRel: bounded("fontSizeRel", 0.02, 0.12, fallback.fontSizeRel),
		background: isRippleColour(value.background)
			? value.background.toLowerCase()
			: fallback.background,
		color: isRippleColour(value.color) ? value.color.toLowerCase() : fallback.color,
		radiusPx: bounded("radiusPx", 0, 40, fallback.radiusPx),
		opacity: bounded("opacity", 0.1, 1, fallback.opacity),
	};
}
