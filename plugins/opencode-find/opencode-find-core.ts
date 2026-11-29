// Pure search logic for the opencode-find TUI plugin.
// No UI imports here so it can be run directly: `node plugins/opencode-find-core.ts`

export type ChatPart = { type?: string; text?: string }
export type ChatInfo = { id?: string; role?: string }
export type ChatRecord = { info: ChatInfo; parts: ChatPart[] }

export const MAX_HITS = 200
const CONTEXT_LINES = 2

export type Hit = {
  key: string
  messageID: string
  role: string
  line: number
  snippet: string
  context: string
}

export function textOf(part: ChatPart | undefined): string {
  if (!part) return ""
  const p = part as Record<string, unknown>
  // v2 part shapes vary (text, reasoning, content blocks); accept any
  // string payload rather than silently skipping unknown type names.
  // Tool parts are still excluded by the caller via type check below.
  if (p.type === "tool") return ""
  for (const key of ["text", "content", "data", "value", "input"]) {
    const v = p[key]
    if (typeof v === "string" && v) return v
  }
  return ""
}

// Literal, non-overlapping matches. Smartcase: an uppercase query char makes it case-sensitive.
export function findAll(text: string, query: string, cap = MAX_HITS): number[] {
  if (!query) return []
  const sensitive = /[A-Z]/.test(query)
  const hay = sensitive ? text : text.toLowerCase()
  const needle = sensitive ? query : query.toLowerCase()
  const out: number[] = []
  let from = 0
  while (out.length < cap) {
    const i = hay.indexOf(needle, from)
    if (i < 0) break
    out.push(i)
    from = i + Math.max(1, needle.length)
  }
  return out
}

function lineAround(text: string, index: number, len: number, lines = CONTEXT_LINES) {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1
  const nl = text.indexOf("\n", index + len)
  const lineEnd = nl < 0 ? text.length : nl
  let snippet = text.slice(lineStart, lineEnd).trim()
  snippet = windowAround(snippet, index - lineStart)

  let from = lineStart
  for (let n = 0; n < lines; n++) {
    const prev = text.lastIndexOf("\n", from - 2)
    if (prev < 0) {
      from = 0
      break
    }
    from = prev + 1
  }
  let to = lineEnd
  for (let n = 0; n < lines; n++) {
    const next = text.indexOf("\n", to + 1)
    if (next < 0) {
      to = text.length
      break
    }
    to = next
  }
  let context = text.slice(from, to).trim()
  context = windowAround(context, index - from)
  return { snippet, context }
}

// Long unwrapped lines (e.g. a whole reply with no newlines) would otherwise
// make the context the entire message, duplicating the dialog body and pushing
// the footer off-screen. Window it around the match instead.
const CONTEXT_CHARS = 480
function windowAround(s: string, rel: number): string {
  if (s.length <= CONTEXT_CHARS) return s
  let start = Math.max(0, Math.floor(rel - CONTEXT_CHARS / 2))
  let end = start + CONTEXT_CHARS
  if (end > s.length) {
    end = s.length
    start = Math.max(0, end - CONTEXT_CHARS)
  }
  return (start > 0 ? "… " : "") + s.slice(start, end).trim() + (end < s.length ? " …" : "")
}

export function searchSession(records: ChatRecord[], query: string, cap = MAX_HITS): Hit[] {
  const hits: Hit[] = []
  if (!query) return hits
  for (let mi = 0; mi < records.length && hits.length < cap; mi++) {
    const rec = records[mi]
    const role = roleOf(rec.info)
    const messageID = rec.info?.id ?? `msg-${mi}`
    for (let pi = 0; pi < rec.parts.length && hits.length < cap; pi++) {
      const text = textOf(rec.parts[pi])
      if (!text) continue
      for (const at of findAll(text, query, cap - hits.length)) {
        const { snippet, context } = lineAround(text, at, query.length)
        const line = text.slice(0, at).split("\n").length
        hits.push({ key: `${mi}:${pi}:${at}`, messageID, role, line, snippet, context })
      }
    }
  }
  return hits
}

export function roleOf(info: any): string {
  const raw = info?.role ?? info?.type ?? info?.agent
  if (typeof raw === "string") {
    const low = raw.toLowerCase()
    if (low.includes("user")) return "user"
    if (low.includes("assistant") || low.includes("agent")) return "assistant"
    return low
  }
  return "assistant"
}

export function messageText(record: ChatRecord | undefined): string {
  if (!record) return ""
  return record.parts
    .map((p) => textOf(p))
    .filter(Boolean)
    .join("\n")
    .trim()
}

export function transcriptOf(records: ChatRecord[]): string {
  const out: string[] = []
  for (const rec of records) {
    const body = messageText(rec)
    if (!body) continue
    out.push(`── ${roleOf(rec.info) === "user" ? "USER" : "ASSISTANT"} ──`)
    out.push(body)
    out.push("")
  }
  return out.join("\n").trim()
}

export type OpencodeFindConfig = {
  keybind: string
  exportDir: string
  maxHits: number
}

export const DEFAULT_CONFIG: OpencodeFindConfig = {
  keybind: "ctrl+f",
  exportDir: "project",
  maxHits: MAX_HITS,
}

// Minimal JSONC stripper (no deps): removes // and /* */ comments outside strings.
export function stripJsonc(text: string): string {
  let out = ""
  let i = 0
  let quote: string | null = null
  while (i < text.length) {
    const c = text[i]
    const n = text[i + 1]
    if (quote) {
      out += c
      if (c === "\\") {
        out += n ?? ""
        i += 2
        continue
      }
      if (c === quote) quote = null
      i++
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      out += c
      i++
      continue
    }
    if (c === "/" && n === "/") {
      while (i < text.length && text[i] !== "\n") i++
      continue
    }
    if (c === "/" && n === "*") {
      i += 2
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++
      i += 2
      continue
    }
    out += c
    i++
  }
  return out
}

// Throws on invalid JSON — caller catches and falls back to DEFAULT_CONFIG.
export function parseConfigText(text: string): OpencodeFindConfig {
  const raw = JSON.parse(stripJsonc(text)) as Partial<OpencodeFindConfig>
  return {
    keybind:
      typeof raw.keybind === "string" && raw.keybind ? raw.keybind : DEFAULT_CONFIG.keybind,
    exportDir:
      typeof raw.exportDir === "string" && raw.exportDir
        ? raw.exportDir
        : DEFAULT_CONFIG.exportDir,
    maxHits:
      Number.isInteger(raw.maxHits) && (raw.maxHits as number) > 0
        ? (raw.maxHits as number)
        : DEFAULT_CONFIG.maxHits,
  }
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "chat"
  )
}

export function exportFilename(title: string | undefined, sessionID: string): string {
  return `${slugify(title ?? "")}-${sessionID.slice(0, 8)}.txt`
}

export type LineHit = { line: number; text: string }

// Lines containing a literal smartcase match (1-based line numbers).
export function findLineHits(text: string, query: string): LineHit[] {
  if (!query) return []
  const out: LineHit[] = []
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    if (findAll(lines[i], query, 1).length > 0) out.push({ line: i + 1, text: lines[i] })
  }
  return out
}

function check(cond: boolean, msg: string) {
  if (!cond) throw new Error(`opencode-find-core self-check failed: ${msg}`)
}

if ((import.meta as ImportMeta & { main?: boolean }).main) {
  const records: ChatRecord[] = [
    { info: { id: "m1", role: "user" }, parts: [{ type: "text", text: "Hello World\nsecond line\nthird" }] },
    {
      info: { id: "m2", role: "assistant" },
      parts: [
        { type: "reasoning", text: "thinking about world" },
        { type: "text", text: "ANSWER: World is big" },
        { type: "tool", text: "ignored tool output world" },
      ],
    },
  ]

  check(searchSession(records, "world").length === 3, "lowercase world matches text+reasoning, not tool")
  check(searchSession(records, "World").length === 2, "smartcase: uppercase query is case-sensitive")
  check(searchSession(records, "zzz").length === 0, "no match yields no hits")
  check(searchSession(records, "").length === 0, "empty query yields no hits")
  check(findAll("aaaa", "aa").length === 2, "matches are non-overlapping")
  check(findAll("aaa", "aa").length === 1, "trailing partial overlap ignored")
  check(messageText(records[1]) === "thinking about world\nANSWER: World is big", "messageText joins text+reasoning")

  const hit = searchSession(records, "second")[0]
  check(!!hit && hit.line === 2, `line number is 2 (got ${hit?.line})`)
  check(!!hit && hit.context.includes("Hello World") && hit.context.includes("third"), "context spans +/-2 lines")
  check(!!hit && hit.snippet === "second line", `snippet is the match line (got ${JSON.stringify(hit?.snippet)})`)

  const t = transcriptOf(records)
  check(t.includes("USER") && t.includes("ASSISTANT"), "transcript has role headers")
  // v2 shape: user message carries no info.role (role lives in type/agent).
  const v2user: ChatRecord[] = [
    { info: { id: "u1", type: "user", agent: "user" }, parts: [{ type: "text", text: "two bars" }] } as any,
  ]
  check(transcriptOf(v2user).startsWith("── USER ──"), "transcript labels role-less user message USER")
  check(t.includes("ANSWER: World is big"), "transcript includes assistant text")
  check(!t.includes("ignored tool output"), "transcript excludes tool parts")

  check(
    stripJsonc('{"a": 1, // comment\n"b": "x//y" /* block */}') === '{"a": 1, \n"b": "x//y" }',
    `jsonc strip keeps strings, drops comments (got ${JSON.stringify(stripJsonc('{"a": 1, // c}'))})`,
  )
  const cfg = parseConfigText('{\n// shortcut\n"keybind": "ctrl+k",\n"maxHits": 50\n}')
  check(cfg.keybind === "ctrl+k", "config reads keybind")
  check(cfg.maxHits === 50, "config reads maxHits")
  check(cfg.exportDir === "project", "config defaults exportDir")
  const bad: OpencodeFindConfig = parseConfigText('{"keybind": "", "maxHits": -3}')
  check(bad.keybind === "ctrl+f" && bad.maxHits === MAX_HITS, "config rejects bad values")
  let threw = false
  try {
    parseConfigText("{oops")
  } catch {
    threw = true
  }
  check(threw, "config throws on invalid JSON so caller can fall back")
  check(slugify("Search plugin for opencode chat!") === "search-plugin-for-opencode-chat", "slugify")
  check(slugify("") === "chat", "slugify empty falls back")
  check(
    exportFilename("My Chat", "ses_abcdef123456") === "my-chat-ses_abcd.txt",
    "export filename",
  )
  const lh = findLineHits("foo bar\nbaz\nFOO qux", "foo")
  check(lh.length === 2 && lh[0].line === 1 && lh[1].line === 3, "line hits with 1-based numbers")
  check(findLineHits("foo bar\nbaz", "Foo").length === 0, "line hits respect smartcase")
  check(findLineHits("abc", "").length === 0, "line hits need a query")
  const longHit = searchSession(
    [{ info: { id: "m1", role: "assistant" }, parts: [{ type: "text", text: "x".repeat(2000) + "needle" + "y".repeat(2000) }] } as any],
    "needle",
  )[0]
  check(!!longHit && longHit.context.length <= 500 && longHit.context.includes("needle"), "long-line context is windowed")
  check(longHit.snippet.length <= 500, "long-line snippet is windowed")

  console.log("opencode-find-core self-check passed")
}

// No-op plugin export: this file is a shared logic module imported by
// opencode-find.tsx, but opencode's loader also probes it as a plugin and
// requires a function export ("Plugin export is not a function" otherwise).
export const OpencodeFindCorePlugin = async () => ({})
