// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT: () => (key: string) => key,
}));

vi.mock("sonner", () => ({
	toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import { toast } from "sonner";
import { useScreenRecorder } from "./useScreenRecorder";

type ElectronAPI = Window["electronAPI"];

const SOURCE = { id: "screen:0:0", name: "Screen 1", display_id: "1", thumbnail: "" };

let api: Record<string, ReturnType<typeof vi.fn>>;

/**
 * Only what the native-Windows record/stop round trip touches. Anything the
 * hook reaches for that is not stubbed will throw loudly, which is the point.
 */
function stubElectronAPI(overrides: Record<string, unknown> = {}) {
	api = {
		reportRecordingOutcome: vi.fn(async () => ({ success: true })),
		getRecordingPrefs: vi.fn(async () => null),
		getPlatform: vi.fn(() => "win32"),
		getSelectedSource: vi.fn(async () => SOURCE),
		isNativeWindowsCaptureAvailable: vi.fn(async () => ({ success: true, available: true })),
		startNativeWindowsRecording: vi.fn(async () => ({ success: true, recordingId: 7 })),
		stopNativeWindowsRecording: vi.fn(async () => ({ success: true })),
		showCountdownOverlay: vi.fn(async () => true),
		setCountdownOverlayValue: vi.fn(async () => true),
		hideCountdownOverlay: vi.fn(async () => true),
		setCurrentRecordingSession: vi.fn(async () => undefined),
		setCurrentVideoPath: vi.fn(async () => undefined),
		setRecordingSaving: vi.fn(),
		switchToEditor: vi.fn(async () => undefined),
	};
	window.electronAPI = { ...api, ...overrides } as unknown as ElectronAPI;
}

type RecorderView = { result: { current: ReturnType<typeof useScreenRecorder> } };

/**
 * Runs every pending timer and microtask. `waitFor` is unusable here: it polls
 * on the same timers this suite fakes, so it can only ever time out.
 */
async function settle(ms = 0) {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
}

/** Drives the hook through the 3s countdown into an active native recording. */
async function startNativeRecording(view: RecorderView) {
	await act(async () => {
		view.result.current.toggleRecording();
	});
	await settle(3_500);
	expect(view.result.current.recording).toBe(true);
}

async function pressStop(view: RecorderView) {
	await act(async () => {
		view.result.current.toggleRecording();
	});
	await settle();
}

beforeEach(() => {
	vi.useFakeTimers();
	stubElectronAPI();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("useScreenRecorder native Windows stop failure", () => {
	/**
	 * Issue #252's second symptom. When the helper wedges, the main process
	 * releases its handle in a `finally` regardless, so a renderer that kept its
	 * own handle left the HUD showing a stop button that could only ever send a
	 * second stop -- answered with "Native Windows capture is not running."
	 */
	it("leaves the recorder able to start again after a failed stop", async () => {
		api.stopNativeWindowsRecording.mockResolvedValue({
			success: false,
			reason: "stop-timeout",
			error: "Timed out waiting for native Windows capture to stop.",
		});

		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		await pressStop(view);

		expect(view.result.current.recording).toBe(false);
		expect(toast.error).toHaveBeenCalledWith(
			"Timed out waiting for native Windows capture to stop.",
		);
		expect(view.result.current.saving).toBe(false);
		// The failure must not be mistaken for a successful recording.
		expect(api.switchToEditor).not.toHaveBeenCalled();
		expect(api.reportRecordingOutcome).toHaveBeenCalledWith(
			expect.objectContaining({ recordingId: 7, status: "failed" }),
		);

		// The next press starts a NEW recording instead of re-sending a stop.
		api.stopNativeWindowsRecording.mockClear();
		await startNativeRecording(view);

		expect(api.startNativeWindowsRecording).toHaveBeenCalledTimes(2);
		expect(api.stopNativeWindowsRecording).not.toHaveBeenCalled();
	});

	it("leaves the recorder able to start again when the stop IPC throws", async () => {
		api.stopNativeWindowsRecording.mockRejectedValue(new Error("IPC channel closed"));

		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		await pressStop(view);

		expect(view.result.current.recording).toBe(false);
		expect(toast.error).toHaveBeenCalledWith("IPC channel closed");
		expect(api.reportRecordingOutcome).toHaveBeenCalledWith(
			expect.objectContaining({ recordingId: 7, status: "failed" }),
		);
	});

	it("reports a discarded take as cancelled, never as a completed project", async () => {
		api.stopNativeWindowsRecording.mockResolvedValue({ success: true, discarded: true });
		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		await act(async () => view.result.current.cancelRecording());
		await settle();
		expect(api.reportRecordingOutcome).toHaveBeenCalledWith(
			expect.objectContaining({ recordingId: 7, status: "cancelled" }),
		);
		expect(api.switchToEditor).not.toHaveBeenCalled();
	});

	it("still opens the editor when the stop succeeds", async () => {
		api.stopNativeWindowsRecording.mockResolvedValue({
			success: true,
			path: "C:\\rec\\a.mp4",
		});

		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		await pressStop(view);

		expect(api.switchToEditor).toHaveBeenCalled();
		expect(api.reportRecordingOutcome).not.toHaveBeenCalled();
		expect(view.result.current.recording).toBe(false);
	});
});

describe("useScreenRecorder region capture", () => {
	it.each([
		"missing-helper",
		"unsupported-os",
	])("blocks %s without starting browser capture", async (reason) => {
		api.getSelectedSource.mockResolvedValue({
			id: "region:1:100:50:640:360",
			name: "Region",
			display_id: "1",
		});
		api.isNativeWindowsCaptureAvailable.mockResolvedValue({
			success: true,
			available: false,
			reason,
		});
		const view = renderHook(() => useScreenRecorder());
		await settle();
		await act(async () => view.result.current.toggleRecording());
		await settle(3500);
		expect(api.startNativeWindowsRecording).not.toHaveBeenCalled();
		expect(view.result.current.recording).toBe(false);
		expect(toast.error).toHaveBeenCalledWith("regionUnavailable");
	});
	it("does not interpret an invalid region as a display", async () => {
		api.getSelectedSource.mockResolvedValue({
			id: "region:1:100:50:0:360",
			name: "Region",
			display_id: "1",
		});
		const view = renderHook(() => useScreenRecorder());
		await settle();
		await act(async () => view.result.current.toggleRecording());
		await settle(3500);
		expect(api.startNativeWindowsRecording).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith("regionInvalid");
	});
	it("discards a region cancelled while the native start was pending", async () => {
		api.getSelectedSource.mockResolvedValue({
			id: "region:1:100:50:640:360",
			name: "Region",
			display_id: "1",
		});
		let finish!: () => void;
		api.startNativeWindowsRecording.mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = () => resolve({ success: true, recordingId: 7 });
				}),
		);
		const view = renderHook(() => useScreenRecorder());
		await settle();
		await act(async () => view.result.current.toggleRecording());
		await settle(3500);
		expect(api.startNativeWindowsRecording).toHaveBeenCalledOnce();
		await act(async () => view.result.current.toggleRecording());
		await act(async () => finish());
		await settle();
		expect(api.stopNativeWindowsRecording).toHaveBeenCalledWith(true);
		expect(view.result.current.recording).toBe(false);
	});
	it("sends the selected region to the native Windows helper", async () => {
		api.getSelectedSource.mockResolvedValue({
			id: "region:1:100:50:640:360",
			name: "区域 640×360",
			display_id: "1",
			thumbnail: "",
		});
		const view = renderHook(() => useScreenRecorder());

		await startNativeRecording(view);

		const request = api.startNativeWindowsRecording.mock.calls[0]?.[0] as {
			source: { type: string; sourceId: string; region?: unknown };
		};
		expect(request.source.type).toBe("display");
		expect(request.source.sourceId).toBe("region:1:100:50:640:360");
		expect(request.source.region).toEqual({ x: 100, y: 50, width: 640, height: 360 });
	});
});

describe("useScreenRecorder minimal mode", () => {
	let showPostRecordingChoice: ReturnType<typeof vi.fn>;
	let hudOverlayClose: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.useFakeTimers();
		showPostRecordingChoice = vi.fn(async () => ({ action: "save" }));
		hudOverlayClose = vi.fn();
		stubElectronAPI({ showPostRecordingChoice, hudOverlayClose });
		localStorage.setItem("openscreen_user_preferences", JSON.stringify({ minimalMode: true }));
	});

	afterEach(() => {
		localStorage.clear();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("uses window WGC, then saves only its own interrupted take without a modal", async () => {
		const listen = vi.fn();
		stubElectronAPI({ onWindowRegionInvalid: listen, showPostRecordingChoice });
		api.getSelectedSource.mockResolvedValue({
			...SOURCE,
			id: "window-region:400:88:800:600:3:5:200:400:1",
			display_id: "",
		});
		api.stopNativeWindowsRecording.mockResolvedValue({ success: true, path: "window.mp4" });
		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		expect(api.startNativeWindowsRecording).toHaveBeenCalledWith(
			expect.objectContaining({
				source: expect.objectContaining({ type: "window", windowHandle: "400" }),
			}),
		);
		await act(async () => listen.mock.calls.at(-1)?.[0](6));
		expect(api.stopNativeWindowsRecording).not.toHaveBeenCalled();
		await act(async () => listen.mock.calls.at(-1)?.[0](7));
		expect(api.stopNativeWindowsRecording).toHaveBeenCalledTimes(1);
		expect(api.setCurrentVideoPath).toHaveBeenCalledWith("window.mp4");
		expect(showPostRecordingChoice).not.toHaveBeenCalled();
	});
	it("excludes pauses from a timed save and does not open the editor", async () => {
		stubElectronAPI({
			showPostRecordingChoice,
			pauseNativeWindowsRecording: vi.fn(async () => ({ success: true })),
			resumeNativeWindowsRecording: vi.fn(async () => ({ success: true })),
		});
		api.stopNativeWindowsRecording.mockResolvedValue({ success: true, path: "timed.mp4" });
		const view = renderHook(() => useScreenRecorder(8));
		await startNativeRecording(view);
		await act(async () => {
			await view.result.current.togglePaused();
		});
		expect(view.result.current.paused).toBe(true);
		await settle(9000);
		expect(api.stopNativeWindowsRecording).not.toHaveBeenCalled();
		await act(async () => {
			await view.result.current.togglePaused();
		});
		await settle(8100);
		expect(api.stopNativeWindowsRecording).toHaveBeenCalledTimes(1);
		expect(api.setCurrentVideoPath).toHaveBeenCalledWith("timed.mp4");
		expect(showPostRecordingChoice).not.toHaveBeenCalled();
		expect(api.switchToEditor).not.toHaveBeenCalled();
	});
	it("saves a CLI recording without waiting for the invisible HUD dialog", async () => {
		const originalUrl = window.location.href;
		try {
			window.history.replaceState(null, "", "?windowType=cli-record");
			api.stopNativeWindowsRecording.mockResolvedValue({ success: true, path: "a.mp4" });
			const view = renderHook(() => useScreenRecorder());
			await startNativeRecording(view);
			await pressStop(view);
			expect(api.setCurrentVideoPath).toHaveBeenCalledWith("a.mp4");
			expect(showPostRecordingChoice).not.toHaveBeenCalled();
			expect(api.switchToEditor).not.toHaveBeenCalled();
			expect(view.result.current.saving).toBe(false);
		} finally {
			window.history.replaceState(null, "", originalUrl);
		}
	});

	it("asks after a recording and keeps the HUD open when the user saves", async () => {
		api.stopNativeWindowsRecording.mockResolvedValue({
			success: true,
			path: "C:\\rec\\a.mp4",
		});

		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		await pressStop(view);

		expect(showPostRecordingChoice).toHaveBeenCalledWith("C:\\rec\\a.mp4");
		expect(api.switchToEditor).not.toHaveBeenCalled();
		expect(api.setRecordingSaving.mock.calls).toEqual([[true], [false]]);
		expect(api.setRecordingSaving.mock.invocationCallOrder[0]).toBeLessThan(
			api.stopNativeWindowsRecording.mock.invocationCallOrder[0],
		);
		expect(api.setRecordingSaving.mock.invocationCallOrder[1]).toBeGreaterThan(
			showPostRecordingChoice.mock.invocationCallOrder[0],
		);
		expect(hudOverlayClose).not.toHaveBeenCalled();
		expect(view.result.current.recording).toBe(false);
		expect(view.result.current.saving).toBe(false);
	});

	it("opens the editor when the user chooses edit", async () => {
		showPostRecordingChoice.mockResolvedValue({ action: "edit" });
		api.stopNativeWindowsRecording.mockResolvedValue({
			success: true,
			path: "C:\\rec\\a.mp4",
		});

		const view = renderHook(() => useScreenRecorder());
		await startNativeRecording(view);
		await pressStop(view);

		expect(api.switchToEditor).toHaveBeenCalled();
		expect(hudOverlayClose).not.toHaveBeenCalled();
	});
});

describe("useScreenRecorder instant record", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		stubElectronAPI();
		localStorage.setItem("openscreen_user_preferences", JSON.stringify({ instantRecord: true }));
	});

	afterEach(() => {
		localStorage.clear();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("skips the countdown overlay and starts on the same tick", async () => {
		const view = renderHook(() => useScreenRecorder());

		await act(async () => {
			view.result.current.toggleRecording();
		});
		await settle(0);

		expect(api.showCountdownOverlay).not.toHaveBeenCalled();
		expect(api.startNativeWindowsRecording).toHaveBeenCalledTimes(1);
		expect(view.result.current.recording).toBe(true);
	});
});
