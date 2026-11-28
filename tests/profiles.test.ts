import { describe, expect, test } from "bun:test";
import { listProfiles, ProfileError, resolveProfile } from "../src/provider";

const fallback = { baseUrl: "http://local/v1", apiKey: "", model: "local" };

describe("provider profiles", () => {
  test("uses the fallback provider when no profiles are configured", () => {
    expect(resolveProfile(undefined, undefined, fallback)).toEqual({
      id: "default",
      name: "default",
      provider: fallback,
      capabilities: [],
    });
  });

  test("resolves an explicitly selected profile and copies metadata", () => {
    const profiles = {
      cloud: {
        baseUrl: "https://api.example/v1",
        apiKey: "sk-cloud",
        model: "fast",
        name: "Cloud Fast",
        capabilities: ["tools", "vision"],
      },
    };
    const resolved = resolveProfile(profiles, "cloud", fallback);
    expect(resolved).toEqual({
      id: "cloud",
      name: "Cloud Fast",
      provider: { baseUrl: "https://api.example/v1", apiKey: "sk-cloud", model: "fast" },
      capabilities: ["tools", "vision"],
    });
    profiles.cloud.capabilities.push("mutated");
    expect(resolved.capabilities).toEqual(["tools", "vision"]);
  });

  test("defaults to the first configured profile", () => {
    expect(resolveProfile({ a: fallback, b: { ...fallback, model: "b" } }, undefined, fallback).id).toBe("a");
    expect(listProfiles({ b: fallback, a: fallback })).toEqual(["b", "a"]);
  });

  test("rejects unknown and malformed profiles", () => {
    expect(() => resolveProfile({ cloud: fallback }, "missing", fallback)).toThrow(ProfileError);
    expect(() => resolveProfile({ bad: { ...fallback, baseUrl: "" } }, "bad", fallback)).toThrow(/invalid/);
  });
});
