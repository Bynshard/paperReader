import { describe, expect, it, vi } from "vitest";
import { cancelParseJob, getParseJob, startParseJob, subscribeParseJob, type ParseJobState } from "../src/backgroundParsing";
import type { Block } from "../src/types";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const block = (text: string): Block[] => [{ id: text, page: 0, block_index: 0, kind: "ocr", bbox: [0, 0, 1, 1], text }];

async function waitForDone(key: string) {
  for (let i = 0; i < 200; i += 1) {
    const state = getParseJob(key);
    if (state && !state.running) return state;
    await tick();
  }
  throw new Error("parse job did not finish");
}

describe("background PDF parsing jobs", () => {
  it("continues after a Reader subscriber unsubscribes and persists every page", async () => {
    const persisted: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const key = "paper:version:detached";
    const states: number[] = [];
    startParseJob({
      key, paperId: "paper", versionId: "version", targets: [1, 2, 3], forceOcr: true,
      parsePage: async (page) => { await gate; return block(`page-${page}`); },
      loadOcr: async () => [],
      persist: async (pageIndex) => { persisted.push(pageIndex); },
    });
    const unsubscribe = subscribeParseJob(key, (state) => states.push(state.done));
    expect(getParseJob(key)?.running).toBe(true);
    // Leaving the Reader removes only the UI subscription, not the job.
    unsubscribe();
    release();
    const finished = await waitForDone(key);
    expect(finished.running).toBe(false);
    expect(finished.cancelled).toBe(false);
    expect(finished.error).toBe("");
    expect(persisted).toEqual([0, 1, 2]);
    expect(finished.done).toBe(3);
    expect(states).toContain(0);
  });

  it("explicit cancel stops remaining pages but keeps completed output", async () => {
    const persisted: number[] = [];
    const key = "paper:version:cancel";
    startParseJob({
      key, paperId: "paper", versionId: "version", targets: [1, 2, 3], forceOcr: true,
      parsePage: async (page, options) => {
        if (page === 1) return block("page-1");
        await new Promise<void>((_, reject) => {
          options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
        return [];
      },
      loadOcr: async () => [],
      persist: async (pageIndex) => { persisted.push(pageIndex); },
    });
    for (let i = 0; i < 100 && persisted.length === 0; i += 1) await tick();
    expect(persisted).toEqual([0]);
    expect(cancelParseJob(key)).toBe(true);
    const finished = await waitForDone(key);
    expect(finished.cancelled).toBe(true);
    expect(finished.progress).toContain("已停止");
    expect(persisted).toEqual([0]);
  });

  it("keeps processing later pages after one page fails", async () => {
    const persisted: number[] = [];
    const key = "paper:version:partial";
    startParseJob({
      key, paperId: "paper", versionId: "version", targets: [1, 2, 3], forceOcr: true,
      parsePage: async (page) => {
        if (page === 2) throw new Error("page 2 unreadable");
        return block(`page-${page}`);
      },
      loadOcr: async () => [],
      persist: async (pageIndex) => { persisted.push(pageIndex); },
    });
    const finished = await waitForDone(key);
    expect(persisted).toEqual([0, 2]);
    expect(finished.done).toBe(2);
    expect(finished.failed).toBe(1);
    expect(finished.error).toContain("第 2 页");
    expect(finished.error).toContain("page 2 unreadable");
  });

  it("delivers progress and completion to a subscriber registered before the job starts", async () => {
    const key = "paper:version:early-subscribe";
    const states: ParseJobState[] = [];
    const unsubscribe = subscribeParseJob(key, (state) => states.push(state));
    startParseJob({
      key, paperId: "paper", versionId: "version", targets: [1], forceOcr: true,
      parsePage: async () => block("page-1"),
      loadOcr: async () => [],
      persist: async () => undefined,
    });
    const finished = await waitForDone(key);
    expect(finished.running).toBe(false);
    expect(states.length).toBeGreaterThan(1);
    expect(states[0]?.running).toBe(true);
    expect(states.some((state) => state.progress.includes("解析第 1/1 页"))).toBe(true);
    expect(states.at(-1)?.done).toBe(1);
    expect(states.at(-1)?.running).toBe(false);
    unsubscribe();
  });

  it("delivers cancel updates to a subscriber registered before the job starts", async () => {
    const key = "paper:version:early-cancel";
    const states: ParseJobState[] = [];
    const unsubscribe = subscribeParseJob(key, (state) => states.push(state));
    startParseJob({
      key, paperId: "paper", versionId: "version", targets: [1, 2], forceOcr: true,
      parsePage: async (page, options) => {
        if (page === 1) return block("page-1");
        await new Promise<void>((_, reject) => {
          options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
        return [];
      },
      loadOcr: async () => [],
      persist: async () => undefined,
    });
    for (let i = 0; i < 100 && !states.some((state) => state.progress.includes("已完成第 1/2 页")); i += 1) await tick();
    expect(cancelParseJob(key)).toBe(true);
    const finished = await waitForDone(key);
    expect(finished.cancelled).toBe(true);
    expect(states.some((state) => state.cancelled)).toBe(true);
    expect(states.at(-1)?.progress).toContain("已停止");
    unsubscribe();
  });
});
