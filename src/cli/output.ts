export function writeStdout(text: string): void {
  process.stdout.write(text);
}

export function writeStderr(text: string): void {
  process.stderr.write(text);
}

export function writeLine(text: string): void {
  writeStdout(`${text}\n`);
}

export function formatTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, column) =>
    Math.max(
      header.length,
      ...rows.map((row) => (row[column] ?? "").replace(/\r?\n/g, " ").length),
    ),
  );

  const formatRow = (cells: string[]): string =>
    cells
      .map((cell, column) => {
        const value = cell.replace(/\r?\n/g, " ");
        return value.padEnd(widths[column]);
      })
      .join("  ")
      .trimEnd();

  return [
    formatRow(headers),
    ...rows.map((row) => formatRow(row.map((cell) => cell ?? ""))),
  ]
    .map((line) => `${line}\n`)
    .join("");
}
