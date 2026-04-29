import * as vscode from "vscode";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawn } from "node:child_process";

export function activate(context: vscode.ExtensionContext) {
  const disposable = vscode.commands.registerCommand(
    "docxtopdfext.convertDocxToPdf",
    async (resource?: vscode.Uri) => {
      const sourceUri = await resolveSourceUri(resource);
      if (!sourceUri) {
        return;
      }

      const sourcePath = sourceUri.fsPath;
      const config = vscode.workspace.getConfiguration("docxtopdfext");
      const configuredOutputFolder = config.get<string>("outputFolder", "");
      const overwriteExisting = config.get<boolean>("overwriteExisting", false);
      const openAfterConvert = config.get<boolean>("openAfterConvert", true);

      const sourceDir = path.dirname(sourcePath);
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const outputDir = resolveOutputDir(
        configuredOutputFolder,
        sourceDir,
        workspaceRoot
      );
      const outputPath = path.join(
        outputDir,
        `${path.parse(sourcePath).name}.pdf`
      );

      try {
        await fs.mkdir(outputDir, { recursive: true });

        if (!overwriteExisting && (await fileExists(outputPath))) {
          vscode.window.showErrorMessage(
            `Output file already exists: ${outputPath}`
          );
          return;
        }

        if (overwriteExisting && (await fileExists(outputPath))) {
          await fs.rm(outputPath, { force: true });
        }

        const converterExecutable = await detectConverterExecutable();
        if (!converterExecutable) {
          vscode.window.showErrorMessage(
            "DOCX to PDF conversion requires LibreOffice. Install LibreOffice and ensure `soffice` or `libreoffice` is available on PATH."
          );
          return;
        }

        await convertDocxToPdf(converterExecutable, sourcePath, outputDir);

        if (!(await fileExists(outputPath))) {
          throw new Error("Conversion command completed but no PDF was created.");
        }

        vscode.window.showInformationMessage(`Converted to PDF: ${outputPath}`);

        if (openAfterConvert) {
          const pdfUri = vscode.Uri.file(outputPath);
          await vscode.commands.executeCommand("vscode.open", pdfUri);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        vscode.window.showErrorMessage(`DOCX conversion failed: ${message}`);
      }
    }
  );

  context.subscriptions.push(disposable);
}

async function resolveSourceUri(
  resource?: vscode.Uri
): Promise<vscode.Uri | undefined> {
  if (resource && resource.fsPath.toLowerCase().endsWith(".docx")) {
    return resource;
  }

  const selection = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: "Convert DOCX to PDF",
    filters: {
      "Word Documents": ["docx"]
    }
  });

  if (!selection || selection.length === 0) {
    return undefined;
  }

  return selection[0];
}

function resolveOutputDir(
  configuredOutputFolder: string,
  sourceDir: string,
  workspaceRoot?: string
): string {
  const trimmed = configuredOutputFolder.trim();
  if (!trimmed) {
    return sourceDir;
  }

  if (path.isAbsolute(trimmed)) {
    return trimmed;
  }

  if (workspaceRoot) {
    return path.join(workspaceRoot, trimmed);
  }

  return path.join(sourceDir, trimmed);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function detectConverterExecutable(): Promise<string | undefined> {
  const candidates = ["soffice", "libreoffice"];

  for (const candidate of candidates) {
    const available = await isCommandAvailable(candidate);
    if (available) {
      return candidate;
    }
  }

  return undefined;
}

async function isCommandAvailable(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, ["--version"], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

async function convertDocxToPdf(
  executable: string,
  sourcePath: string,
  outputDir: string
): Promise<void> {
  await runCommand(executable, [
    "--headless",
    "--convert-to",
    "pdf",
    "--outdir",
    outputDir,
    sourcePath
  ]);
}

async function runCommand(command: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args);

    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      const reason = stderr.trim() || `Exit code ${code ?? "unknown"}`;
      reject(new Error(reason));
    });
  });
}

export function deactivate() {}
