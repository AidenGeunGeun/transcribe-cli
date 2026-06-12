import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export function createTempDir(): string {
    return mkdtempSync(join(tmpdir(), "transcribe-cli-"));
}

export function removeTempDir(path: string): void {
    rmSync(path, { recursive: true, force: true });
}

export function writeFixture(directory: string, fileName: string, contents: string | Buffer): string {
    const filePath = join(directory, fileName);
    writeFileSync(filePath, contents);
    return filePath;
}

export function writePdfFixture(directory: string, fileName = "sample.pdf"): string {
    return writeFixture(directory, fileName, Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "utf-8"));
}

export function writeCsvFixture(directory: string, content: string, fileName = "sample.csv"): string {
    return writeFixture(directory, fileName, content);
}

/**
 * A zip-magic file with an office-format extension. The zip structure is not real, so
 * container sniffing falls back to the extension — which is the routing under test.
 */
export function writeZipDocumentFixture(directory: string, fileName: string): string {
    return writeFixture(directory, fileName, Buffer.concat([ZIP_MAGIC, Buffer.from("word/document.xml", "utf-8")]));
}

export function writeDocxFixture(directory: string, fileName = "sample.docx"): string {
    return writeZipDocumentFixture(directory, fileName);
}

/** An OLE2-magic file with an office-format extension (HWP 5.x / XLS look-alike). */
export function writeOleDocumentFixture(directory: string, fileName: string): string {
    return writeFixture(directory, fileName, Buffer.concat([OLE_MAGIC, Buffer.from("FileHeader", "utf-8")]));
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
