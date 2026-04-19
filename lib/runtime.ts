import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function resolvePackageRoot(currentImportMetaUrl: string, env: NodeJS.ProcessEnv = process.env): string {
    const override = env.TRANSCRIBE_PACKAGE_ROOT?.trim();
    if (override) {
        return override;
    }

    const moduleDir = dirname(fileURLToPath(currentImportMetaUrl));
    const currentBase = basename(moduleDir);

    if (currentBase === "dist") {
        return join(moduleDir, "..");
    }

    if (currentBase === "lib") {
        const parentDir = dirname(moduleDir);
        return basename(parentDir) === "dist" ? join(parentDir, "..") : parentDir;
    }

    return moduleDir;
}

export function getPackageVersion(packageRoot: string): string {
    const packageJsonPath = join(packageRoot, "package.json");
    if (!existsSync(packageJsonPath)) {
        return "0.0.0";
    }

    const parsed = JSON.parse(readFileSync(packageJsonPath, "utf-8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "0.0.0";
}
