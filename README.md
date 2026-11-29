# opencode-find

In-session find for the [opencode](https://opencode.ai) TUI: `Ctrl+F` /
`/find` searches every message in the current chat, `/chattext` opens the
full transcript with its own find-to-jump, and `Export` saves it on
demand. Zero new dependencies — Solid + `@opentui`, styled with the native
opencode theme.

## Why?

Long opencode sessions bury the answer three hundred messages up, and the TUI
has no `Ctrl+F`. Scrolling by hand is slow and lossy. **opencode-find**
gives you browser-style find over the chat you're in: query → match list with
context → open the message, plus a full-transcript view you can search inside
and export when you need it on disk.

## How does it work?

The TUI plugin API exposes the live session (`state.session.messages` +
`state.part`) but no viewport scroll, so everything happens in native dialogs:

```text
          YOU PRESS Ctrl+F (or /find)

                   │
                   ▼
       ┌──────────────────────┐
       │  FindPrompt          │
       │  input + ✕ to clear  │
       └──────────────────────┘
                   │ Enter
                   ▼
       ┌──────────────────────┐
       │  Results (Dialog‐    │
       │  Select, “q” — N/M)  │─── type: native narrowing
       │  role · snippet ±2   │
       └──────────────────────┘
                   │ Enter
                   ▼
       ┌──────────────────────┐
       │  MessageDialog       │
       │  match context +     │
       │  full message, back  │
       └──────────────────────┘

          /chattext (or ≡ glyph)

                   ▼
       ┌──────────────────────┐
       │  FullTextDialog      │
       │  transcript (memory) │
       │  + find row → jumps  │
       │  popup viewport to   │
       │  match (k/n, prev /  │
       │  next, click a line) │
       │  + Export btn         │
       └──────────────────────┘
```

Search semantics: literal match, **smartcase** (any uppercase letter ⇒
case-sensitive), covers `text` + `reasoning` parts, skips tool output.
Pure logic lives in `opencode-find-core.ts` (no UI imports) with a built-in
self-check.

## Install

```sh
./install.sh
```

Then restart the opencode TUI. Re-run after editing sources here. The plugin
owns its folder: `~/.config/opencode/plugins/opencode-find/` (`opencode-find.tsx`,
`opencode-find-core.ts`, `opencode-find.jsonc.example`).

Manual install (same result):

```bash
mkdir -p ~/.config/opencode/plugins/opencode-find
cp plugins/opencode-find/opencode-find.tsx plugins/opencode-find/opencode-find-core.ts \
  plugins/opencode-find/opencode-find.jsonc.example ~/.config/opencode/plugins/opencode-find/
```

## Usage

| Action | How |
|---|---|
| Find in current chat | `Ctrl+F` or `/find` (palette: “Find in chat”) |
| Full chat transcript | `/chattext` (palette: “Chat full text”), or `⌕` / `≡` at the prompt |
| Cycle results | `↑`/`↓` (counter in the title), type to narrow |
| Open a match | `Enter` (match context + full message, `back` button) |
| Find inside transcript | type in the find row → popup jumps to the match; `‹ prev` / `next ›`, `k/n` counter, click a line, `✕` clears |
| Export transcript | `Export` button → `<title-slug>-<shortid>.txt` (toast shows the path) |
| Close | `esc` |

> Note: `Ctrl+F` overrides opencode defaults (`model_favorite_toggle`,
> `input_move_right`). Remap in `tui.json` → `keybinds` if it clashes, use
> `/find`, or set your own shortcut in `opencode-find.jsonc` (below).

## Configuration

Optional `opencode-find.jsonc` — copy `opencode-find.jsonc.example` next to the
plugin file (fallback: `~/.config/opencode/opencode-find.jsonc`). Every key is
optional and has a sensible default; only include what you want to change.
A missing file or invalid JSON falls back to defaults with a warning toast —
the plugin never breaks over a config typo.

```jsonc
{
  // Shortcut that opens find. Same syntax as tui.json keybinds.
  // Changing this needs a TUI restart.
  "keybind": "ctrl+f",

  // Where "Export" writes:
  //   "project"       → <project>/.opencode/chats/
  //   relative path   → resolved under the project directory
  //   absolute path   → used as-is
  "exportDir": "project",

  // Max matches listed in the results popup.
  "maxHits": 200
}
```

## Limitations

- There is **no transcript scroll-to API** for plugins, so picking a
  `/find` result opens the message in a dialog — it cannot move the main chat
  viewport. The real fix is upstream PR
  [sst/opencode#46047](https://github.com/sst/opencode/pull/46047).

## License

MIT — see [LICENSE](./LICENSE).
