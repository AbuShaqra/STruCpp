import { describe, expect, it, vi } from "vitest";
import { platformSanitizerFlags } from "./test-helpers.js";

describe("platformSanitizerFlags", () => {
  const BOTH = ["-O1", "-fsanitize=address,undefined"];

  it("leaves the flags alone where the libraries exist", () => {
    expect(platformSanitizerFlags(BOTH, "linux")).toEqual(BOTH);
  });

  it("traps on Windows and says that memory is not checked", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(platformSanitizerFlags(BOTH, "win32")).toEqual([
      "-O1",
      "-fsanitize=undefined",
      "-fsanitize-trap=undefined",
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("keeps a build that asks for AddressSanitizer alone", () => {
    const flags = ["-fsanitize=address"];
    expect(platformSanitizerFlags(flags, "win32")).toEqual(flags);
  });
});
