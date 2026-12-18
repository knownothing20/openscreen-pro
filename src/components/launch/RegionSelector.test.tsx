// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RegionSelector } from "./RegionSelector";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT: () => (key: string) => key,
}));

describe("RegionSelector", () => {
	let confirmRegionSelection: ReturnType<typeof vi.fn>;
	let closeSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		confirmRegionSelection = vi.fn(async () => ({ success: true }));
		window.electronAPI = {
			...window.electronAPI,
			confirmRegionSelection,
		} as typeof window.electronAPI;
		closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);
	});

	afterEach(() => {
		closeSpy.mockRestore();
	});

	it("confirms the dragged rectangle in viewport coordinates", async () => {
		render(<RegionSelector />);
		const overlay = screen.getByTestId("region-selector");

		fireEvent.mouseDown(overlay, { button: 0, clientX: 40, clientY: 60 });
		fireEvent.mouseMove(window, { clientX: 340, clientY: 260 });
		fireEvent.mouseUp(window, { clientX: 340, clientY: 260 });

		fireEvent.click(await screen.findByTestId("region-selector-confirm"));

		await waitFor(() => {
			expect(confirmRegionSelection).toHaveBeenCalledWith({
				x: 40,
				y: 60,
				width: 300,
				height: 200,
			});
		});
	});

	it("normalizes a rectangle dragged up and to the left", async () => {
		render(<RegionSelector />);
		const overlay = screen.getByTestId("region-selector");

		fireEvent.mouseDown(overlay, { button: 0, clientX: 340, clientY: 260 });
		fireEvent.mouseMove(window, { clientX: 40, clientY: 60 });
		fireEvent.mouseUp(window, { clientX: 40, clientY: 60 });

		fireEvent.keyDown(window, { key: "Enter" });

		await waitFor(() => {
			expect(confirmRegionSelection).toHaveBeenCalledWith({
				x: 40,
				y: 60,
				width: 300,
				height: 200,
			});
		});
	});

	it("rejects a drag into another monitor instead of stretching the remaining area", async () => {
		render(<RegionSelector />);
		const overlay = screen.getByTestId("region-selector");
		fireEvent.mouseDown(overlay, { button: 0, clientX: 100, clientY: 80 });
		fireEvent.mouseUp(window, { clientX: -100, clientY: 350 });
		fireEvent.keyDown(window, { key: "Enter" });
		expect(await screen.findByRole("alert")).toHaveTextContent("regionInvalid");
		expect(confirmRegionSelection).not.toHaveBeenCalled();
	});
	it("keeps the picker open when main rejects a stale display", async () => {
		confirmRegionSelection.mockResolvedValue({ success: false });
		render(<RegionSelector />);
		fireEvent.mouseDown(screen.getByTestId("region-selector"), {
			button: 0,
			clientX: 20,
			clientY: 20,
		});
		fireEvent.mouseUp(window, { clientX: 300, clientY: 380 });
		fireEvent.keyDown(window, { key: "Enter" });
		expect(await screen.findByRole("alert")).toHaveTextContent("regionInvalid");
		expect(closeSpy).not.toHaveBeenCalled();
	});
	it("closes without confirming when Escape is pressed", () => {
		render(<RegionSelector />);

		fireEvent.keyDown(window, { key: "Escape" });

		expect(closeSpy).toHaveBeenCalled();
		expect(confirmRegionSelection).not.toHaveBeenCalled();
	});
});
