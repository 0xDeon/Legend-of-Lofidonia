import { describe, expect, it } from "vitest";
import { kitsOn, withKit } from "./kitFlag";

describe("kits flag", () => {
  it("reads ?kits=1 only", () => {
    expect(kitsOn("?kits=1")).toBe(true);
    expect(kitsOn("?kits=0")).toBe(false);
    expect(kitsOn("")).toBe(false);
  });

  it("dresses Rhea and Odo from their kits only when on, keeping everything else", () => {
    const rhea = { id: "rhea", model: "chars/rhea", height: 1.75 };
    expect(withKit("rhea", rhea, false)).toBe(rhea);
    expect(withKit("rhea", rhea, true)).toEqual({
      id: "rhea",
      model: "chars/ubc_female_base",
      height: 1.75,
      outfit: "/models/outfits/ubc/rhea/outfit.json",
    });
    expect(withKit("odo", { model: "chars/odo" }, true).model).toBe(
      "chars/ubc_male_base",
    );
    expect(withKit("hollis", { model: "chars/hollis" }, true)).toEqual({
      model: "chars/hollis",
    });
  });
});
