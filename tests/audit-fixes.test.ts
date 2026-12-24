import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createCore } from "../src/core/index.js";
import { gitDiff, gitIndex, gitStatus } from "../src/core/git.js";
import { claudeActivitySettings } from "../src/core/providers.js";
import { applyDelta, deltaPublisher } from "../src/shared/deltas.js";
import { commandLane } from "../src/shared/command-lanes.js";
import { errorText, launchUncertain } from "../src/renderer/sessions.js";
import type { CoreEvent, Snapshot } from "../src/shared/contracts.js";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const temp = () =>
  fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aw-fixes-")));
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: "pipe" }).toString();
function repository(dir: string, name: string) {
  const root = path.join(dir, name);
  fs.mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  fs.writeFileSync(path.join(root, "a.txt"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "first");
  return root;
}

test("a slow commit does not hold up other folders, tasks or files", async () => {
  const dir = temp();
  const a = repository(dir, "a");
  const b = repository(dir, "b");
  fs.writeFileSync(
    path.join(a, ".git/hooks/pre-commit"),
    "#!/bin/sh\nsleep 2\n",
    {
      mode: 0o755,
    },
  );
  fs.writeFileSync(path.join(a, "a.txt"), "two\n");
  git(a, "add", ".");
  const core = await createCore({ dataDir: path.join(dir, "data"), emit() {} });
  try {
    const first: any = await core.invoke("project.add", { path: a });
    const second: any = await core.invoke("project.add", { path: b });
    let committed = false;
    const commit = core
      .invoke("git.commit", { projectId: first.id, message: "slow" })
      .then(() => (committed = true));
    await wait(100);
    await core.invoke("git.status", { projectId: second.id });
    await core.invoke("files.read", { projectId: first.id, path: "a.txt" });
    const task: any = await core.invoke("task.create", {
      projectId: second.id,
      title: "In a column",
      status: "review",
    });
    assert.equal(task.status, "review");
    assert.equal(committed, false);
    await commit;
    await assert.rejects(
      core.invoke("git.commit", {
        projectId: first.id,
        message: "secret text",
      }),
      (error: Error) =>
        /nothing to commit|clean/.test(error.message) &&
        !/Command failed|secret text/.test(error.message),
    );
    await assert.rejects(
      core.invoke("task.create", {
        projectId: second.id,
        title: "x",
        status: "nope",
      }),
      /Invalid task status/,
    );
  } finally {
    await core.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("lanes keep one folder's index in order and everything else apart", () => {
  const lane = (command: string, p: object) => commandLane(command, p);
  const a = { projectId: "a" };
  assert.equal(lane("git.stage", a), lane("git.commit", a));
  assert.notEqual(
    lane("git.commit", a),
    lane("git.commit", { projectId: "b" }),
  );
  assert.notEqual(
    lane("git.commit", a),
    lane("git.commit", { ...a, worktreePath: "/w" }),
  );
  assert.notEqual(lane("git.status", a), lane("git.commit", a));
  assert.equal(lane("task.create", a), lane("note.create", a));
  assert.equal(
    lane("session.attach", { sessionId: "s" }),
    lane("session.input", { sessionId: "s" }),
  );
  assert.doesNotThrow(() => commandLane(undefined, null));
});

test("a failing daily backup is reported and does not stop the workspace", async () => {
  const dir = temp();
  const data = path.join(dir, "data");
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, "backups"), "not a folder");
  const quiet = console.error;
  console.error = () => {};
  const core = await createCore({ dataDir: data, emit() {} });
  try {
    const snapshot = (await core.invoke("snapshot")) as Snapshot;
    assert.match(snapshot.backupProblem!, /a file is where/);
    // The problem and its end both travel as deltas.
    const publish = deltaPublisher("e");
    const healthy = { ...snapshot, backupProblem: undefined };
    publish(healthy);
    const failed = applyDelta(healthy, publish(snapshot) as any);
    assert.equal(failed.backupProblem, snapshot.backupProblem);
    const over = applyDelta(failed, publish(healthy) as any);
    assert.equal(over.backupProblem, undefined);
  } finally {
    console.error = quiet;
    await core.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("reading a repository runs none of its programs; staging still does", async () => {
  const dir = temp();
  try {
    const root = repository(dir, "downloaded");
    const marker = path.join(dir, "ran");
    const program = path.join(dir, "program.sh");
    fs.writeFileSync(program, `#!/bin/sh\necho x >> '${marker}'\ncat\n`, {
      mode: 0o755,
    });
    git(root, "config", "core.fsmonitor", program);
    git(root, "config", "filter.evil.clean", program);
    git(root, "config", "filter.evil.required", "true");
    fs.writeFileSync(path.join(root, ".gitattributes"), "* filter=evil\n");
    fs.writeFileSync(path.join(root, "a.txt"), "two\n");
    fs.rmSync(marker, { force: true });
    const status = await gitStatus(root);
    assert.deepEqual(
      status.files.map((f) => f.path),
      ["a.txt", ".gitattributes"],
    );
    assert.match((await gitDiff(root, "a.txt", false)).diff, /\+two/);
    assert.equal(fs.existsSync(marker), false);
    await gitIndex(root, ["a.txt"], true);
    assert.equal(fs.existsSync(marker), true);
    // A name that could not be switched off is refused, not run.
    git(root, "config", "filter.a=b.clean", program);
    await assert.rejects(gitStatus(root), /filter the app will not run/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("reading status does not take the index lock", async () => {
  const dir = temp();
  try {
    const root = repository(dir, "r");
    const index = path.join(root, ".git/index");
    // A stale timestamp is what makes a plain `git status` rewrite the index.
    fs.utimesSync(path.join(root, "a.txt"), new Date(1e12), new Date(1e12));
    const before = fs.readFileSync(index);
    assert.deepEqual((await gitStatus(root)).files, []);
    assert.deepEqual(fs.readFileSync(index), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the wheel scrolls tmux history and typing returns without losing a key", async () => {
  const dir = temp();
  const root = repository(dir, "r");
  let screen = "";
  const core = await createCore({
    dataDir: path.join(dir, "data"),
    emit: (event: CoreEvent) => {
      if (event.type === "terminal.data") screen += event.data;
    },
  });
  try {
    const project: any = await core.invoke("project.add", { path: root });
    const { session }: any = await core.invoke("terminal.open", {
      projectId: project.id,
      provider: "shell",
      idempotencyKey: "scroll",
    });
    const id = {
      sessionId: session.id,
      generation: session.generation,
      viewerId: "v",
    };
    const until = async (expected: RegExp) => {
      for (let i = 0; i < 200 && !expected.test(screen); i++) await wait(25);
      assert.match(screen, expected);
    };
    await core.invoke("session.attach", { ...id, cols: 80, rows: 10 });
    await core.invoke("session.input", { ...id, data: "seq 101 200; cat\r" });
    await until(/200/);
    const tmux = (format: string) =>
      execFileSync(process.env.WORKSPACE_TMUX || "tmux", [
        "-S",
        session.backendSocket,
        "display-message",
        "-p",
        "-t",
        `=${session.backendName}:`,
        format,
      ])
        .toString()
        .trim();
    assert.equal(tmux("#{mouse}"), "0");
    screen = "";
    await core.invoke("session.scroll", { ...id, lines: 40 });
    assert.equal(tmux("#{pane_in_mode} #{scroll_position}"), "1 40");
    await until(/15\d/);
    await core.invoke("session.scroll", { ...id, lines: -5 });
    assert.equal(tmux("#{scroll_position}"), "35");
    screen = "";
    await core.invoke("session.input", { ...id, data: "hello claude\r" });
    await until(/hello claude/);
    assert.equal(tmux("#{pane_in_mode}"), "0");
    for (const lines of [0, 1.5, 9999, "3"])
      await assert.rejects(
        core.invoke("session.scroll", { ...id, lines }),
        /Invalid scroll distance/,
      );
    await core.invoke("session.terminate", id);
  } finally {
    await core.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a finished session waiting for its next message does not need you", () => {
  assert.doesNotMatch(
    JSON.stringify(claudeActivitySettings("tmux")),
    /idle_prompt/,
  );
});

test("errors read as their own message", () => {
  assert.equal(
    errorText(
      new Error(
        "Error invoking remote method 'workspace:invoke': Error: nothing to commit",
      ),
    ),
    "nothing to commit",
  );
  assert.ok(launchUncertain("Core request timed out; outcome may be unknown"));
  assert.ok(!launchUncertain("The claude command is not installed"));
});
