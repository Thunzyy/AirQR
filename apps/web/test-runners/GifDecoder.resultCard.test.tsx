import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import GifDecodeResultCard from "@web/features/decoder/GifDecodeResultCard";

// 65.55 KB once formatted by utils/format#formatSize.
const DECODED_BYTES = 67123;

function renderCard(noteContent: string | null = null) {
  const onSave = vi.fn();
  const onCopyNote = vi.fn();
  render(
    <GifDecodeResultCard
      filename="report.pdf"
      sizeBytes={DECODED_BYTES}
      noteContent={noteContent}
      onSave={onSave}
      onCopyNote={onCopyNote}
    />
  );
  return { card: screen.getByTestId("gif-decode-result"), onSave, onCopyNote };
}

describe("GifDecodeResultCard", () => {
  it("shows only the check, title, file name, size and Save File button", () => {
    const { card, onSave } = renderCard();

    expect(card.querySelector('svg[data-icon="check_circle"]')).toBeInTheDocument();
    expect(within(card).getByText("Decoding complete!")).toBeInTheDocument();
    expect(within(card).getByText("report.pdf")).toBeInTheDocument();
    expect(within(card).getByText("65.55 KB")).toBeInTheDocument();

    const buttons = within(card).getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent(/save file/i);
    fireEvent.click(buttons[0]);
    expect(onSave).toHaveBeenCalledTimes(1);

    expect(within(card).queryByText(/measured wall time/i)).not.toBeInTheDocument();
    expect(within(card).queryByText(/worker decode time/i)).not.toBeInTheDocument();
    expect(within(card).queryByText(/measured throughput/i)).not.toBeInTheDocument();
    expect(within(card).queryByText(/qr detections/i)).not.toBeInTheDocument();
  });

  it("stacks title, file name and size in that order, size right below the name", () => {
    const { card } = renderCard();

    const title = within(card).getByText("Decoding complete!");
    const filename = within(card).getByText("report.pdf");
    const size = within(card).getByText("65.55 KB");
    expect(title.nextElementSibling).toBe(filename);
    expect(filename.nextElementSibling).toBe(size);
  });

  it("keeps the copy action for decoded notes", () => {
    const { card, onCopyNote } = renderCard("hello");

    fireEvent.click(within(card).getByRole("button", { name: /copy/i }));
    expect(onCopyNote).toHaveBeenCalledTimes(1);
  });
});
