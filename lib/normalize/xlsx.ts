import XLSX from "xlsx";

export function transcribeXlsx(filePath: string): string {
    const workbook = XLSX.readFile(filePath, {
        cellDates: false,
        cellFormula: false,
        cellHTML: false,
        cellNF: false,
        cellStyles: false,
    });

    const renderedSheets = workbook.SheetNames.map((sheetName) => renderSheet(sheetName, workbook.Sheets[sheetName]));
    return renderedSheets.join("\n\n").trimEnd();
}

function renderSheet(sheetName: string, sheet: XLSX.WorkSheet): string {
    const matrix = sheetToMatrix(sheet);
    if (matrix.length === 0) {
        return `## ${sheetName}\n\n_(empty sheet)_`;
    }

    const header = matrix[0];
    const body = matrix.slice(1);
    const rows = body.length > 0 ? body : [new Array(header.length).fill("")];
    const tableLines = [
        `| ${header.map(escapeTableCell).join(" | ")} |`,
        `| ${header.map(() => "---").join(" | ")} |`,
        ...rows.map((row) => `| ${row.map(escapeTableCell).join(" | ")} |`),
    ];

    return [`## ${sheetName}`, "", ...tableLines].join("\n");
}

function sheetToMatrix(sheet: XLSX.WorkSheet): string[][] {
    const reference = sheet["!ref"];
    if (!reference) {
        return [];
    }

    const range = XLSX.utils.decode_range(reference);
    const rowCount = range.e.r - range.s.r + 1;
    const colCount = range.e.c - range.s.c + 1;
    const matrix = Array.from({ length: rowCount }, () => Array.from({ length: colCount }, () => ""));

    for (let rowIndex = range.s.r; rowIndex <= range.e.r; rowIndex += 1) {
        for (let colIndex = range.s.c; colIndex <= range.e.c; colIndex += 1) {
            const address = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
            const cell = sheet[address];
            if (!cell) {
                continue;
            }

            matrix[rowIndex - range.s.r][colIndex - range.s.c] = formatCellValue(cell);
        }
    }

    for (const merge of sheet["!merges"] ?? []) {
        const topLeftValue = matrix[merge.s.r - range.s.r]?.[merge.s.c - range.s.c] ?? "";
        for (let rowIndex = merge.s.r; rowIndex <= merge.e.r; rowIndex += 1) {
            for (let colIndex = merge.s.c; colIndex <= merge.e.c; colIndex += 1) {
                matrix[rowIndex - range.s.r][colIndex - range.s.c] ||= topLeftValue;
            }
        }
    }

    return trimMatrix(matrix);
}

function formatCellValue(cell: XLSX.CellObject): string {
    if (typeof cell.w === "string") {
        return cell.w;
    }

    if (cell.v === undefined || cell.v === null) {
        return "";
    }

    if (typeof cell.v === "boolean") {
        return cell.v ? "TRUE" : "FALSE";
    }

    return String(cell.v);
}

function trimMatrix(matrix: string[][]): string[][] {
    let maxColIndex = -1;
    let maxRowIndex = -1;

    for (let rowIndex = 0; rowIndex < matrix.length; rowIndex += 1) {
        for (let colIndex = matrix[rowIndex].length - 1; colIndex >= 0; colIndex -= 1) {
            if (matrix[rowIndex][colIndex].trim().length > 0) {
                maxColIndex = Math.max(maxColIndex, colIndex);
                maxRowIndex = Math.max(maxRowIndex, rowIndex);
                break;
            }
        }
    }

    if (maxColIndex === -1 || maxRowIndex === -1) {
        return [];
    }

    return matrix.slice(0, maxRowIndex + 1).map((row) => row.slice(0, maxColIndex + 1));
}

function escapeTableCell(value: string): string {
    return value.replace(/\r\n/g, "\n").replace(/\n/g, "<br>").replace(/\|/g, "\\|").trim();
}
