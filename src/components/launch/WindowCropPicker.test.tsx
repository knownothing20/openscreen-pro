// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WindowCropPicker } from "./WindowCropPicker";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));
afterEach(cleanup);
it("reuses the crop on the current window only, blocks size mismatches and commits fields before confirmation", async () => {
	const preset = {
		name: "class",
		width: 1200,
		height: 800,
		rect: { x: 12, y: 32, width: 640, height: 360 },
		audio: true,
	};
	const selectWindowRegion = vi.fn(async () => true);
	const windowPresets = vi.fn(async () => [preset, { ...preset, width: 1300, name: "other" }]);
	window.electronAPI = {
		...window.electronAPI,
		selectWindowRegion,
		windowPresets,
	} as typeof window.electronAPI;
	render(
		<WindowCropPicker
			frame={{ width: 1200, height: 800, pid: 234, handle: "456", image: "preview.png" }}
			cancel={vi.fn()}
		/>,
	);
	await screen.findByText(/class ·/);
	const presets = screen.getByLabelText("precise.presets");
	const choose = (value: string) => fireEvent.change(presets, { target: { value } });
	choose("class");
	expect(screen.getByRole("checkbox")).toBeChecked();
	choose("other");
	expect(screen.getByText("precise.mismatch")).toBeInTheDocument();
	expect(screen.getByText("regionSelector.confirm")).toBeDisabled();
	expect(screen.getByRole("checkbox")).not.toBeChecked();
	choose("class");
	fireEvent.change(screen.getByLabelText("precise.ratio"), { target: { value: "16:9" } });
	const width = screen.getByLabelText("width");
	width.focus();
	fireEvent.change(width, { target: { value: "960" } });
	fireEvent.keyDown(width, { key: "Enter" });
	expect(screen.getByLabelText("height")).toHaveValue(540);
	expect(selectWindowRegion).not.toHaveBeenCalled();
	fireEvent.change(screen.getByLabelText("precise.name"), { target: { value: "new" } });
	fireEvent.click(screen.getByText("precise.save"));
	await waitFor(() =>
		expect(windowPresets).toHaveBeenCalledWith({
			type: "save",
			preset: { ...preset, name: "new", rect: { x: 12, y: 32, width: 960, height: 540 } },
		}),
	);
	fireEvent.click(screen.getByText("regionSelector.confirm"));
	await waitFor(() =>
		expect(selectWindowRegion).toHaveBeenCalledWith(
			"window-region:456:234:1200:800:12:32:960:540:1",
		),
	);
});

it("warns on a shifted sidebar and requires an explicit confirmation", async () => {
	const selectWindowRegion = vi.fn(async () => true);
	const preset = {
		name: "Codex",
		width: 1200,
		height: 800,
		layout: "v1",
		rect: { x: 12, y: 32, width: 640, height: 360 },
		audio: false,
	};
	window.electronAPI = {
		...window.electronAPI,
		selectWindowRegion,
		windowPresets: vi.fn(async () => [preset]),
	};
	render(
		<WindowCropPicker
			frame={{
				width: 1200,
				height: 800,
				pid: 234,
				handle: "456",
				image: "preview.png",
				layout: "v1,210",
			}}
			cancel={vi.fn()}
		/>,
	);
	await screen.findByText(/Codex ·/);
	fireEvent.change(screen.getByLabelText("precise.presets"), { target: { value: "Codex" } });
	expect(screen.getByRole("alert")).toHaveTextContent("precise.changed");
	fireEvent.keyDown(window, { key: "Enter" });
	expect(selectWindowRegion).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("precise.proceed"));
	await waitFor(() =>
		expect(selectWindowRegion).toHaveBeenCalledWith(
			"window-region:456:234:1200:800:12:32:640:360:0",
		),
	);
});
