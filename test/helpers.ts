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

export function writeTextPdfFixture(directory: string, fileName = "prose.pdf"): string {
    const sourceParagraphs = [
        "The voyage archive preserves mission logs, letters, and planning notes from crews who kept the probes alive for decades.",
        "Each page reads like plain narrative prose, with complete sentences, modest punctuation, and no formulas, tables, or variable names.",
        "Readers can follow the story from launch preparation through quiet maintenance years without needing diagrams or symbolic notation.",
        "The pages are intentionally boring in the best possible way: they are steady paragraphs of human writing that should never need OCR.",
    ];
    const wrappedLines = Array.from({ length: 14 }, (_, index) => sourceParagraphs[index % sourceParagraphs.length])
        .flatMap((paragraph) => [...wrapText(paragraph, 88), ""])
        .filter((line, index, lines) => !(line === "" && lines[index - 1] === ""));
    const pages = chunkLines(wrappedLines, 18).slice(0, 3);

    return writeFile(directory, fileName, buildTextPdfBuffer(pages));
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

function buildTextPdfBuffer(pages: string[][]): Buffer {
    const pageCount = pages.length;
    const pageObjectNumbers = Array.from({ length: pageCount }, (_, index) => index + 3);
    const contentObjectNumbers = Array.from({ length: pageCount }, (_, index) => index + 3 + pageCount);
    const fontObjectNumber = 3 + (pageCount * 2);
    const objects: string[] = [];

    objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    objects.push(`2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(" ")}] >>\nendobj\n`);

    for (let index = 0; index < pageCount; index += 1) {
        objects.push(
            `${pageObjectNumbers[index]} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjectNumber} 0 R >> >> /Contents ${contentObjectNumbers[index]} 0 R >>\nendobj\n`,
        );
    }

    for (let index = 0; index < pageCount; index += 1) {
        const stream = buildPdfTextStream(pages[index] ?? []);
        objects.push(
            `${contentObjectNumbers[index]} 0 obj\n<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream\nendobj\n`,
        );
    }

    objects.push(`${fontObjectNumber} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [0];
    for (const object of objects) {
        offsets.push(Buffer.byteLength(pdf, "ascii"));
        pdf += object;
    }

    const xrefOffset = Buffer.byteLength(pdf, "ascii");
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += "0000000000 65535 f \n";
    for (let index = 1; index < offsets.length; index += 1) {
        pdf += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return Buffer.from(pdf, "ascii");
}

function buildPdfTextStream(lines: string[]): string {
    const commands = ["BT", "/F1 12 Tf", "14 TL", "72 744 Td"];
    for (const line of lines) {
        commands.push(`(${escapePdfText(line)}) Tj`);
        commands.push("T*");
    }
    commands.push("ET");
    return commands.join("\n");
}

function escapePdfText(value: string): string {
    return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapText(text: string, maxColumns: number): string[] {
    const words = text.trim().split(/\s+/);
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
        const candidate = current.length === 0 ? word : `${current} ${word}`;
        if (candidate.length <= maxColumns) {
            current = candidate;
            continue;
        }

        if (current.length > 0) {
            lines.push(current);
        }
        current = word;
    }

    if (current.length > 0) {
        lines.push(current);
    }

    return lines;
}

function chunkLines(lines: string[], pageSize: number): string[][] {
    const pages: string[][] = [];
    for (let index = 0; index < lines.length; index += pageSize) {
        pages.push(lines.slice(index, index + pageSize));
    }
    return pages;
}

function writeFile(directory: string, fileName: string, contents: Buffer): string {
    const filePath = join(directory, fileName);
    writeFileSync(filePath, contents);
    return filePath;
}
