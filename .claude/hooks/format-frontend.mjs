// Claude Code PostToolUse hook: formats a file Claude just wrote or edited under frontend/ with the
// project's own Prettier, so Claude's commits already pass `npm run format:check` in CI.
// Never blocks Claude: any failure (no node_modules yet, syntax error in the file) is ignored, and CI
// stays the check.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const input = JSON.parse(await new Promise((resolve) => {
  let data = "";
  process.stdin.on("data", (chunk) => (data += chunk));
  process.stdin.on("end", () => resolve(data || "{}"));
}));

const file = input.tool_response?.filePath ?? input.tool_input?.file_path;
const projectDir = process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd();
const frontend = path.resolve(projectDir, "frontend");
const prettier = path.join(frontend, "node_modules", "prettier", "bin", "prettier.cjs");

if (!file || !existsSync(prettier)) process.exit(0);
const relative = path.relative(frontend, path.resolve(file));
if (relative.startsWith("..") || path.isAbsolute(relative)) process.exit(0);

// Run from frontend/ so .prettierrc.json and .prettierignore apply exactly as in CI.
spawnSync(process.execPath, [prettier, "--write", "--ignore-unknown", "--log-level=warn", relative], {
  cwd: frontend,
  stdio: "ignore",
});
