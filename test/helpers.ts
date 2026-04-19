import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import XLSX from "xlsx";
import type { BridgeMetadata } from "../lib/types.js";

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export function createTempDir(): string {
    return mkdtempSync(join(tmpdir(), "transcribe-cli-"));
}

export function removeTempDir(path: string): void {
    rmSync(path, { recursive: true, force: true });
}

export function writeFakeDocxFixture(directory: string, fileName = "sample.docx"): string {
    return writeFile(directory, fileName, buildFakeZipBuffer(["[Content_Types].xml", "word/document.xml", "word/_rels/document.xml.rels"]));
}

export function writePdfFixture(directory: string, fileName = "sample.pdf"): string {
    return writeFile(directory, fileName, Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "utf-8"));
}

export function writePngFixture(directory: string, fileName = "sample.png"): string {
    return writeFile(
        directory,
        fileName,
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    );
}

export function writeGifFixture(directory: string, fileName = "sample.gif"): string {
    return writeFile(directory, fileName, Buffer.from("GIF89a", "ascii"));
}

export function writeBmpFixture(directory: string, fileName = "sample.bmp"): string {
    return writeFile(directory, fileName, Buffer.from([0x42, 0x4d, 0x00, 0x00, 0x00, 0x00]));
}

export function writeWebpFixture(directory: string, fileName = "sample.webp"): string {
    return writeFile(directory, fileName, Buffer.from([
        0x52, 0x49, 0x46, 0x46,
        0x24, 0x00, 0x00, 0x00,
        0x57, 0x45, 0x42, 0x50,
        0x56, 0x50, 0x38, 0x20,
    ]));
}

export function writeTextFixture(directory: string, fileName = "sample.txt"): string {
    return writeFile(directory, fileName, Buffer.from("plain text fixture\n", "utf-8"));
}

export function writeWorkbookFixture(directory: string, fileName = "sample.xlsx"): string {
    const workbook = XLSX.utils.book_new();

    const summarySheet = XLSX.utils.aoa_to_sheet([
        ["Name", "Score"],
        ["Alpha", 10],
        ["Beta", 20],
    ]);
    const detailsSheet = XLSX.utils.aoa_to_sheet([
        ["Item", "Value"],
        ["Speed", "Fast"],
    ]);

    XLSX.utils.book_append_sheet(workbook, summarySheet, "Summary");
    XLSX.utils.book_append_sheet(workbook, detailsSheet, "Details");

    const filePath = join(directory, fileName);
    XLSX.writeFile(workbook, filePath);
    return filePath;
}

export async function writeHwpxFixture(directory: string, fileName = "sample.hwpx"): Promise<string> {
    const { markdownToHwpx } = await import("kordoc");
    const buffer = await markdownToHwpx(
        "# 계획서\n\n간단한 본문입니다.\n\n| 항목 | 값 |\n| --- | --- |\n| 속도 | 빠름 |\n| 정확도 | 높음 |",
    );
    return writeFile(directory, fileName, Buffer.from(buffer));
}

export function buildFakeZipBuffer(markers: string[]): Buffer {
    return Buffer.concat([ZIP_MAGIC, Buffer.from(markers.join("\n"), "utf-8")]);
}

export function buildFakeHwpBuffer(): Buffer {
    return Buffer.concat([OLE_MAGIC, Buffer.from("HwpSummaryInformation\nFileHeader\nBodyText", "utf-8")]);
}

export function createStdin(text: string, isTTY = false): NodeJS.ReadableStream {
    const iterator = async function* (): AsyncGenerator<Buffer> {
        if (text.length > 0) {
            yield Buffer.from(text, "utf-8");
        }
    };

    return {
        [Symbol.asyncIterator]: iterator,
        isTTY,
    } as unknown as NodeJS.ReadableStream;
}

export function getPackageRoot(): string {
    return join(dirname(fileURLToPath(import.meta.url)), "..");
}

export function writeMockPythonBridgeLayout(packageRoot: string): void {
    mkdirSync(join(packageRoot, ".venv", "bin"), { recursive: true });
    mkdirSync(join(packageRoot, "python"), { recursive: true });
    writeFileSync(join(packageRoot, ".venv", "bin", "python"), "#!/usr/bin/env python3\n");
    writeFileSync(join(packageRoot, "python", "glmocr_bridge.py"), "print('bridge')\n");
}

export function writeBridgeMetadataFixture(directory: string, metadata: BridgeMetadata, fileName = "bridge-metadata.json"): string {
    const filePath = join(directory, fileName);
    writeFileSync(filePath, JSON.stringify(metadata, null, 2));
    return filePath;
}

function writeFile(directory: string, fileName: string, contents: Buffer): string {
    const filePath = join(directory, fileName);
    writeFileSync(filePath, contents);
    return filePath;
}
