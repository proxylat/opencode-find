/**
 * opencode-find — in-session find for the opencode TUI (v2).
 *
 * Ctrl+F (or /find) opens a query prompt, then lists every match in the
 * current session's messages with ~2 lines of context. /chattext opens the
 * full chat transcript in memory (nothing is written to disk).
 */
/** @jsxImportSource @opentui/solid */

import { For, Show, createSignal } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join } from "node:path"
// NOTE: `@opencode/plugin/tui` is intentionally NOT imported — the package is
// not resolvable from this directory (same reason rtk.ts avoids
// `@opencode/plugin`). The v2 loader only decodes the `{ id, setup }` shape,
// so a plain object works without `Plugin.define` (identity wrapper).
import {
  DEFAULT_CONFIG,
  exportFilename,
  findLineHits,
  messageText,
  parseConfigText,
  searchSession,
  transcriptOf,
  type OpencodeFindConfig,
  type ChatRecord,
  type Hit,
} from "./opencode-find-core"

const ID = "opencode-find"

// v2 theme tokens are nested (theme.text.base); v1 used flat names
// (theme.textMuted). T() resolves nested-first, flat-fallback, so the plugin
// renders on both shapes. Unknown tokens resolve to undefined (default color),
// never a crash from passing an object as a color.
function T(api: Ctx): any {
  const t: any = api?.theme ?? {}
  // v2 themes nest tokens as { dark, light } objects; unwrap to a string
  // (dark first) so colors resolve instead of falling back to default white.
  const pick = (v: any): string | undefined =>
    typeof v === "string" ? v : typeof v?.dark === "string" ? v.dark : typeof v?.light === "string" ? v.light : undefined
  const s = (...vs: any[]) => {
    for (const v of vs) {
      const p = pick(v)
      if (typeof p === "string") return p
    }
    return undefined
  }
  const text = s(t.text?.base, t.text)
  const muted = s(t.text?.muted, t.textMuted, text)
  return {
    primary: s(t.primary, t.accent, text),
    text,
    textMuted: muted,
    muted,
    backgroundElement: s(t.backgroundElement, t.background?.element),
    borderSubtle: s(t.borderSubtle, t.border?.subtle),
    selectedListItemText: s(t.selectedListItemText, t.selected?.listItemText, text),
    warning: s(t.warning, t.text?.base, text),
  }
}

// v2: context type is large and generated; `any` keeps the port logic-only.
type Ctx = any

function activeSessionID(api: Ctx): string | undefined {
  // v2 TUI shape (per DCP lib/tui/data.ts): api.route.current = { name, params.sessionID }.
  // Keep ui.router + data.location reads as fallbacks for other host shapes.
  const current = ((api as any)?.route?.current ?? (api as any)?.ui?.router?.current?.()) as
    | { type?: string; name?: string; sessionID?: unknown; params?: { sessionID?: unknown } }
    | undefined
  if (!current) return undefined
  if (typeof current.sessionID === "string") return current.sessionID
  if (current.type === "session" || current.name === "session") {
    const sid = (current.params as { sessionID?: unknown } | undefined)?.sessionID
    return typeof sid === "string" ? sid : undefined
  }
  return undefined
}

function readRecords(api: Ctx, sessionID: string): ChatRecord[] {
  // v2 TUI shape (per DCP lib/tui/data.ts): api.state.session.messages(sessionID)
  // gives message infos, api.state.part(info.id) gives parts. Older guessed
  // accessor api.data.session.message.list() does not exist on the TUI host
  // and yields zero records — which is why search never matched.
  try {
    const st = (api as any)?.state
    if (st?.session && typeof st.session.messages === "function") {
      const messages = (st.session.messages(sessionID) ?? []) as any[]
      const getParts = typeof st.part === "function" ? st.part.bind(st) : undefined
      return messages.map((info: any) => ({
        info,
        parts: normalizeParts(getParts ? getParts(info?.id) : undefined, info),
      }))
    }
  } catch {}
  try {
    const messages = ((api as any)?.data?.session?.message?.list?.(sessionID) ?? []) as any[]
    return messages.map((info: any) => ({
      info,
      parts: normalizeParts(undefined, info),
    }))
  } catch {}
  return []
}

// v2 message shape (from live debug: keys=id,time,type,agent,model,content,
// finish,providerState): text lives in `content`, not `parts`. content may be
// a string or an array of blocks; wrap strings as pseudo-parts so textOf works.
function normalizeParts(explicit: unknown, info: any): any[] {
  if (Array.isArray(explicit) && explicit.length > 0) return explicit as any[]
  if (Array.isArray(info?.parts) && info.parts.length > 0) return info.parts as any[]
  const content = info?.content
  if (Array.isArray(content)) return content as any[]
  if (typeof content === "string" && content) return [{ type: "text", text: content }]
  for (const key of ["text", "body", "data", "value", "input"]) {
    const v = info?.[key]
    if (typeof v === "string" && v) return [{ type: "text", text: v }]
  }
  return (explicit as any[]) ?? []
}

function Frame(props: {
  api: Ctx
  eyebrow: string
  title?: string
  children: any
  left?: any
}) {
  const theme = () => T(props.api)
  return (
    <box paddingLeft={3} paddingRight={3} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <box flexDirection="column">
          <text fg={theme().primary} attributes={TextAttributes.BOLD}>
            {props.eyebrow}
          </text>
          {props.title ? (
            <text fg={theme().text} attributes={TextAttributes.BOLD}>
              {props.title}
            </text>
          ) : null}
        </box>
        <text fg={theme().textMuted} onMouseUp={() => props.api.ui.dialog.clear()}>
          esc
        </text>
      </box>
      <box height={1} border={["bottom"]} borderColor={theme().borderSubtle} />
      {props.children}
      <box flexDirection="row" justifyContent="space-between" paddingTop={1}>
        <box>{props.left}</box>
        <Button api={props.api} label="close" primary onClick={() => props.api.ui.dialog.clear()} />
      </box>
    </box>
  )
}

function Button(props: {
  api: Ctx
  label: string
  onClick: () => void
  primary?: boolean
}) {
  const theme = () => T(props.api)
  const primary = () => props.primary ?? false
  return (
    <box
      paddingLeft={2}
      paddingRight={2}
      backgroundColor={primary() ? theme().primary : theme().backgroundElement}
      onMouseUp={props.onClick}
    >
      <text fg={primary() ? theme().selectedListItemText : theme().text}>{props.label}</text>
    </box>
  )
}

// Keep the fixed viewport short so header + body + footer fit inside the
// dialog on typical terminal heights; 24 rows pushed the footer off-screen.
const VIEW_HEIGHT = 12

export function FindPrompt(props: {
  api: Ctx
  initial?: string
  onSearch: (query: string) => void
  onCancel: () => void
}) {
  const theme = () => T(props.api)
  const [value, setValue] = createSignal(props.initial ?? "")
  let ref: { value: string } | undefined
  const clear = () => {
    setValue("")
    if (ref) ref.value = ""
  }
  return (
    <Frame
      api={props.api}
      eyebrow="opencode-find"
      title="Find in chat"
      left={
        <box flexDirection="row" gap={1}>
          <Button api={props.api} label="find" primary onClick={() => props.onSearch(value())} />
          <Button api={props.api} label="cancel" onClick={props.onCancel} />
        </box>
      }
    >
      {/* No bottom border here: the Frame divider above is the only separator. */}
      <box flexDirection="row" gap={1}>
        <box flexGrow={1}>
          <input
            focused
            value={props.initial ?? ""}
            placeholder="search this chat…"
            onInput={(v: string) => setValue(v)}
            onSubmit={() => props.onSearch(value())}
            ref={(el: unknown) => {
              ref = el as { value: string }
            }}
          />
        </box>
        <text fg={theme().textMuted} onMouseUp={clear}>
          ✕
        </text>
      </box>
    </Frame>
  )
}

export function Results(props: {
  api: Ctx
  query: string
  hits: Hit[]
  onPick: (hit: Hit) => void
}) {
  // NOTE: api.ui.DialogSelect has no documented v2 equivalent. Kept via an
  // untyped read so the results list keeps its footer/description rendering;
  // if absent at runtime, fall back to the promise-based dialog.select.
  const DialogSelect = (props.api.ui as any).DialogSelect
  const [index, setIndex] = createSignal(0)
  const total = () => props.hits.length
  const title = () => `“${props.query}” — ${Math.min(index() + 1, total())}/${total()}`
  if (!DialogSelect) {
    const api = props.api
    const hits = props.hits
    queueMicrotask(async () => {
      const pick = await api.ui.dialog.select({
        title: title(),
        options: hits.map((hit) => ({
          title: `${hit.role} · ${hit.snippet || "(match)"}`,
          value: hit.key,
          description: hit.context.replace(/\s*\n\s*/g, " ⏎ "),
        })),
      })
      const hit = hits.find((h) => h.key === (pick as unknown as string))
      if (hit) props.onPick(hit)
    })
    return null as any
  }
  return (
    <DialogSelect
      title={title()}
      skipFilter
      options={props.hits.map((hit) => ({
        title: `${hit.role} · ${hit.snippet || "(match)"}`,
        value: hit.key,
        description: hit.context.replace(/\s*\n\s*/g, " ⏎ "),
        footer: `line ${hit.line}`,
      }))}
      onMove={(option: any) => setIndex(props.hits.findIndex((h) => h.key === option.value))}
      onSelect={(option: any) => {
        const hit = props.hits.find((h) => h.key === option.value)
        if (hit) props.onPick(hit)
      }}
    />
  )
}

export function MessageDialog(props: {
  api: Ctx
  hit: Hit
  body: string
  onBack: () => void
}) {
  const theme = () => T(props.api)
  // Anchor, not an excerpt: the full text is below, so showing the ±2-line
  // Message text is intentionally NOT repeated here: the title already
  // carries role + line and the scrollbox below shows the full body.
  // Any excerpt above the divider shares words with the body and reads
  // as a duplicated message.
  return (
    <Frame
      api={props.api}
      eyebrow="opencode-find · message"
      title={`${props.hit.role} · line ${props.hit.line}`}
      left={<Button api={props.api} label="back" onClick={props.onBack} />}
    >
      <scrollbox height={VIEW_HEIGHT} scrollY focusable>
        <text fg={theme().text}>{props.body || "(no text)"}</text>
      </scrollbox>
    </Frame>
  )
}

export function FullTextDialog(props: {
  api: Ctx
  sessionID: string
  records: ChatRecord[]
  onExport: () => void
}) {
  const theme = () => T(props.api)
  const full = () => transcriptOf(props.records)
  const [query, setQuery] = createSignal("")
  const [active, setActive] = createSignal(0)
  const matches = () => findLineHits(full(), query())
  let scrollRef: { scrollChildIntoView?: (id: string) => void } | undefined

  const jump = (index: number) => {
    const list = matches()
    if (list.length === 0) return
    const next = (index + list.length) % list.length
    setActive(next)
    try {
      scrollRef?.scrollChildIntoView?.(`opencode-find-line-${list[next].line}`)
    } catch {
      // ponytail: no fallback; grep list still shows every match.
    }
  }
  const onType = (v: string) => {
    setQuery(v)
    setActive(0)
    // Let the match rows mount before scrolling to the first one.
    setTimeout(() => jump(0), 0)
  }
  const clearFind = () => setQuery("")

  // Transcript separators (`── USER ──` / `── ASSISTANT ──`, emitted by
  // transcriptOf) get role colors so the two sides are easy to tell apart.
  const isUserSep = (line: string) => line.trim() === "── USER ──"
  const isAsstSep = (line: string) => line.trim() === "── ASSISTANT ──"
  const sepColor = (line: string): string | undefined =>
    isUserSep(line) ? theme().primary : isAsstSep(line) ? theme().warning : undefined

  return (
    <Frame
      api={props.api}
      eyebrow="opencode-find · full text"
      title={`${props.sessionID.slice(0, 8)} · ${props.records.length} messages (in memory, not written)`}
      left={
        <box flexDirection="row" gap={1}>
          <Button api={props.api} label="Export" primary onClick={props.onExport} />
          <Show when={query()}>
            <Button api={props.api} label="‹ prev" onClick={() => jump(active() - 1)} />
            <Button api={props.api} label="next ›" onClick={() => jump(active() + 1)} />
            <text fg={theme().textMuted}>
              {matches().length === 0 ? "no lines" : `${active() + 1}/${matches().length}`}
            </text>
          </Show>
        </box>
      }
    >
      {/* No bottom border here: the Frame divider above is the only separator. */}
      <box flexDirection="row" gap={1}>
        <box flexGrow={1}>
          <input
            focused
            placeholder="find in transcript…"
            onInput={onType}
            onSubmit={(v: unknown) => onType(typeof v === "string" ? v : query())}
          />
        </box>
        <text fg={theme().textMuted} onMouseUp={clearFind}>
          ✕
        </text>
      </box>
      <scrollbox
        height={VIEW_HEIGHT}
        scrollY
        focusable
        ref={(el: unknown) => {
          scrollRef = el as { scrollChildIntoView?: (id: string) => void }
        }}
      >
        <Show
          when={query()}
          fallback={
            <Show when={full()} fallback={<text fg={theme().text}>(no text in this chat yet)</text>}>
              <For each={full().split("\n")}>
                {(line) => (
                  <text
                    fg={sepColor(line) ?? theme().text}
                    {...(sepColor(line) ? { attributes: TextAttributes.BOLD } : {})}
                  >
                    {line || " "}
                  </text>
                )}
              </For>
            </Show>
          }
        >
          <Show
            when={matches().length > 0}
            fallback={<text fg={theme().textMuted}>(no lines match)</text>}
          >
            <For each={matches()}>
              {(m, i) => (
                <box
                  id={`opencode-find-line-${m.line}`}
                  {...(i() === active() ? { backgroundColor: theme().backgroundElement } : {})}
                  onMouseUp={() => jump(i())}
                >
                  <text fg={i() === active() ? theme().warning : (sepColor(m.text) ?? theme().text)}>
                    {m.line}: {m.text || " "}
                  </text>
                </box>
              )}
            </For>
          </Show>
        </Show>
      </scrollbox>
    </Frame>
  )
}

function loadOpencodeFindConfig(
  pluginTarget: string | undefined,
  warn: (message: string) => void,
): OpencodeFindConfig {
  const candidates = [
    pluginTarget ? join(dirname(pluginTarget), "opencode-find.jsonc") : undefined,
    join(homedir(), ".config", "opencode", "opencode-find.jsonc"),
  ].filter((f): f is string => !!f)
  for (const file of candidates) {
    let text: string
    try {
      text = readFileSync(file, "utf8")
    } catch {
      continue
    }
    try {
      return parseConfigText(text)
    } catch {
      warn(`opencode-find: ignoring invalid config at ${file}`)
      return { ...DEFAULT_CONFIG }
    }
  }
  return { ...DEFAULT_CONFIG }
}

const plugin = {
  id: ID,
  setup(api: Ctx) {
    // Config load is the only unguarded host access in setup: api.options may
    // not exist on every host context shape, and a throwing warn callback
    // would kill setup before any command registers. Fall back silently.
    let config: OpencodeFindConfig
    try {
      const target = (api as any)?.options as { target?: unknown } | undefined
      config = loadOpencodeFindConfig(
        typeof target?.target === "string" ? (target.target as string) : undefined,
        () => {},
      )
    } catch {
      config = { ...DEFAULT_CONFIG }
    }
    let lastQuery = ""

    const close = () => api.ui.dialog.clear()

    const sessionTitle = (sessionID: string): string | undefined => {
      try {
        return api.data.session.get(sessionID)?.title as string | undefined
      } catch {
        return undefined
      }
    }

    const screen = (sessionID: string, query: string, hits: Hit[], records: ChatRecord[]) => {
      const openMessage = (hit: Hit) => {
        const rec = records.find((r, i) => (r.info?.id ?? `msg-${i}`) === hit.messageID)
        api.ui.dialog.set({ size: "large", centered: true })
        api.ui.dialog.show(() => (
          <MessageDialog
            api={api}
            hit={hit}
            body={messageText(rec)}
            onBack={() => screen(sessionID, query, hits, records)}
          />
        ))
      }
      api.ui.dialog.set({ size: "large", centered: true })
      api.ui.dialog.show(() => <Results api={api} query={query} hits={hits} onPick={openMessage} />)
    }

    const run = (sessionID: string, raw: string) => {
      const query = raw || lastQuery
      if (!query) {
        prompt(sessionID)
        return
      }
      lastQuery = query
      const records = readRecords(api, sessionID)
      const hits = searchSession(records, query, config.maxHits)
      if (hits.length === 0) {
        api.ui.toast.show({ variant: "info", message: `No matches for “${query}” (${records.length} messages searched)` })
        prompt(sessionID)
        return
      }
      if (hits.length >= config.maxHits) {
        api.ui.toast.show({ variant: "warning", message: `Showing first ${config.maxHits} matches` })
      }
      screen(sessionID, query, hits, records)
    }

    const prompt = (sessionID: string) => {
      api.ui.dialog.set({ size: "large", centered: true })
      api.ui.dialog.show(() => (
        <FindPrompt
          api={api}
          initial={lastQuery}
          onSearch={(value) => run(sessionID, value)}
          onCancel={close}
        />
      ))
    }

    const openFind = (sessionID?: string) => {
      const sid = sessionID ?? activeSessionID(api)
      if (!sid) {
        api.ui.toast.show({ variant: "warning", message: "Open a session first" })
        return
      }
      prompt(sid)
    }

    const exportTranscript = (sessionID: string, records: ChatRecord[]) => {
      const baseDir = api.location?.directory ?? api.data.location.default()?.directory ?? "."
      const dir =
        config.exportDir === "project"
          ? join(baseDir, ".opencode", "chats")
          : isAbsolute(config.exportDir)
            ? config.exportDir
            : join(baseDir, config.exportDir)
      try {
        mkdirSync(dir, { recursive: true })
        const file = join(dir, exportFilename(sessionTitle(sessionID), sessionID))
        writeFileSync(file, `${transcriptOf(records)}\n`, "utf8")
        api.ui.toast.show({ variant: "info", message: `Exported ${file}` })
      } catch (error) {
        api.ui.toast.show({ variant: "warning", message: `Export failed: ${String(error)}` })
      }
    }

    const openFullText = (sessionID?: string) => {
      const sid = sessionID ?? activeSessionID(api)
      if (!sid) {
        api.ui.toast.show({ variant: "warning", message: "Open a session first" })
        return
      }
      const records = readRecords(api, sid)
      api.ui.dialog.set({ size: "large", centered: true })
      api.ui.dialog.show(() => (
        <FullTextDialog
          api={api}
          sessionID={sid}
          records={records}
          onExport={() => exportTranscript(sid, records)}
        />
      ))
    }

    // Slash commands (/find, /chattext) intentionally not registered: the
    // prompt.footer icons are the only entry points.

    // Slot is best-effort: if the host has no such slot, the commands above
    // must still work, so a slot failure can never kill setup.
    try {
      api.ui.slot({
        append: "prompt.footer",
        render: ({ sessionID }: any) => (
          <box flexDirection="row" gap={1}>
            <text fg={T(api).muted} onMouseUp={() => openFind(sessionID)}>
              ⌕
            </text>
            <text fg={T(api).muted} onMouseUp={() => openFullText(sessionID)}>
              ≡
            </text>
          </box>
        ),
      })
    } catch {}
  },
  // Dual entry mirroring @tarquinen/opencode-dcp@3.2.0 ({ id, setup, tui }):
  // the v2 TUI host may invoke either `setup` or the legacy `tui` module
  // function. Both funnel into the same implementation.
  async tui(api: Ctx) {
    return (plugin as any).setup(api)
  },
}

export default plugin
