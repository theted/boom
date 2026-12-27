import * as vscode from "vscode";
import { readConfig } from "../config";
import type { Boomer } from "../boom";
import { createTracker, type Problem } from "./diagnostic-keys";

// Diagnostics are what the Problems panel shows (red/yellow squiggles). They
// change constantly while you type, so we only *check* at chosen moments and
// boom on problems that weren't there at the previous check.
//
//   when = "save"   → check after a save (manual, or auto-save if onAutoSave)
//   when = "typing" → check whenever problems have stopped changing
//
// Either way we wait `debounceMs` for things to settle first: language servers
// and watch tasks (tsc --watch, …) report a moment after the save.

// How long after a save we keep listening for late problems.
const SAVE_WINDOW_MS = 15_000;

// After activation, language servers keep reporting problems that already existed. Files first
// reported within this window are remembered without a boom.
const STARTUP_WINDOW_MS = 60_000;

export const registerDiagnosticsTrigger = (boomer: Boomer): vscode.Disposable => {
  const startedAt = Date.now();
  const tracker = createTracker<Entry>();
  tracker.seed(snapshot());
  let timer: NodeJS.Timeout | undefined;
  let listenUntil = 0; // "save" mode: problem changes before this time get checked
  const autoSaves = new Set<string>(); // documents whose upcoming save is an auto-save

  const check = () => {
    const cfg = readConfig();
    const fresh = tracker.update(snapshot(), { seedUnseenFiles: Date.now() - startedAt < STARTUP_WINDOW_MS });
    if (cfg.enabled && cfg.triggers.diagnostics) {
      if (fresh.length > 0) {
        const first = fresh[0];
        const more = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : "";
        boomer.fire({
          trigger: "diagnostics",
          title: `${vscode.workspace.asRelativePath(first.uri)}:${first.diag.range.start.line + 1}${more}`,
          detail: first.diag.message,
          location: new vscode.Location(first.uri, first.diag.range),
        });
      }
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(check, readConfig().diagnostics.debounceMs);
  };

  const subs = [
    vscode.languages.onDidChangeDiagnostics(() => {
      const { when } = readConfig().diagnostics;
      if (when === "typing" || Date.now() < listenUntil) schedule();
    }),

    // onWillSave knows *why* a save happens (Manual / AfterDelay / FocusOut);
    // onDidSave doesn't, so we note it here and look it up there.
    vscode.workspace.onWillSaveTextDocument((e) => {
      const key = e.document.uri.toString();
      if (e.reason === vscode.TextDocumentSaveReason.Manual) autoSaves.delete(key);
      else autoSaves.add(key);
    }),

    vscode.workspace.onDidSaveTextDocument((doc) => {
      const cfg = readConfig().diagnostics;
      const wasAuto = autoSaves.delete(doc.uri.toString());
      if (cfg.when !== "save") return;
      // Skipped saves don't check, so the problems still boom at the next save
      // that counts.
      if (wasAuto && !cfg.onAutoSave) return;
      listenUntil = Date.now() + SAVE_WINDOW_MS;
      schedule();
    }),
  ];

  return new vscode.Disposable(() => {
    clearTimeout(timer);
    subs.forEach((s) => s.dispose());
  });
};

type Entry = Problem & { uri: vscode.Uri; diag: vscode.Diagnostic };

// All current matching problems. Identity (see diagnostic-keys.ts) ignores the line
// number, so an error that only moved isn't new.
const snapshot = (): Entry[] => {
  const cfg = readConfig();
  const entries: Entry[] = [];
  for (const [uri, diags] of vscode.languages.getDiagnostics()) {
    for (const diag of diags) {
      // Severity enum: Error = 0, Warning = 1, so "<=" means "at least as bad".
      if (diag.severity > cfg.diagnostics.minSeverity) continue;
      if (diag.source && cfg.diagnostics.ignoreSources.includes(diag.source)) continue;
      const code = typeof diag.code === "object" ? diag.code.value : diag.code;
      entries.push({ uri, diag, file: uri.toString(), source: diag.source, code, message: diag.message });
    }
  }
  return entries;
};
