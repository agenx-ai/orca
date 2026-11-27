import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { gitExecFileAsyncMock } = vi.hoisted(() => ({
  gitExecFileAsyncMock: vi.fn(),
}));

vi.mock("../../../../shared/git/worktrees/git-worktree-admin", () => ({
  annotateWorktreeLocksFromAdmin: async (_repoPath: string, rows: unknown[]) =>
    rows,
}));

vi.mock("../../command-runner/git-exec-file", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  gitExecFileAsync: gitExecFileAsyncMock,
}));

import { listGitWorktreeEntries } from "./git-worktree-entries";

const originalPlatform = process.platform;

beforeEach(() => {
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: "win32",
  });
  gitExecFileAsyncMock.mockReset();
});

afterEach(() => {
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: originalPlatform,
  });
});

describe("listGitWorktreeEntries admin directory", () => {
  it("flags the main administration directory when called from a WSL linked worktree", async () => {
    gitExecFileAsyncMock.mockImplementation(async (args: string[]) => ({
      stdout:
        args[0] === "worktree"
          ? "worktree /home/me/admin.git\0HEAD abc123\0branch refs/heads/main\0\0" +
            "worktree /home/me/linked\0HEAD def456\0branch refs/heads/linked\0\0"
          : args.includes("--show-toplevel")
            ? "/home/me/linked\n/home/me/admin.git\n/home/me/admin.git/worktrees/linked\n"
            : "/home/me/admin.git\n",
      stderr: "",
    }));

    const entries = await listGitWorktreeEntries(
      String.raw`\\wsl$\Ubuntu\home\me\linked`,
    );

    expect(entries.find((entry) => entry.isMainWorktree)).toMatchObject({
      path: String.raw`\\wsl.localhost\Ubuntu\home\me\admin.git`,
      adminDir: true,
    });
    expect(entries.find((entry) => entry.isCurrent)).toMatchObject({
      path: String.raw`\\wsl.localhost\Ubuntu\home\me\linked`,
    });
  });
});
