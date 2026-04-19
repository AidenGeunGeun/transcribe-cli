import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export default function globalSetup(): void {
    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
    execFileSync("npm", ["run", "build"], {
        cwd: packageRoot,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
    });
}
