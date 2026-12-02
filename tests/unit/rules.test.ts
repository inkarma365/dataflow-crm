import { describe, expect, it } from "vitest";
import { matchAssignees, type Rule } from "@/domain/rules";

const rule = (o: Partial<Rule>): Rule => ({
  id: "r",
  workspace: "rd",
  deviceType: null,
  category: null,
  urgency: null,
  userIds: [],
  position: 0,
  enabled: true,
  ...o,
});
const job = { workspace: "rd" as const, deviceTypes: ["nas"], category: null, urgency: "standard" as const };

describe("matchAssignees", () => {
  it("matches a deviceType rule", () => {
    expect(matchAssignees([rule({ deviceType: "nas", userIds: ["a"] })], job, ["a", "b"])).toEqual(["a"]);
  });
  it("unions matching rules without duplicates", () => {
    const rules = [
      rule({ deviceType: "nas", userIds: ["a", "b"] }),
      rule({ urgency: "standard", userIds: ["b", "c"] }),
    ];
    expect(matchAssignees(rules, job, ["a", "b", "c", "d"]).sort()).toEqual(["a", "b", "c"]);
  });
  it("falls back to all active users when nothing matches", () => {
    expect(matchAssignees([rule({ deviceType: "hdd", userIds: ["a"] })], job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("ignores disabled rules", () => {
    expect(matchAssignees([rule({ enabled: false, userIds: ["a"] })], job, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("removes deactivated users", () => {
    expect(matchAssignees([rule({ userIds: ["a", "x"] })], job, ["a", "b"])).toEqual(["a"]);
  });
  it("ignores rules of another workspace and non-matching category/urgency", () => {
    const rules = [
      rule({ workspace: "re", userIds: ["a"] }),
      rule({ category: "x", userIds: ["a"] }),
      rule({ urgency: "emergenza", userIds: ["a"] }),
    ];
    expect(matchAssignees(rules, job, ["a", "b"])).toEqual(["a", "b"]);
  });
});

describe("ruleMatches", () => {
  it("is the per-rule test used by matchAssignees", async () => {
    const { ruleMatches } = await import("@/domain/rules");
    expect(ruleMatches(rule({ deviceType: "nas" }), job)).toBe(true);
    expect(ruleMatches(rule({ deviceType: "hdd" }), job)).toBe(false);
    expect(ruleMatches(rule({ enabled: false }), job)).toBe(false);
    expect(ruleMatches(rule({ workspace: "re" }), job)).toBe(false);
    expect(ruleMatches(rule({ urgency: "standard" }), job)).toBe(true);
  });
});
