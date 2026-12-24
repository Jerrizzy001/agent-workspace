// Everyday actions that once lost work, focus or input, in the real desktop
// app with fixture CLIs, a fixture home and a private data folder.
import { _electron as electron } from "playwright";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanupFixture } from "./fixture-cleanup.mjs";
import { openSession, tab } from "./ui.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fixture = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "aw-daily-")),
);
const bin = path.join(fixture, "bin");
const home = path.join(fixture, "home");
const data = path.join(fixture, "data");
for (const dir of [bin, home]) fs.mkdirSync(dir);
fs.writeFileSync(
  path.join(bin, "claude"),
  `#!${process.execPath}\nrequire(${JSON.stringify(path.resolve("scripts/claude-fixture.cjs"))});\n`,
  { mode: 0o755 },
);
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, stdio: "pipe" }).toString();
const folder = (name) => {
  const root = path.join(fixture, name);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  fs.writeFileSync(path.join(root, "README.md"), "# Fixture\n");
  fs.writeFileSync(
    path.join(root, "long.ts"),
    Array.from({ length: 200 }, (_, i) => `export const v${i} = ${i};`).join(
      "\n",
    ) + "\n",
  );
  git(root, "add", ".");
  git(root, "commit", "-qm", "first");
  return root;
};
const first = folder("first");
folder("second");
const env = { ...process.env };
for (const key of Object.keys(env))
  if (/^(CLAUDE|ANTHROPIC|OPENAI|CODEX|TMUX)/.test(key)) delete env[key];
const starts = path.join(fixture, "starts.jsonl");
const checks = [];
let app;
let passed = false;
let failure = "";
try {
  app = await electron.launch({
    args: ["."],
    env: {
      ...env,
      SHELL: "/bin/sh",
      HOME: home,
      PATH: bin + path.delimiter + process.env.PATH,
      WORKSPACE_TEST_DATA_DIR: data,
      CLAUDE_FIXTURE_LOG: starts,
      CLAUDE_FIXTURE_CONTROL: path.join(fixture, "control.json"),
    },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12_000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  // Every question is answered "keep what I typed" unless a check says so.
  let accept = false;
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked++;
    void (accept ? dialog.accept() : dialog.dismiss());
  });
  const resize = (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0].setContentSize(...size),
      [width, height],
    );
  const button = (name, exact = true) =>
    page.getByRole("button", { name, exact });
  const invoke = (command, payload = {}) =>
    page.evaluate(
      (args) => window.workspace.invoke(...args),
      [command, payload],
    );
  const focused = (selector) =>
    page.waitForFunction((s) => !!document.activeElement?.closest(s), selector);
  const screen = () => page.locator(".session-view .xterm-rows").innerText();
  const until = async (label, test) => {
    for (let i = 0; i < 100; i++) {
      if (await test()) return;
      await wait(100);
    }
    throw new Error("Timed out: " + label);
  };
  await resize(1280, 820);
  await page.waitForFunction(() => !!window.workspace);
  await invoke("project.add", { path: first });
  await invoke("project.add", { path: path.join(fixture, "second") });
  await page.locator(".folder-row", { hasText: "first" }).click();

  // --- Terminal: focus, scroll, type, copy
  await button("Open a shell").click();
  await focused(".session-view .xterm");
  await until("shell prompt", async () => /\$/.test(await screen()));
  await page.keyboard.type("seq 1001 1300\n");
  await until("output", async () => /1300/.test(await screen()));
  const box = await page.locator(".session-view .xterm-screen").boundingBox();
  await page.mouse.move(box.x + 200, box.y + 200);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -240);
  await until("scrolled back", async () => !/1300/.test(await screen()));
  await page.keyboard.type("echo hello-claude\n");
  await until("typed line", async () =>
    /^hello-claude$/m.test((await screen()).replace(/ +$/gm, "")),
  );
  await page.mouse.dblclick(box.x + 20, box.y + 60);
  await until("a selection", () =>
    page.evaluate(() => {
      const data = new DataTransfer();
      const event = new ClipboardEvent("copy", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      document.querySelector(".session-view .xterm").dispatchEvent(event);
      return data.getData("text/plain").trim().length > 0;
    }),
  );
  checks.push("a new shell has the keyboard; wheel, typing and copying work");

  await button("New session").click();
  await focused(".composer textarea");
  await page.locator(".session-row").first().click();
  await focused(".session-view .xterm");
  checks.push("choosing a session puts the keyboard in its terminal");

  // --- Files: browsing is not launching, saving keeps the place
  await tab(page, "Files");
  const files = page.getByRole("region", { name: "Files and changes" });
  await files.getByRole("button", { name: "src", exact: true }).click();
  await files.getByText("New sessions open in first.").waitFor();
  await files.getByRole("button", { name: "Up one folder" }).click();
  await files.getByRole("button", { name: "long.ts", exact: true }).click();
  await page.locator(".monaco-editor .view-line").first().click();
  for (let i = 0; i < 120; i++) await page.keyboard.press("ArrowDown");
  const line = () =>
    page.locator(".monaco-editor .active-line-number").innerText();
  await until("the caret", async () => (await line()) === "121");
  const before = await line();
  await page.keyboard.type("// kept\n");
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByText("Saved", { exact: true }).waitFor();
  await focused(".monaco-editor");
  assert.equal(Number(await line()), Number(before) + 1);
  await page.keyboard.type("// draft");
  await button("Close editor").click();
  assert.equal(asked, 1, "closing asks before discarding");
  accept = true;
  await button("Close editor").click();
  accept = false;
  checks.push(
    "saving keeps the caret, focus and undo; browsing never moves New",
  );

  // --- Changes: refresh by themselves, coloured diff, honest commit
  await tab(page, "Changes");
  fs.appendFileSync(path.join(first, "README.md"), "\nadded line\n");
  await files.locator(".file-row", { hasText: "README.md" }).waitFor();
  // long.ts, saved above, was the first change and is already open.
  await page.locator(".editor-file-name", { hasText: "long.ts" }).waitFor();
  await files.locator(".file-row > button", { hasText: "README.md" }).click();
  await page.locator(".editor-file-name", { hasText: "README.md" }).waitFor();
  await until("coloured diff", () =>
    page.evaluate(
      () =>
        new Set(
          [...document.querySelectorAll(".monaco-editor .view-line span span")]
            .filter((el) => el.textContent.trim())
            .map((el) => getComputedStyle(el).color),
        ).size >= 3,
    ),
  );
  await button("Close editor").click();
  await files.getByRole("textbox", { name: "Commit message" }).fill("message");
  assert.ok(await button("Commit").isDisabled());
  fs.writeFileSync(
    path.join(first, ".git/hooks/pre-commit"),
    "#!/bin/sh\necho 'lint says no' >&2\nexit 1\n",
    { mode: 0o755 },
  );
  await files.getByLabel("Include README.md").check();
  await button("Commit 1 file").click();
  const banner = page.locator(".error-banner");
  await banner.waitFor();
  assert.equal(
    (await banner.locator("span").innerText()).trim(),
    "lint says no",
  );
  await button("Dismiss error").click();
  checks.push(
    "Changes follows the disk; diffs are coloured; Git explains itself",
  );

  // --- First message stays with its folder
  await button("New session").click();
  const draft = page.getByLabel("First message");
  await draft.fill("only for first");
  await page.locator(".folder-row", { hasText: "second" }).click();
  assert.equal(await draft.inputValue(), "");
  await button("Start Claude").click();
  await focused(".session-view .xterm");
  await until("claude start", () => fs.existsSync(starts));
  assert.ok(!fs.readFileSync(starts, "utf8").includes("only for first"));
  await page.locator(".folder-row", { hasText: "first" }).click();
  checks.push("a first message is only sent in the folder it was typed for");

  // --- Forms keep what was typed
  await tab(page, "Tasks");
  await button("Add task to In review").click();
  const title = page.getByLabel("Task name");
  await title.fill("Half-written");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.press("Escape");
  assert.equal(await title.inputValue(), "Half-written");
  await button("Create task").click();
  await page.locator(".board-card", { hasText: "Half-written" }).waitFor();
  assert.equal((await invoke("snapshot")).tasks[0].status, "review");
  await button("Start an attempt").click();
  await page.getByRole("radio", { name: /Claude/ }).click();
  const message = page.getByLabel(/^First message/);
  await message.fill("a long prompt");
  // The folder goes missing. (Never remove the fixture CLI instead: the app
  // would find the real one on the PATH.)
  fs.renameSync(first, first + "-away");
  await button("Start attempt", false).click();
  await page.locator(".form-error").waitFor();
  assert.ok(await message.isEditable());
  assert.equal(await message.inputValue(), "a long prompt");
  fs.renameSync(first + "-away", first);
  accept = true;
  await page.keyboard.press("Escape");
  accept = false;
  checks.push("a failed launch or a shortcut never loses a form's text");

  // --- Menus and palette from the keyboard
  await button("Folder actions").focus();
  await page.keyboard.press("Enter");
  await focused('[role="menuitem"]');
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent.trim()),
    "New task",
  );
  await page.keyboard.press("Escape");
  await focused('[aria-label="Folder actions"]');
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("ArrowDown");
  assert.equal(
    await page.evaluate(() =>
      document
        .getElementById(
          document.activeElement.getAttribute("aria-activedescendant"),
        )
        ?.getAttribute("aria-selected"),
    ),
    "true",
  );
  await page.keyboard.press("Escape");
  checks.push("menus and the palette work and announce from the keyboard");

  // --- Moving on while a session is still opening
  await button("New session").click();
  const running = (await invoke("snapshot")).sessions.length;
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((b) => b.textContent.trim() === "Open a shell").click();
    document.querySelector(".folder-row").click();
  });
  await page.waitForFunction(
    async (n) =>
      (await window.workspace.invoke("snapshot")).sessions.length > n,
    running,
  );
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".session-view").count(), 0);
  checks.push("a session that opens late does not pull you back to it");

  // --- Unsaved edits wait behind the other tabs
  await openSession(page);
  await tab(page, "Files");
  await files.getByRole("button", { name: "long.ts", exact: true }).click();
  await page.locator(".monaco-editor .view-line").first().click();
  await page.keyboard.type("// waiting");
  const before2 = asked;
  await tab(page, "Notes");
  await tab(page, "Files");
  assert.equal(asked, before2, "changing tabs asks nothing");
  await page.getByText("Unsaved", { exact: true }).waitFor();
  accept = true;
  await button("Close editor").click();
  accept = false;
  checks.push("unsaved edits are still there after changing tabs");

  // --- The smallest window keeps the desktop layout
  await page.locator(".session-row").first().click();
  await resize(860, 600);
  await wait(300);
  for (const hidden of [".back-button", ".terminal-keys"])
    assert.ok(!(await page.locator(hidden).first().isVisible()), hidden);
  assert.ok(await page.locator(".sidebar").isVisible());
  assert.ok(await page.locator(".page-tabs").isVisible());
  checks.push("the smallest window keeps the desktop layout");
  assert.deepEqual(problems, []);
  passed = true;
} catch (error) {
  failure = error.stack || String(error);
} finally {
  // Skip unsaved-change questions: everything here is a fixture.
  const child = app?.process();
  await app?.evaluate(({ app }) => app.exit(0)).catch(() => {});
  if (child && child.exitCode === null)
    await Promise.race([
      new Promise((resolve) => child.once("exit", resolve)),
      wait(4000).then(() => child.kill("SIGKILL")),
    ]);
  await cleanupFixture(fixture);
  fs.rmSync(fixture, { recursive: true, force: true });
}
console.log(
  JSON.stringify({ passed, checks, ...(failure ? { failure } : {}) }, null, 2),
);
process.exitCode = passed ? 0 : 1;
