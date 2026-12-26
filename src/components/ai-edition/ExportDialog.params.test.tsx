// @vitest-environment jsdom
// What the export dialog hands the native exporter. The MP4 bitrate used to be computed here and
// never sent, so every export ran at the pipeline's own 8 Mb/s at 1080p, whatever its frame rate.
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultOpeningSequence } from "@/lib/ai-edition/opening/opening";

vi.mock("sonner", () => ({
	toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/native", () => ({
	listGpusNative: vi.fn(async () => []),
	codecSupportNative: vi.fn(async () => ({
		h264: ["h264_amf"],
		hevc: ["hevc_amf"],
		h264Software: true,
		hevcSoftware: true,
	})),
	exportMultiNative: vi.fn(async () => ({ videoDurationS: 10, wallS: 2 })),
	exportGifNative: vi.fn(async () => ({ videoDurationS: 10, wallS: 2 })),
	cancelExportNative: vi.fn(async () => ({ accepted: true })),
	useIsCpuCompositor: () => false,
}));

vi.mock("@/native/sceneDescription", () => ({
	buildSceneDescription: () => ({ speedRegions: [], audioTracks: [] }),
	resolveVisibleClips: (doc: AxcutDocument) => doc.timeline.clips,
}));

import { I18nProvider } from "@/contexts/I18nContext";
import { createMarker } from "@/lib/ai-edition/document/markers";
import { type AxcutDocument, axcutSchemaVersion } from "@/lib/ai-edition/schema";
import { loadBatchList, saveBatchList } from "@/lib/exporter/batchList";
import { batchNames } from "@/lib/exporter/batchNames";
import { calculateMp4ExportSettings } from "@/lib/exporter/mp4ExportSettings";
import { cancelExportNative, exportGifNative, exportMultiNative } from "@/native";
import { NativeBridgeRequestError } from "@/native/client";
import type { CompositorExportResult } from "@/native/contracts";
import { ExportDialog } from "./ExportDialog";

type ElectronAPI = Window["electronAPI"];

const noop = () => undefined;

const DOC: AxcutDocument = {
	schemaVersion: axcutSchemaVersion,
	project: {
		id: "proj_1",
		title: "Params",
		createdAt: "2026-09-25T10:00:00Z",
		updatedAt: "2026-09-25T10:00:00Z",
		primaryAssetId: "a1",
	},
	assets: [
		{
			id: "a1",
			kind: "video",
			label: "asset",
			originalPath: "/tmp/a.mp4",
			cameraTrack: null,
			video: { codec: "h264", width: 1920, height: 1080, fps: 60 },
		},
	],
	transcript: null,
	transcripts: [],
	timeline: {
		clips: [
			{
				id: "c1",
				assetId: "a1",
				sourceStartSec: 0,
				sourceEndSec: 10,
				timelineStartSec: 0,
				timelineEndSec: 10,
				wordRefs: [],
				origin: "user",
				reason: "",
			},
		],
		gaps: [],
		trimRanges: [],
		muteRanges: [],
		speedRanges: [],
		captionRanges: [],
	},
	annotations: [],
	zoomRanges: [],
	audioTracks: [],
	markers: [],
	cameraMotionRegions: [],
	screenMotionRegions: [],
	// A fixed format, so the 1080p tier is exactly 1920x1080 (Auto adds its padding border).
	opening: defaultOpeningSequence(),
	legacyEditor: { aspectRatio: "16:9" },
};

/** A 640x360 recording: both fixed tiers, 720p and 1080p, are bigger than it. */
const SMALL_SOURCE_DOC: AxcutDocument = {
	...DOC,
	assets: [{ ...DOC.assets[0], video: { codec: "h264", width: 640, height: 360, fps: 60 } }],
};

function renderDialog(document: AxcutDocument = DOC, selectedClipId?: string) {
	render(
		<I18nProvider>
			<ExportDialog
				open={true}
				onClose={noop}
				document={document}
				selectedClipId={selectedClipId}
			/>
		</I18nProvider>,
	);
}

/** Clicks Export, waits for the native call, and hands back the params it received. */
async function exportMp4() {
	fireEvent.click(screen.getByRole("button", { name: /export mp4/i }));
	await waitFor(() => expect(exportMultiNative).toHaveBeenCalled());
	const params = vi.mocked(exportMultiNative).mock.calls.at(-1)?.[3];
	await screen.findByTestId("export-show-in-folder");
	return params;
}

/** Same for a GIF, counting calls so a run of exports cannot read the previous one's params. */
async function exportGif() {
	const calls = vi.mocked(exportGifNative).mock.calls.length;
	fireEvent.click(screen.getByRole("button", { name: /export gif/i }));
	await waitFor(() => expect(exportGifNative).toHaveBeenCalledTimes(calls + 1));
	await screen.findByTestId("export-show-in-folder");
	return vi.mocked(exportGifNative).mock.calls[calls][3];
}

describe("ExportDialog MP4 params", () => {
	beforeEach(() => {
		window.electronAPI = {
			getEncoderPrefs: vi.fn(async () => ({ device: "auto" })),
			pickExportSavePath: vi.fn(async () => ({ path: "/tmp/out.mp4" })),
			onNativeExportProgress: vi.fn(() => noop),
		} as unknown as ElectronAPI;
	});

	afterEach(() => {
		cleanup();
		vi.clearAllMocks();
	});

	it("uses edited seconds and blocks empty, reversed and out-of-bounds exports", async () => {
		renderDialog(DOC, "c1");
		fireEvent.click(screen.getByRole("button", { name: /use selected clip/i }));
		const start = screen.getByLabelText("Start (s)");
		const end = screen.getByLabelText("End (s)");
		expect(end).toHaveValue(10);
		fireEvent.change(start, { target: { value: "4" } });
		for (const value of ["", "2", "11"]) {
			fireEvent.change(end, { target: { value } });
			expect(screen.getByRole("button", { name: /export mp4/i })).toBeDisabled();
		}
		fireEvent.change(end, { target: { value: "6.5" } });
		await exportMp4();
		expect(JSON.stringify(vi.mocked(window.electronAPI.pickExportSavePath).mock.calls)).toContain(
			"-clip.mp4",
		);
		expect(DOC.timeline.trimRanges).toEqual([]);
	});
	it("sends the bitrate for the frame rate it exports at", async () => {
		renderDialog();
		const expected = (frameRate: number) =>
			calculateMp4ExportSettings({
				quality: "good",
				sourceWidth: 1920,
				sourceHeight: 1080,
				aspectRatioValue: 16 / 9,
				frameRate,
			}).bitrate;

		const at60 = await exportMp4();
		expect(at60).toMatchObject({ width: 1920, height: 1080, fps: 60, bitrate: expected(60) });

		fireEvent.click(screen.getByRole("button", { name: "30" }));
		const at30 = await exportMp4();
		expect(at30).toMatchObject({ fps: 30, bitrate: expected(30) });
		expect(at30?.bitrate).toBeLessThan(at60?.bitrate ?? 0);
	});
});

describe("ExportDialog format settings", () => {
	beforeEach(() => {
		window.electronAPI = {
			pickExportSavePath: vi.fn(async () => ({ path: "/tmp/out.mp4" })),
			onNativeExportProgress: vi.fn(() => noop),
		} as unknown as ElectronAPI;
	});

	afterEach(() => {
		cleanup();
		vi.clearAllMocks();
	});

	it("opens on MP4, 1080p, 60 fps, H.264, with no codec choice to make", async () => {
		renderDialog();
		// No picker, on purpose: H.265 is software-only on Linux, slower than software on
		// the measured Macs, and unreadable in half the players. Every export is H.264.
		expect(screen.queryByRole("button", { name: "H.265" })).toBeNull();
		expect(screen.queryByRole("button", { name: "H.264" })).toBeNull();
		// And no idle hint plate: the format is the first control on screen and already picked.
		expect(screen.queryByText(/pick a format/i)).toBeNull();
		expect(await exportMp4()).toMatchObject({ width: 1920, height: 1080, fps: 60, codec: "h264" });
	});

	it("half the frame rate is half the bitrate, same frame", async () => {
		renderDialog();
		const web = await exportMp4();
		fireEvent.click(screen.getByRole("button", { name: "30" }));
		const social = await exportMp4();
		expect(social).toMatchObject({ width: web?.width, height: web?.height, fps: 30 });
		expect(social?.bitrate).toBe((web?.bitrate ?? 0) / 2);
	});

	it("gives the GIF loop toggle an accessible name", () => {
		// The switch renders no text of its own; without a name a screen reader only
		// announces "pressed" and never says which setting it is.
		renderDialog();
		fireEvent.click(screen.getByRole("button", { name: "GIF" }));
		expect(screen.getByRole("button", { name: "Loop GIF" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
	});

	it("a GIF is 15 fps and README-sized at the small preset", async () => {
		renderDialog();
		fireEvent.click(screen.getByRole("button", { name: "GIF" }));
		fireEvent.click(screen.getByRole("button", { name: /^Small \(480p\)852 × 480$/ }));
		expect(await exportGif()).toMatchObject({
			width: 852,
			height: 480,
			fps: 15,
			loopCount: 0,
		});
	});

	it("sizes a GIF from the source, whatever MP4 tier was picked before", async () => {
		// The report on #814: a 640x360 clip got an 852x480 GIF straight away, sized from the
		// 1080p tier the dialog opens on. It must always come off the source size.
		renderDialog(SMALL_SOURCE_DOC);
		fireEvent.click(screen.getByRole("button", { name: "GIF" }));
		const direct = await exportGif();
		expect(direct).toMatchObject({ width: 640, height: 360 });

		fireEvent.click(screen.getByRole("button", { name: "MP4" }));
		fireEvent.click(screen.getByRole("button", { name: /^Source/ }));
		fireEvent.click(screen.getByRole("button", { name: "GIF" }));
		expect(await exportGif()).toEqual(direct);
	});

	// v2.3.0-rc.1 e2e (macOS D2): every preset wrote the source-sized file under its own label.
	it("offers only the sizes it can write: a small source gets one, Original", async () => {
		renderDialog(SMALL_SOURCE_DOC);
		for (const tier of [/^720p/, /^1080p/, /^Source/]) {
			fireEvent.click(screen.getByRole("button", { name: "MP4" }));
			fireEvent.click(screen.getByRole("button", { name: tier }));
			fireEvent.click(screen.getByRole("button", { name: "GIF" }));
			const sizes = screen
				.getAllByRole("button")
				.map((button) => button.textContent ?? "")
				.filter((text) => /^(Small|Medium|Large|Original)/.test(text));
			expect(sizes).toEqual(["Original640 × 360"]);
			expect(await exportGif()).toMatchObject({ width: 640, height: 360 });
		}
	});
});
describe("ExportDialog batch", () => {
	const done = { videoDurationS: 2, frames: 120, fps: 60, wallS: 1, zeroCopy: true };
	function input(label: string, value: string) {
		fireEvent.change(screen.getByLabelText(label), { target: { value } });
	}
	function start() {
		fireEvent.click(screen.getByRole("button", { name: "Export MP4" }));
	}
	function two() {
		renderDialog();
		fireEvent.click(screen.getByLabelText("Batch export"));
		input("File name 1", "开头");
		input("End (s) 1", "2");
		fireEvent.click(screen.getByRole("button", { name: "Add range" }));
		expect(screen.getByLabelText("Start (s) 2")).toHaveValue(2);
		input("Start (s) 2", "6");
		input("File name 2", "结尾");
	}
	beforeEach(() => {
		window.electronAPI = {
			getEncoderPrefs: vi.fn(async () => ({ device: "auto" })),
			pickExportSavePath: vi.fn(),
			pickBatchExportPaths: vi.fn(async (names: string[], format: "mp4" | "gif") =>
				batchNames(names, format).map((name) => "/out/" + name),
			),
			onNativeExportProgress: vi.fn(() => vi.fn()),
			starPromptExportFinished: vi.fn(async () => ({ offer: false, store: false })),
		} as unknown as ElectronAPI;
	});
	afterEach(() => {
		cleanup();
		vi.clearAllMocks();
	});
	it("uses one picker, runs sequentially, weights overall progress by duration and ignores stale events", async () => {
		two();
		let finish!: (value: CompositorExportResult) => void;
		vi.mocked(exportMultiNative).mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);
		start();
		await waitFor(() => expect(exportMultiNative).toHaveBeenCalledTimes(1));
		const first = vi.mocked(exportMultiNative).mock.calls[0];
		expect(first[1]).toBe("/out/开头.mp4");
		const notify = vi.mocked(window.electronAPI.onNativeExportProgress!).mock.calls[0][0];
		act(() => notify(300, "other"));
		expect(screen.getByRole("progressbar")).toHaveValue(0);
		act(() => notify(300, first[5]));
		// Scene stub returns the whole ten-second input. Half of clip 1 is 1/6 of the batch.
		expect(screen.getByRole("progressbar")).toHaveValue(16);
		await act(async () => finish(done));
		expect(await screen.findByText(/Saved 2 of 2 files/)).toBeVisible();
		const second = vi.mocked(exportMultiNative).mock.calls[1];
		expect(second[1]).toBe("/out/结尾.mp4");
		expect(second[5]).not.toBe(first[5]);
		expect(window.electronAPI.pickBatchExportPaths).toHaveBeenCalledOnce();
		expect(window.electronAPI.pickExportSavePath).not.toHaveBeenCalled();
		expect(window.electronAPI.starPromptExportFinished).toHaveBeenCalledOnce();
		expect(DOC.timeline.trimRanges).toEqual([]);
	});
	it("validates editable rows, removes a range, and respects folder cancellation", async () => {
		two();
		for (const end of ["", "5", "11"]) {
			input("End (s) 2", end);
			expect(screen.getByRole("button", { name: "Export MP4" })).toBeDisabled();
		}
		fireEvent.click(screen.getByRole("button", { name: "Remove range 2" }));
		vi.mocked(window.electronAPI.pickBatchExportPaths).mockResolvedValueOnce(null);
		start();
		await waitFor(() => expect(screen.getByRole("button", { name: "Export MP4" })).toBeEnabled());
		expect(exportMultiNative).not.toHaveBeenCalled();
		expect(screen.getByLabelText("File name 1")).toHaveValue("开头");
	});
	it("supports GIF and automatic splits without changing the original single-range selection", async () => {
		renderDialog({
			...DOC,
			timeline: {
				...DOC.timeline,
				clips: [
					{ ...DOC.timeline.clips[0], sourceEndSec: 4, timelineEndSec: 4 },
					{ ...DOC.timeline.clips[0], id: "c2", sourceStartSec: 4, timelineStartSec: 4 },
				],
			},
		});
		fireEvent.click(screen.getByLabelText("Batch export"));
		expect(screen.getByLabelText("End (s) 1")).toHaveValue(4);
		expect(screen.getByLabelText("Start (s) 2")).toHaveValue(4);
		fireEvent.click(screen.getByRole("button", { name: "GIF" }));
		fireEvent.click(screen.getByRole("button", { name: "Export GIF" }));
		await screen.findByText(/Saved 2 of 2 files/);
		expect(vi.mocked(exportGifNative).mock.calls.map((call) => call[1])).toEqual([
			"/out/Clip-01.gif",
			"/out/Clip-02.gif",
		]);
		expect(exportMultiNative).not.toHaveBeenCalled();
		fireEvent.click(screen.getByLabelText("Batch export"));
		expect(screen.queryByLabelText("File name 1")).toBeNull();
	});
	it.each([
		true,
		false,
	])("stops the queue when cancellation is accepted=%s, even if publishing wins", async (accepted) => {
		two();
		let finish!: (value: CompositorExportResult) => void;
		let fail!: (err: Error) => void;
		vi.mocked(exportMultiNative).mockReturnValueOnce(
			new Promise((resolve, reject) => {
				finish = resolve;
				fail = reject;
			}),
		);
		vi.mocked(cancelExportNative).mockResolvedValueOnce({ accepted });
		start();
		await waitFor(() => expect(exportMultiNative).toHaveBeenCalledOnce());
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		await waitFor(() =>
			expect(cancelExportNative).toHaveBeenCalledWith(
				vi.mocked(exportMultiNative).mock.calls[0][5],
			),
		);
		await act(async () => {
			if (accepted)
				fail(
					new NativeBridgeRequestError({ code: "CANCELLED", message: "stopped", retryable: false }),
				);
			else finish(done);
		});
		expect(await screen.findByText(/Batch stopped/)).toHaveTextContent(
			accepted ? "Saved 0 of 2" : "Saved 1 of 2",
		);
		expect(exportMultiNative).toHaveBeenCalledOnce();
		expect(window.electronAPI.starPromptExportFinished).not.toHaveBeenCalled();
	});
	it("does not start the encoder when cancelled during preparation", async () => {
		two();
		let ready!: (prefs: { device: string; codec: string }) => void;
		vi.mocked(window.electronAPI.getEncoderPrefs).mockReturnValueOnce(
			new Promise((resolve) => {
				ready = resolve;
			}),
		);
		start();
		await waitFor(() => expect(window.electronAPI.getEncoderPrefs).toHaveBeenCalledOnce());
		expect(screen.getByRole("progressbar").closest("footer")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		await act(async () => ready({ device: "auto", codec: "h264" }));
		expect(await screen.findByText(/Batch stopped/)).toHaveTextContent("Saved 0 of 2");
		expect(exportMultiNative).not.toHaveBeenCalled();
		expect(cancelExportNative).not.toHaveBeenCalled();
	});
	it("stops on the second file and keeps the matching automatic names for a retry", async () => {
		two();
		input("File name 2", "");
		input("End (s) 2", "7");
		fireEvent.click(screen.getByRole("button", { name: "Add range" }));
		let fail!: (err: Error) => void;
		vi.mocked(exportMultiNative)
			.mockResolvedValueOnce(done)
			.mockReturnValueOnce(
				new Promise((_, reject) => {
					fail = reject;
				}),
			);
		start();
		await waitFor(() => expect(exportMultiNative).toHaveBeenCalledTimes(2));
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		await act(async () =>
			fail(
				new NativeBridgeRequestError({ code: "CANCELLED", message: "stopped", retryable: false }),
			),
		);
		expect(await screen.findByText(/Batch stopped/)).toHaveTextContent("Saved 1 of 3");
		expect(exportMultiNative).toHaveBeenCalledTimes(2);
		fireEvent.click(screen.getByRole("button", { name: "Keep only unfinished ranges" }));
		expect(screen.getByLabelText("File name 1")).toHaveValue("Clip-02");
		expect(screen.getByLabelText("File name 2")).toHaveValue("Clip-03");
	});
	it("preserves a finished file on error, then lets the user run only unfinished ranges", async () => {
		two();
		vi.mocked(exportMultiNative)
			.mockResolvedValueOnce(done)
			.mockRejectedValueOnce(new Error("encoder failed"));
		start();
		expect(await screen.findByText(/Could not export 结尾.mp4/)).toHaveTextContent("Saved 1 of 2");
		fireEvent.click(screen.getByRole("button", { name: "Keep only unfinished ranges" }));
		expect(screen.getByLabelText("File name 1")).toHaveValue("结尾");
		start();
		await screen.findByText(/Saved 1 of 1/);
		expect(vi.mocked(exportMultiNative).mock.calls.map((call) => call[1])).toEqual([
			"/out/开头.mp4",
			"/out/结尾.mp4",
			"/out/结尾.mp4",
		]);
	});
});
describe("saved marker ranges", () => {
	afterEach(() => {
		cleanup();
		localStorage.removeItem("openscreen.batch.v1:" + DOC.project.id);
	});
	it("splits, restores edited names and undoes a replacement without touching the project", () => {
		const marked = {
			...DOC,
			markers: [createMarker({ sourceTimeSec: 4, label: "Part two", assetId: "a1" })],
		};
		renderDialog(marked);
		fireEvent.click(screen.getByLabelText("Batch export"));
		fireEvent.click(screen.getByRole("button", { name: "Split at markers" }));
		expect(screen.getByLabelText("End (s) 1")).toHaveValue(4);
		expect(screen.getByLabelText("File name 2")).toHaveValue("Part two");
		fireEvent.change(screen.getByLabelText("File name 1"), { target: { value: "First" } });
		fireEvent.click(screen.getByRole("button", { name: "Save list" }));
		fireEvent.click(screen.getByRole("button", { name: "Remove range 1" }));
		fireEvent.click(screen.getByRole("button", { name: "Restore list" }));
		expect(screen.getByLabelText("File name 1")).toHaveValue("First");
		fireEvent.click(screen.getByRole("button", { name: "Undo replacement" }));
		expect(screen.getByLabelText("File name 1")).toHaveValue("Part two");
		expect(marked.timeline.trimRanges).toEqual([]);
	});
	it("rejects changed clocks, corrupt values and ranges saved for another project", () => {
		const rows = [{ name: "part", start: 1, end: 3 }];
		saveBatchList(DOC, rows);
		expect(loadBatchList(DOC)).toEqual(rows);
		expect(loadBatchList({ ...DOC, project: { ...DOC.project, id: "different" } })).toBeNull();
		expect(() =>
			loadBatchList({
				...DOC,
				legacyEditor: { speedRegions: [{ startMs: 0, endMs: 1000, speed: 2 }] },
			}),
		).toThrow();
		expect(() => saveBatchList(DOC, [{ ...rows[0], end: 11 }])).toThrow();
		expect(loadBatchList(DOC)).toEqual(rows);
		localStorage.setItem("openscreen.batch.v1:" + DOC.project.id, "bad");
		expect(() => loadBatchList(DOC)).toThrow();
	});
});
