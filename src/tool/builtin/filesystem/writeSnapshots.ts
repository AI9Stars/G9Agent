import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import type {
  G9AgentToolRuntimeContext,
  G9AgentWriteSnapshotEntry,
} from "../../protocol/types.js";
import { G9AgentToolRuntimeError } from "../../protocol/errors.js";
import { readTextFile } from "./readTextFile.js";

export function getWriteSnapshot(
  context: G9AgentToolRuntimeContext,
  absolutePath: string,
): G9AgentWriteSnapshotEntry | undefined {
  return context.writeSnapshots?.get(absolutePath);
}

export async function recordWriteSnapshot(
  context: G9AgentToolRuntimeContext,
  absolutePath: string,
  content: string,
  mtimeMs: number,
  range?: { offset?: number; limit?: number; fullHash?: boolean },
): Promise<void> {
  context.writeSnapshots ??= new Map();
  context.writeSnapshots.set(absolutePath, {
    absolutePath,
    mtimeMs: Math.floor(mtimeMs),
    contentHash: hashText(content),
    managedRevision: await context.fileHistory?.readVersion?.(absolutePath),
    fullHash: range?.fullHash ?? true,
    offset: range?.offset,
    limit: range?.limit,
  });
}

export function invalidateReadFileState(
  context: { readFileState?: Map<string, unknown> },
  absolutePath: string,
): void {
  if (!context.readFileState) return;
  const prefix = `${absolutePath}::`;
  for (const key of context.readFileState.keys()) {
    if (key.startsWith(prefix)) {
      context.readFileState.delete(key);
    }
  }
}

function isSnapshotFreshnessError(error: unknown): error is G9AgentToolRuntimeError {
  return error instanceof G9AgentToolRuntimeError && (
    error.message === "File has not been read yet. Read it first before writing to it."
    || error.message === "File has changed since the last read. Read it again before writing to it."
  );
}

export async function validateWriteSnapshotFresh(
  context: G9AgentToolRuntimeContext,
  absolutePath: string,
): Promise<{ exists: boolean }> {
  if ((context.writeSnapshotPolicy ?? "strict") === "strict") {
    return validateStrictWriteSnapshotFresh(context, absolutePath);
  }
  const fileStat = await currentFileStat(absolutePath);
  return { exists: !!fileStat };
}

async function currentFileStat(absolutePath: string) {
  const fileStat = await stat(absolutePath).catch((error: unknown) => {
    if (isNodeError(error) && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (fileStat && !fileStat.isFile()) {
    throw new G9AgentToolRuntimeError("file_conflict", `${absolutePath} is not a regular file.`);
  }
  return fileStat;
}

async function validateStrictWriteSnapshotFresh(
  context: G9AgentToolRuntimeContext,
  absolutePath: string,
): Promise<{ exists: boolean }> {
  const fileStat = await stat(absolutePath).catch((error: unknown) => {
    if (isNodeError(error) && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });

  if (!fileStat) {
    return { exists: false };
  }

  if (!fileStat.isFile()) {
    throw new G9AgentToolRuntimeError("file_conflict", `${absolutePath} is not a regular file.`);
  }

  const snapshot = getWriteSnapshot(context, absolutePath);
  if (!snapshot) {
    throw new G9AgentToolRuntimeError(
      "invalid_tool_input",
      "File has not been read yet. Read it first before writing to it.",
    );
  }

  if (snapshot.managedRevision !== undefined && snapshot.managedRevision !== await context.fileHistory?.readVersion?.(absolutePath)) {
    throw new G9AgentToolRuntimeError("invalid_tool_input", "File has changed since the last read. Read it again before writing to it.");
  }
  const normalizedMtime = Math.floor(fileStat.mtimeMs);
  if (normalizedMtime === snapshot.mtimeMs) {
    return { exists: true };
  }

  const isFullRead = snapshot.fullHash ?? (snapshot.offset === undefined && snapshot.limit === undefined);
  if (isFullRead) {
    const previousContent = await readTextFile(absolutePath);
    const currentHash = hashText(previousContent);
    if (currentHash === snapshot.contentHash) {
      return { exists: true };
    }
  }

  throw new G9AgentToolRuntimeError(
    "invalid_tool_input",
    "File has changed since the last read. Read it again before writing to it.",
    {
      absolutePath,
      expectedMtimeMs: snapshot.mtimeMs,
      actualMtimeMs: normalizedMtime,
    },
  );
}

export async function ensureWriteSnapshotFresh(
  context: G9AgentToolRuntimeContext,
  absolutePath: string,
): Promise<{ exists: boolean; previousContent: string | null; mtimeMs: number | null; warning?: string }> {
  const policy = context.writeSnapshotPolicy ?? "strict";
  let warning: string | undefined;
  if (policy !== "off") {
    try {
      return await ensureStrictWriteSnapshotFresh(context, absolutePath);
    } catch (error) {
      if (policy === "strict" || !isSnapshotFreshnessError(error)) throw error;
      warning = `Warning: write snapshot is missing or stale for ${absolutePath}. Proceeding with current disk content.`;
    }
  }
  const fileStat = await currentFileStat(absolutePath);
  return {
    exists: !!fileStat,
    previousContent: fileStat ? await readTextFile(absolutePath) : null,
    mtimeMs: fileStat ? Math.floor(fileStat.mtimeMs) : null,
    ...(warning ? { warning } : {}),
  };
}

async function ensureStrictWriteSnapshotFresh(
  context: G9AgentToolRuntimeContext,
  absolutePath: string,
): Promise<{ exists: boolean; previousContent: string | null; mtimeMs: number | null }> {
  const fileStat = await stat(absolutePath).catch((error: unknown) => {
    if (isNodeError(error) && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });

  if (!fileStat) {
    return { exists: false, previousContent: null, mtimeMs: null };
  }

  if (!fileStat.isFile()) {
    throw new G9AgentToolRuntimeError("file_conflict", `${absolutePath} is not a regular file.`);
  }

  const snapshot = getWriteSnapshot(context, absolutePath);
  if (!snapshot) {
    throw new G9AgentToolRuntimeError(
      "invalid_tool_input",
      "File has not been read yet. Read it first before writing to it.",
    );
  }

  if (snapshot.managedRevision !== undefined && snapshot.managedRevision !== await context.fileHistory?.readVersion?.(absolutePath)) {
    throw new G9AgentToolRuntimeError("invalid_tool_input", "File has changed since the last read. Read it again before writing to it.");
  }
  const normalizedMtime = Math.floor(fileStat.mtimeMs);
  const previousContent = await readTextFile(absolutePath);
  const isFullRead = snapshot.fullHash ?? (snapshot.offset === undefined && snapshot.limit === undefined);

  if (normalizedMtime !== snapshot.mtimeMs) {
    if (isFullRead) {
      const currentHash = hashText(previousContent);
      if (currentHash === snapshot.contentHash) {
        return { exists: true, previousContent, mtimeMs: normalizedMtime };
      }
    }
    throw new G9AgentToolRuntimeError(
      "invalid_tool_input",
      "File has changed since the last read. Read it again before writing to it.",
      {
        absolutePath,
        expectedMtimeMs: snapshot.mtimeMs,
        actualMtimeMs: normalizedMtime,
      },
    );
  }

  if (!isFullRead) {
    return { exists: true, previousContent, mtimeMs: normalizedMtime };
  }

  const currentHash = hashText(previousContent);
  if (currentHash !== snapshot.contentHash) {
    throw new G9AgentToolRuntimeError(
      "invalid_tool_input",
      "File has changed since the last read. Read it again before writing to it.",
      {
        absolutePath,
        expectedMtimeMs: snapshot.mtimeMs,
        actualMtimeMs: normalizedMtime,
      },
    );
  }

  return { exists: true, previousContent, mtimeMs: normalizedMtime };
}

function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
