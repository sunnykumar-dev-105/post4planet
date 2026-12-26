import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Pill, QualityTag } from "./ui";

describe("status components", () => {
  it("carry a text label, never colour alone", () => {
    render(<Pill status="fail" label="below minimum" />);
    expect(screen.getByText("below minimum")).toBeInTheDocument();
  });
  it("label data quality", () => {
    render(<QualityTag quality="estimated" />);
    expect(screen.getByText("Estimated")).toBeInTheDocument();
  });
});
