import fs from "node:fs";
import path from "node:path";

function parseEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

export function loadApiEnv() {
  const apiDir = path.resolve(import.meta.dirname, "..");
  const rootDir = path.resolve(apiDir, "../..");
  for (const file of [
    path.join(apiDir, ".env.local"),
    path.join(apiDir, ".env"),
    path.join(rootDir, ".env.local"),
    path.join(rootDir, ".env"),
  ]) {
    parseEnvFile(file);
  }
}

loadApiEnv();
