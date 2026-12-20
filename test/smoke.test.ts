import { describe, expect, it } from "vitest";
import { VERSION } from "../src/index.js";

describe("cortex-nightshift-crew bootstrap", () => {
  it("exports semantic version 1.0.0", () => {
    expect(VERSION).toBe("1.0.0");
  });
});
