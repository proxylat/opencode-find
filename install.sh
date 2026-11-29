#!/usr/bin/env bash
# opencode-find installer — deploys sources to their runtime location.
# Safe to re-run (idempotent): copies files, wires tui.json.
# Layout: the plugin owns a folder under ~/.config/opencode/plugins/.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/plugins/opencode-find"
CFG="$HOME/.config/opencode"
DEST="$CFG/plugins/opencode-find"

mkdir -p "$DEST"

cp "$SRC/opencode-find.tsx" "$SRC/opencode-find-core.ts" "$DEST/"
[[ -f "$SRC/opencode-find.jsonc.example" ]] && cp "$SRC/opencode-find.jsonc.example" "$DEST/"

# tui.json: point at the foldered plugin.
python3 - "$CFG/tui.json" <<'EOF'
import json, sys
p = sys.argv[1]
d = json.load(open(p))
new = "./plugins/opencode-find/opencode-find.tsx"
plugins = d.get("plugin", [])
if new not in plugins:
    plugins.append(new)
d["plugin"] = plugins
json.dump(d, open(p, "w"), indent=2)
print("tui.json -> " + new)
EOF

echo "OK. Restart the opencode TUI."
