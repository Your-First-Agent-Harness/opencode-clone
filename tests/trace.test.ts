import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  JsonlTraceSink,
  nullTrace,
  redactDeep,
  redactHeaders,
  redactText,
  tracePathFor,
} from "../src/observability";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("trace redaction", () => {
  test("redacts bearer and sk-style secrets in text", () => {
    expect(redactText("Bearer sk-live-abc and sk-test-xyz")).toBe("Bearer [redacted] and [redacted]");
  });

  test("redacts sensitive keys recursively", () => {
    expect(redactDeep({ authorization: "Bearer token", nested: { apiKey: "sk-secret" } })).toEqual({
      authorization: "[redacted]",
      nested: { apiKey: "[redacted]" },
    });
  });

  test("redacts headers case-insensitively while preserving safe headers", () => {
    expect(redactHeaders({ Authorization: "Bearer token", "content-type": "application/json" })).toEqual({
      Authorization: "[redacted]",
      "content-type": "application/json",
    });
  });
});

describe("JsonlTraceSink", () => {
  test("serializes entries in order and flush waits for writes", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "harness-trace-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "nested", "trace.jsonl");
    const sink = new JsonlTraceSink(filePath, () => new Date("2026-01-01T00:00:00.000Z"));
    sink.record({ type: "http-request", headers: { authorization: "Bearer sk-secret" } });
    sink.record({ type: "stream-end", counts: { "text-delta": 2 } });
    await sink.flush();

    const lines = (await fs.readFile(filePath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ ts: "2026-01-01T00:00:00.000Z", type: "http-request" });
    expect(JSON.stringify(lines)).not.toContain("sk-secret");
    expect(lines[1].type).toBe("stream-end");
  });
});

describe("trace paths", () => {
  test("uses the ignored .harness-ts/traces directory", () => {
    expect(tracePathFor("/tmp/project", new Date("2026-01-02T03:04:05.678Z"))).toBe(
      "/tmp/project/.harness-ts/traces/trace-2026-01-02T03-04-05-678Z.jsonl",
    );
    expect(nullTrace.path).toBe("");
  });
});
