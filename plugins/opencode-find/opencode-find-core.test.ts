import { describe, it } from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_CONFIG,
  MAX_HITS,
  exportFilename,
  findAll,
  findLineHits,
  messageText,
  parseConfigText,
  roleOf,
  searchSession,
  slugify,
  stripJsonc,
  textOf,
  transcriptOf,
  type ChatRecord,
} from "./opencode-find-core.ts"

describe("textOf and roleOf", () => {
  it("extracts text from standard and v2 part payloads while excluding tool parts", () => {
    assert.equal(textOf(undefined), "")
    assert.equal(textOf({ type: "text", text: "hello" }), "hello")
    assert.equal(textOf({ type: "reasoning", text: "thinking" }), "thinking")
    assert.equal(textOf({ type: "tool", text: "secret tool output" }), "")
    assert.equal(textOf({ type: "custom", content: "alt payload" } as unknown as { type?: string; text?: string }), "alt payload")
    assert.equal(textOf({ type: "empty", text: "" }), "")
  })

  it("normalizes user, assistant, agent, custom, and missing roles", () => {
    assert.equal(roleOf({ role: "USER" }), "user")
    assert.equal(roleOf({ type: "user", agent: "user" }), "user")
    assert.equal(roleOf({ role: "assistant" }), "assistant")
    assert.equal(roleOf({ agent: "coding-agent" }), "assistant")
    assert.equal(roleOf({ role: "system" }), "system")
    assert.equal(roleOf(undefined), "assistant")
  })
})

describe("findAll and findLineHits", () => {
  it("handles smartcase, non-overlapping matches, cap, and empty query", () => {
    assert.deepEqual(findAll("Hello world", ""), [])
    assert.deepEqual(findAll("Hello world WORLD", "world"), [6, 12])
    assert.deepEqual(findAll("Hello world WORLD", "WORLD"), [12])
    assert.deepEqual(findAll("aaaa", "aa"), [0, 2])
    assert.deepEqual(findAll("aaa", "aa"), [0])
    assert.deepEqual(findAll("a a a a", "a", 2), [0, 2])
  })

  it("returns 1-based line hits respecting smartcase", () => {
    assert.deepEqual(findLineHits("foo bar\nbaz\nFOO qux", "foo"), [
      { line: 1, text: "foo bar" },
      { line: 3, text: "FOO qux" },
    ])
    assert.deepEqual(findLineHits("foo bar\nbaz\nFOO qux", "FOO"), [{ line: 3, text: "FOO qux" }])
    assert.deepEqual(findLineHits("foo bar", ""), [])
  })
})

describe("searchSession, messageText, and transcriptOf", () => {
  const records: ChatRecord[] = [
    {
      info: { id: "m1", role: "user" },
      parts: [{ type: "text", text: "Hello World\nsecond line\nthird" }],
    },
    {
      info: { id: "m2", role: "assistant" },
      parts: [
        { type: "reasoning", text: "thinking about world" },
        { type: "text", text: "ANSWER: World is big" },
        { type: "tool", text: "ignored tool output world" },
      ],
    },
  ]

  it("searches text and reasoning parts, excludes tool parts, and enforces smartcase", () => {
    const low = searchSession(records, "world")
    assert.equal(low.length, 3)
    const cap = searchSession(records, "World")
    assert.equal(cap.length, 2)
    assert.deepEqual(searchSession(records, "zzz"), [])
    assert.deepEqual(searchSession(records, ""), [])
  })

  it("computes line numbers, context window, and long-line truncation", () => {
    const hit = searchSession(records, "second")[0]
    assert.ok(hit)
    assert.equal(hit.line, 2)
    assert.equal(hit.snippet, "second line")
    assert.ok(hit.context.includes("Hello World") && hit.context.includes("third"))

    const longRec: ChatRecord[] = [
      {
        info: { id: "long", role: "assistant" },
        parts: [{ type: "text", text: "x".repeat(2000) + "needle" + "y".repeat(2000) }],
      },
    ]
    const longHit = searchSession(longRec, "needle")[0]
    assert.ok(longHit)
    assert.ok(longHit.context.length <= 500 && longHit.context.includes("needle"))
    assert.ok(longHit.snippet.length <= 500 && longHit.snippet.includes("needle"))
  })

  it("builds message text and formatted transcript", () => {
    assert.equal(messageText(undefined), "")
    assert.equal(messageText(records[1]), "thinking about world\nANSWER: World is big")
    const transcript = transcriptOf(records)
    assert.ok(transcript.includes("── USER ──"))
    assert.ok(transcript.includes("── ASSISTANT ──"))
    assert.ok(!transcript.includes("ignored tool output"))
  })
})

describe("stripJsonc, parseConfigText, slugify, and exportFilename", () => {
  it("strips line and block comments while preserving string literals", () => {
    const raw = '{"a": 1, // line comment\n"b": "http://example.com /* keep */" /* block */}'
    assert.equal(stripJsonc(raw), '{"a": 1, \n"b": "http://example.com /* keep */" }')
  })

  it("parses valid JSONC config, falls back on invalid field values, and throws on malformed JSON", () => {
    const cfg = parseConfigText('{\n// shortcut\n"keybind": "ctrl+k",\n"exportDir": "home",\n"maxHits": 50\n}')
    assert.deepEqual(cfg, { keybind: "ctrl+k", exportDir: "home", maxHits: 50 })

    const fallback = parseConfigText('{"keybind": "", "exportDir": "", "maxHits": -3}')
    assert.deepEqual(fallback, { ...DEFAULT_CONFIG, maxHits: MAX_HITS })

    const nonInt = parseConfigText('{"maxHits": 12.5}')
    assert.equal(nonInt.maxHits, MAX_HITS)

    assert.throws(() => parseConfigText("{invalid json"))
  })

  it("slugifies titles and builds deterministic export filenames", () => {
    assert.equal(slugify("Search plugin for opencode chat!"), "search-plugin-for-opencode-chat")
    assert.equal(slugify("   !!!   "), "chat")
    assert.equal(slugify("a".repeat(60)).length, 40)
    assert.equal(exportFilename("My Chat", "ses_abcdef123456"), "my-chat-ses_abcd.txt")
    assert.equal(exportFilename(undefined, "1234567890"), "chat-12345678.txt")
  })
})
