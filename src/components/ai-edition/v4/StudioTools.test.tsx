// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { insertAssetClip } from "@/lib/ai-edition/document/timeline";
import { createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import * as mediaDuration from "@/lib/ai-edition/timeline/duration";
import { StudioTools } from "./StudioTools";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));
const initial = useProjectStore.getState();
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	useProjectStore.setState(initial, true);
});
function mount() {
	const doc = createEmptyDocument({ title: "demo", projectId: "project" });
	doc.assets.push({
		id: "screen",
		label: "video",
		kind: "video",
		originalPath: "screen.mp4",
		durationSec: 5,
		cameraTrack: null,
		video: { width: 640, height: 360, codec: "h264", fps: 30 },
	});
	const project = insertAssetClip(doc, 0, {
		id: "clip",
		assetId: "screen",
		origin: "user",
		sourceStartSec: 0,
		sourceEndSec: 5,
		reason: "",
	});
	const saveDocument = vi.fn(async () => true);
	useProjectStore.setState({ document: project, saveDocument, currentTimeSec: 1.5 });
	const createEditorEffect = vi.fn(async () => ({ path: "still.mp4", duration: 10 }));
	window.electronAPI = { ...window.electronAPI, createEditorEffect };
	const pause = vi.fn();
	render(
		<TooltipProvider>
			<StudioTools className="button" pause={pause} />
		</TooltipProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "studio.title" }));
	return { pause, createEditorEffect, saveDocument };
}
it("inserts a default two-second hold at the paused playhead in a single undo step", async () => {
	const { saveDocument, createEditorEffect, pause } = mount();
	expect(pause).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByRole("button", { name: "studio.insert" }));
	await waitFor(() => expect(saveDocument).toHaveBeenCalledOnce());
	expect(createEditorEffect).toHaveBeenCalledWith({ kind: "freeze", path: "screen.mp4", at: 1.5 });
	expect(saveDocument).toHaveBeenCalledWith(
		expect.objectContaining({
			timeline: expect.objectContaining({
				clips: expect.arrayContaining([
					expect.objectContaining({ timelineStartSec: 1.5, timelineEndSec: 3.5 }),
				]),
			}),
		}),
		{ history: true },
	);
});

it("places the title and its animated subtitle together in one edit", async () => {
	const { saveDocument } = mount();
	fireEvent.click(screen.getByRole("button", { name: "phase.titles" }));
	fireEvent.click(screen.getByRole("button", { name: "phase.code" }));
	fireEvent.change(screen.getByLabelText("phase.headline"), { target: { value: "Hello" } });
	fireEvent.change(screen.getByLabelText("phase.subtitle"), { target: { value: "World" } });
	fireEvent.click(screen.getByRole("button", { name: "phase.addTitle" }));
	await waitFor(() => expect(saveDocument).toHaveBeenCalledOnce());
	expect(saveDocument).toHaveBeenCalledWith(
		expect.objectContaining({
			annotations: [
				expect.objectContaining({
					content: "Hello",
					style: expect.objectContaining({ textAnimation: "typewriter" }),
				}),
				expect.objectContaining({
					content: "World",
					style: expect.objectContaining({ textAnimation: "fade" }),
				}),
			],
		}),
		{ history: true },
	);
});
it("creates a manual key card without reading keyboard data or staging sound by default", async () => {
	const { saveDocument, createEditorEffect } = mount();
	fireEvent.click(screen.getByRole("button", { name: "studio.keys" }));
	fireEvent.change(screen.getByPlaceholderText("Ctrl + Shift + S"), { target: { value: "F5" } });
	fireEvent.click(screen.getByRole("button", { name: "studio.addKey" }));
	await waitFor(() => expect(saveDocument).toHaveBeenCalledOnce());
	expect(createEditorEffect).not.toHaveBeenCalled();
	expect(saveDocument).toHaveBeenCalledWith(
		expect.objectContaining({
			annotations: [expect.objectContaining({ keyHint: true, content: "F5" })],
		}),
		{ history: true },
	);
});
it("previews a picked sound without saving, stops playback and inserts at the playhead", async () => {
	const { saveDocument, createEditorEffect } = mount();
	vi.spyOn(mediaDuration, "probeAudioDuration").mockResolvedValue(0.4);
	window.electronAPI.openAudioFilePicker = vi.fn(async () => ({
		success: true,
		path: "D:/audio/ding.wav",
	}));
	const play = vi.fn(async () => undefined),
		pause = vi.fn(),
		close = vi.fn(async () => undefined);
	vi.stubGlobal(
		"Audio",
		class {
			play = play;
			pause = pause;
			removeAttribute = vi.fn();
		},
	);
	vi.stubGlobal(
		"AudioContext",
		class {
			createGain() {
				return { gain: { value: 1 }, connect: vi.fn() };
			}
			createMediaElementSource() {
				return { connect: (node: unknown) => node };
			}
			resume = vi.fn(async () => undefined);
			close = close;
		},
	);
	fireEvent.click(screen.getByRole("button", { name: "studio.audio" }));
	fireEvent.click(screen.getByRole("button", { name: "enhance.import" }));
	fireEvent.click(await screen.findByRole("button", { name: /enhance.listen · enhance.custom/ }));
	await waitFor(() => expect(play).toHaveBeenCalledOnce());
	expect(saveDocument).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "enhance.insert" }));
	await waitFor(() => expect(saveDocument).toHaveBeenCalledOnce());
	expect(saveDocument).toHaveBeenCalledWith(
		expect.objectContaining({
			assets: expect.arrayContaining([
				expect.objectContaining({ kind: "audio", originalPath: "D:/audio/ding.wav" }),
			]),
			audioTracks: [expect.objectContaining({ startMs: 1500, gainDb: -6, label: "ding.wav" })],
		}),
		{ history: true },
	);
	expect(createEditorEffect).not.toHaveBeenCalled();
	expect(pause).toHaveBeenCalledOnce();
	expect(close).toHaveBeenCalledOnce();
});
it("keeps the document intact when custom audio cannot be read", async () => {
	const { saveDocument } = mount();
	window.electronAPI.openAudioFilePicker = vi.fn(async () => ({
		success: true,
		path: "D:/audio/broken.wav",
	}));
	vi.spyOn(mediaDuration, "probeAudioDuration").mockResolvedValue(null);
	fireEvent.click(screen.getByRole("button", { name: "studio.audio" }));
	fireEvent.click(screen.getByRole("button", { name: "enhance.import" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("enhance.soundError");
	expect(saveDocument).not.toHaveBeenCalled();
});
