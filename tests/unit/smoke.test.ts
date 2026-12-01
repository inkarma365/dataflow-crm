import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("smoke", () => {
  it("cn unisce le classi ignorando i falsy", () => {
    expect(cn("a", false && "b", "c")).toBe("a c");
  });
});
