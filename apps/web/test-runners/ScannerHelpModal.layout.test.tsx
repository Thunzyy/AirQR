import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ScannerHelpModal from "@web/features/scanner/ScannerHelpModal";

// Same bottom clearance the scanner bottom overlay and the history preview use
// to stay above the floating BottomNav.
const NAV_CLEARANCE_CLASS = "pb-[calc(env(safe-area-inset-bottom,0px)+7rem)]";

function renderModal() {
  render(
    <ScannerHelpModal
      closeLabel="Close"
      helpTips={["Positioning", "Lighting", "Torch", "Speed"].map((title) => ({
        icon: "qr_code_scanner",
        title,
        description: `${title} desc`,
      }))}
      isOpen
      onClose={vi.fn()}
      title="Scanning Tips"
    />
  );
  return screen.getByRole("dialog", { name: "Scanning Tips" });
}

describe("ScannerHelpModal layout on small screens", () => {
  it("keeps the dialog out of the bottom navigation area", () => {
    const dialog = renderModal();
    const overlay = dialog.parentElement;

    expect(overlay).not.toBeNull();
    expect(overlay!.className).toContain(NAV_CLEARANCE_CLASS);
    expect(overlay!.className).toContain(
      "pt-[calc(env(safe-area-inset-top,0px)+1rem)]"
    );
    // The dialog can only grow to the space left between the safe areas and the
    // nav clearance, instead of a viewport-relative height that ignores the nav.
    expect(dialog.className).toContain("max-h-full");
    expect(dialog.className).not.toContain("80vh");
  });

  it("scrolls the tips list while keeping the header and Close button pinned", () => {
    const dialog = renderModal();
    const tipsList = within(dialog).getByTestId("scanner-help-tips");
    const closeButton = within(dialog).getByRole("button", { name: "Close" });

    expect(dialog.className).toContain("flex-col");
    expect(dialog.className).not.toContain("overflow-y-auto");
    expect(tipsList.className).toContain("overflow-y-auto");
    expect(tipsList.className).toContain("min-h-0");
    expect(tipsList).not.toContainElement(closeButton);
    expect(closeButton.className).toContain("shrink-0");
    expect(within(tipsList).getAllByRole("heading", { level: 3 })).toHaveLength(4);
  });
});
