// @effect-diagnostics nodeBuiltinImport:off - A short-lived Node subprocess bounds PDF parsing time and memory.
import * as NodeChildProcess from "node:child_process";

import { ResearchErrorText } from "@t3tools/contracts";

const extractor = `
const { getDocument } = await import(process.argv[1]);
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const data = new Uint8Array(Buffer.concat(chunks));
const task = getDocument({data, isEvalSupported: false, useSystemFonts: false, verbosity: 0});
try {
  // A password is a separate failure: the file is fine, it only needs unlocking first.
  const pdf = await task.promise.catch((error) => {
    if (error?.name === "PasswordException") return null;
    throw error;
  });
  if (!pdf) process.stdout.write(JSON.stringify({password: true}));
  else {
  if (pdf.numPages > 2000) throw new Error("Too many PDF pages.");
  const number = Number(process.argv[2]);
  let text = "";
  if (number) {
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    text = content.items.map(item => item.str ?? "").join("");
    if (text.length > 1000000) throw new Error("PDF page text is too large.");
  }
  process.stdout.write(JSON.stringify({pages: pdf.numPages, text}));
  }
} finally { await task.destroy(); }
`;

export function extractPdf(bytes: Buffer, page = 0): Promise<{ pages: number; text: string }> {
  return new Promise((resolve, reject) => {
    const pdfModule = import.meta.resolve("pdfjs-dist/legacy/build/pdf.mjs");
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        "--max-old-space-size=256",
        "--input-type=module",
        "--eval",
        extractor,
        pdfModule,
        String(page),
      ],
      {
        timeout: 30_000,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    child.stderr.resume();
    child.stdin.on("error", () => {
      /* Close reports parser failure including an early exit. */
    });
    child.on("error", reject);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 8_000_000) child.kill();
      else chunks.push(chunk);
    });
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(ResearchErrorText.pdfUnreadable));
      try {
        // PDF.js may log platform warnings before the result.
        const output = Buffer.concat(chunks).toString("utf8").trimEnd();
        const result = JSON.parse(output.slice(output.lastIndexOf("\n") + 1));
        if (result.password === true) throw new Error(ResearchErrorText.pdfPassword);
        if (
          !Number.isSafeInteger(result.pages) ||
          result.pages < 1 ||
          typeof result.text !== "string"
        )
          throw new Error(ResearchErrorText.invalidPdf);
        resolve(result);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(bytes);
  });
}
