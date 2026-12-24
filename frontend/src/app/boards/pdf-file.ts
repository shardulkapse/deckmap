// Django checks these again, with the rest of its rules, in backend/boards/pdf.py.
const MAX_MB = 10;

/** Problems that can be found without uploading the file. */
export function pdfProblem({ name, type, size }: Pick<File, "name" | "type" | "size">) {
  // The type can be missing: the browser gets it from the computer's settings.
  if (type !== "application/pdf" && !/\.pdf$/i.test(name)) return "This file isn’t a PDF.";
  if (size === 0) return "This file is empty.";
  if (size > MAX_MB * 1024 ** 2) return `This PDF is over ${MAX_MB} MB.`;
  return null;
}
