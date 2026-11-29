// opencode-find server entry — the plugin is TUI-only; this no-op satisfies the
// server loader so the package directory loads cleanly on both sides.
// The real implementation is the "./tui" export (opencode-find.tsx).
export default {
  id: "opencode-find",
  async setup(_ctx: any) {},
}
