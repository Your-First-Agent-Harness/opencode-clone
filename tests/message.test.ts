import { describe, expect, test } from "bun:test";
import {
  createAssistantMessage,
  createToolPart,
  createUserMessage,
  deserializeMessage,
  MessageValidationError,
  SCHEMA_VERSION,
  serializeMessage,
  transitionToolPart,
  type Message,
  type ToolPart,
} from "../src/session";

describe("message factories", () => {
  test("user message carries a text part and timestamp", () => {
    const msg = createUserMessage("hello", 1000);
    expect(msg.info.role).toBe("user");
    expect(msg.info.time).toBe(1000);
    expect(msg.parts).toEqual([{ type: "text", text: "hello" }]);
  });

  test("assistant message records model identity and gets unique ids", () => {
    const a = createAssistantMessage({ providerId: "p", modelId: "m" });
    const b = createAssistantMessage({ providerId: "p", modelId: "m" });
    expect(a.info).toMatchObject({ role: "assistant", providerId: "p", modelId: "m" });
    expect(a.id).not.toBe(b.id);
  });
});

describe("tool part state machine", () => {
  test("allows pending -> running -> completed with patches", () => {
    let part: ToolPart = createToolPart("call_1", "bash", '{"cmd":"ls"}');
    expect(part.state).toBe("pending");
    part = transitionToolPart(part, "running");
    part = transitionToolPart(part, "completed", { output: "file.txt" });
    expect(part.state).toBe("completed");
    expect(part.output).toBe("file.txt");
  });

  test("allows pending -> error and rejects transitions from terminal states", () => {
    const part = transitionToolPart(createToolPart("c", "bash", "{}"), "error", {
      error: "boom",
    });
    expect(part.state).toBe("error");
    expect(part.error).toBe("boom");
    expect(() => transitionToolPart(part, "running")).toThrow(MessageValidationError);
    expect(() => transitionToolPart(part, "running")).toThrow(/illegal tool state transition/);
  });
});

describe("serialization round-trip", () => {
  test("preserves every field including tool output and envelope version", () => {
    const msg: Message = createAssistantMessage(
      { providerId: "p", modelId: "m" },
      [
        { type: "text", text: "running" },
        transitionToolPart(
          transitionToolPart(createToolPart("call_9", "edit", "{}"), "running"),
          "completed",
          { output: "patched" },
        ),
      ],
    );
    const raw = serializeMessage(msg);
    const envelope = JSON.parse(raw);
    expect(envelope.schemaVersion).toBe(SCHEMA_VERSION);

    const restored = deserializeMessage(raw);
    expect(restored).toEqual(msg);
  });
});

describe("deserialization validation", () => {
  const base = createUserMessage("x");

  test("rejects malformed JSON", () => {
    expect(() => deserializeMessage("{nope")).toThrow(/not valid JSON/);
  });

  test("rejects unsupported schema version", () => {
    const raw = JSON.stringify({ schemaVersion: 999, message: base });
    expect(() => deserializeMessage(raw)).toThrow(/schemaVersion/);
  });

  test("rejects unknown part types and malformed tool parts", () => {
    const badType = serializeMessage({ ...base, parts: [{ type: "mystery" }] } as unknown as Message);
    expect(() => deserializeMessage(badType)).toThrow(/unknown part type/);

    const badTool = serializeMessage({
      ...base,
      parts: [{ type: "tool", toolCallId: "c", name: "bash", argumentsJson: "{}", state: "weird" }],
    } as unknown as Message);
    expect(() => deserializeMessage(badTool)).toThrow(/unknown tool state/);
  });

  test("rejects missing required fields", () => {
    const noId = { schemaVersion: SCHEMA_VERSION, message: { info: { role: "user", time: 1 }, parts: [] } };
    expect(() => deserializeMessage(JSON.stringify(noId))).toThrow(/string id/);
  });
});
