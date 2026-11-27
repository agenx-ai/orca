import { afterEach, describe, expect, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadGitHistoryFromExecutor } from "./git-history-execution";
import { createRealGitHistoryFixture } from "./git-history-real-git.test-fixture";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe("real Windows file history", () => {
  it.each(["false", "true"])(
    "uses the index spelling with core.ignorecase=%s",
    async (ignoreCase) => {
      const { root, git, cleanup } =
        await createRealGitHistoryFixture("orca-history-case-");
      cleanups.push(cleanup);
      const run = (args: string[]) => git(args, root);
      await run(["init", "--quiet"]);
      await run(["config", "user.name", "History Fixture"]);
      await run(["config", "user.email", "history-fixture@example.test"]);
      await run(["config", "commit.gpgsign", "false"]);
      await run(["config", "core.ignorecase", ignoreCase]);
      await mkdir(join(root, "Lib"));
      await writeFile(join(root, "Lib", "Old[1].txt"), "one\n");
      await run(["add", "--", ":(literal)Lib/Old[1].txt"]);
      await run(["commit", "--quiet", "-m", "add old file"]);
      await run(["mv", "Lib/Old[1].txt", "Lib/New[1].txt"]);
      await run(["commit", "--quiet", "-m", "rename file"]);

      // The roots only pick the path rules; every command runs in the fixture repo.
      const execute = (args: string[]) => run(args);
      const path = "lib/new[1].TXT";
      const windowsRoot = String.raw`C:\repo`;
      const wslRoot = String.raw`\\wsl.localhost\Ubuntu\home\repo`;
      const plain = await loadGitHistoryFromExecutor(execute, windowsRoot, {
        path,
      });
      const followed = await loadGitHistoryFromExecutor(execute, windowsRoot, {
        path,
        follow: true,
      });
      const linux = await loadGitHistoryFromExecutor(execute, wslRoot, {
        path,
      });

      expect(plain.items.map((item) => item.subject)).toEqual(["rename file"]);
      expect(followed.items.map((item) => item.subject)).toEqual([
        "rename file",
        "add old file",
      ]);
      expect(linux.items).toEqual([]);
    },
  );
});
