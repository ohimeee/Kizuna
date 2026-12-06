import { describe, expect, it } from "vitest";
import { bySeries, moveSeriesToTop, moveToBottom, moveToTop, reversed } from "./queueOrder";

const q = [
  { chapterId: 1, novelId: 10, novelTitle: "Zeta" },
  { chapterId: 2, novelId: 20, novelTitle: "alpha" },
  { chapterId: 3, novelId: 10, novelTitle: "Zeta" },
  { chapterId: 4, novelId: 20, novelTitle: "alpha" },
];

describe("queue order", () => {
  it("moves one chapter to either end", () => {
    expect(moveToTop(q, 3)).toEqual([3, 1, 2, 4]);
    expect(moveToBottom(q, 1)).toEqual([2, 3, 4, 1]);
  });
  it("moves a whole series to the top, keeping its order", () => {
    expect(moveSeriesToTop(q, 4)).toEqual([2, 4, 1, 3]);
  });
  it("reverses and groups by series A-Z", () => {
    expect(reversed(q)).toEqual([4, 3, 2, 1]);
    expect(bySeries(q)).toEqual([2, 4, 1, 3]);
  });
});
