import { describe, expect, it } from "vitest";
import { PULL_HARD, PULL_SOFT, openAt, pullCommits, pullDistance } from "./chapterPull";

describe("openAt", () => {
  const ch = (read: boolean, lastParagraph: number, progress: number) => ({ read, lastParagraph, progress });
  it("opens an unfinished chapter where it was left, either way", () => {
    expect(openAt(ch(false, 12, 40), true)).toBe(12);
    expect(openAt(ch(false, 12, 40), false)).toBe(12);
    expect(openAt(ch(false, 0, 0), true)).toBe(0);
  });
  it("goes back into a finished chapter at its end", () => {
    expect(openAt(ch(true, 30, 100), true)).toBe("end");
    expect(openAt(ch(true, 0, 0), true)).toBe("end"); // marked read from the list
  });
  it("goes back to where a finished chapter was being read again", () => {
    expect(openAt(ch(true, 12, 40), true)).toBe(12);
  });
  it("starts a finished chapter over when it's opened any other way", () => {
    expect(openAt(ch(true, 30, 100), false)).toBe(0);
    expect(openAt(ch(true, 12, 40), false)).toBe(0);
  });
});

describe("pullDistance", () => {
  it("follows the finger at half speed up to the soft limit", () => {
    expect(pullDistance(40, true)).toBe(20);
    expect(pullDistance(80, true)).toBe(PULL_SOFT);
  });
  it("is stiffer past the soft limit and stops at the hard limit", () => {
    expect(pullDistance(120, true)).toBe(PULL_SOFT + 10);
    expect(pullDistance(200, true)).toBe(PULL_HARD);
    expect(pullDistance(500, true)).toBe(PULL_HARD);
  });
  it("barely moves and never commits without a chapter that way", () => {
    expect(pullDistance(500, false)).toBe(36);
    expect(pullCommits(pullDistance(500, false), false)).toBe(false);
  });
  it("commits only at the hard limit", () => {
    expect(pullCommits(pullDistance(199, true), true)).toBe(false);
    expect(pullCommits(pullDistance(200, true), true)).toBe(true);
  });
  it("ignores negative travel", () => {
    expect(pullDistance(-30, true)).toBe(0);
  });
});
