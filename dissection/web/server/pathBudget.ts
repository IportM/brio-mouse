import { win32 } from "node:path";

export function checkFilePath(path: string, windows = process.platform === "win32") {
  if (windows && win32.isAbsolute(path) && win32.normalize(path).length > 220) throw new Error("This file path is too long for the scientific tools on Windows. Use a shorter file name or configure GAMEBRAIN_DATA_DIR to a shorter private storage location. No processing was started.");
}
export function checkDirectoryPath(path: string, windows = process.platform === "win32") {
  if (windows && win32.isAbsolute(path) && win32.normalize(path).length > 160) throw new Error("The working directory is too long for Windows scientific outputs and temporary files. Configure GAMEBRAIN_DATA_DIR to a shorter private storage location. No processing was started.");
}
export function checkScientificPaths(args: string[], windows = process.platform === "win32") {
  const directories = new Set(["--output", "--web", "--folder", "--registration", "--input-dir", "--output-dir", "--cache-dir", "--modalities"]);
  args.forEach((value, index) => directories.has(args[index - 1]) ? checkDirectoryPath(value, windows) : checkFilePath(value, windows));
}
