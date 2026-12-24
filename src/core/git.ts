import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { run, runStream } from "./process.js";
export interface StatusFile {
  path: string;
  index: string;
  working: string;
  originalPath?: string;
}
export function gitPath(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.includes("\0") ||
    path.isAbsolute(value) ||
    value.split("/").includes("..")
  )
    throw new Error("Invalid Git path");
  return value;
}
/** Filter commands that Git LFS and git-crypt write into a repository's config. */
const KNOWN_FILTERS = [
  /^git-lfs (clean -- %f|smudge( --skip)? -- %f|filter-process( --skip)?)$/,
  /^"?git-crypt"? (clean|smudge)( --key-name=[\w-]+)?$/,
];
/**
 * Reading a folder can run programs: a repository's own configuration may give
 * a `filter` a command that Git starts while it compares files. The app reads
 * status by itself when a folder opens, so filters defined by the repository
 * (not by the user's own Git configuration) are switched off for reads, except
 * the well-known ones. Staging and committing, which the user asks for, keep
 * the repository's configuration.
 */
async function readOnlyFilters(root: string): Promise<string[]> {
  let output: string;
  try {
    output = await run(
      "git",
      [
        "config",
        "--show-scope",
        "--null",
        "--get-regexp",
        "^filter\\..*\\.(clean|smudge|process)$",
      ],
      root,
    );
  } catch (error: any) {
    // Exit code 1: no filter is configured anywhere.
    if (error.code === 1) return [];
    throw error;
  }
  const off = new Set<string>();
  const fields = output.split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [name = "", ...value] = fields[i + 1]!.split("\n");
    if (!["local", "worktree"].includes(fields[i]!)) continue;
    if (KNOWN_FILTERS.some((known) => known.test(value.join("\n")))) continue;
    const filter = name.replace(/\.[^.]*$/, "");
    // `-c` splits at the first "=", so such a name could not be switched off.
    if (/[=\n]/.test(filter))
      throw new Error(
        "This repository's Git settings define a filter the app will not run. Review its changes in a terminal instead.",
      );
    off.add(filter);
  }
  return [...off].flatMap((filter) =>
    ["clean=", "smudge=", "process=", "required=false"].flatMap((setting) => [
      "-c",
      `${filter}.${setting}`,
    ]),
  );
}
export async function gitStatus(root: string, includeIgnored = false) {
  const filters = await readOnlyFilters(root);
  const files: StatusFile[] = [];
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let rename: StatusFile | undefined;
  await runStream(
    "git",
    [
      ...filters,
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      ...(includeIgnored ? ["--ignored=matching"] : []),
    ],
    root,
    (chunk) => {
      pending += decoder.write(chunk);
      let end: number;
      while ((end = pending.indexOf("\0")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        if (rename) {
          rename.originalPath = line;
          rename = undefined;
          continue;
        }
        if (!line) continue;
        const file = {
          index: line[0]!,
          working: line[1]!,
          path: line.slice(3),
        };
        files.push(file);
        if (files.length > 200_000)
          throw new Error(
            "Git status exceeds 200,000 files. Add generated folders to .gitignore and refresh.",
          );
        if (/[RC]/.test(file.index) || /[RC]/.test(file.working)) rename = file;
      }
      if (pending.length > 1024 * 1024)
        throw new Error("Invalid Git status record");
    },
  );
  if (pending || rename || decoder.end())
    throw new Error("Incomplete Git status output");
  return {
    branch: (await run("git", ["branch", "--show-current"], root)).trim(),
    files,
  };
}
async function expandedPaths(root: string, paths: string[]) {
  const status = await gitStatus(root);
  return [
    ...new Set(
      paths.flatMap((p) => {
        const f = status.files.find((f) => f.path === p);
        return f?.originalPath ? [p, f.originalPath] : [p];
      }),
    ),
  ];
}
export async function gitDiff(
  root: string,
  requested: unknown,
  staged: unknown,
) {
  if (staged !== undefined && typeof staged !== "boolean")
    throw new Error("Invalid staged flag");
  const selected = requested === undefined ? undefined : gitPath(requested);
  const filters = await readOnlyFilters(root);
  if (selected && !staged) {
    const info = (await gitStatus(root)).files.find((f) => f.path === selected);
    if (info?.index === "?") {
      const target = path.resolve(root, selected);
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink())
        return {
          diff: `diff --git a/${selected} b/${selected}\nnew file mode 120000\n+${fs.readlinkSync(target)}\n`,
        };
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024)
        throw new Error(
          "Untracked file exceeds diff limit or is not a regular file",
        );
      try {
        return {
          diff: await run(
            "git",
            [
              ...filters,
              "diff",
              "--no-index",
              "--no-ext-diff",
              "--no-textconv",
              "--",
              "/dev/null",
              target,
            ],
            root,
          ),
        };
      } catch (error: any) {
        if (error.code === 1 && typeof error.stdout === "string")
          return { diff: error.stdout };
        throw error;
      }
    }
  }
  const paths = selected ? await expandedPaths(root, [selected]) : [];
  return {
    diff: await run(
      "git",
      [
        ...filters,
        "--literal-pathspecs",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        ...(staged ? ["--cached"] : []),
        "--",
        ...paths,
      ],
      root,
    ),
  };
}
export async function gitIndex(
  root: string,
  requested: unknown,
  stage: boolean,
) {
  if (!Array.isArray(requested) || !requested.length)
    throw new Error("Invalid Git paths");
  const paths = requested.map(gitPath);
  const expanded = stage ? paths : await expandedPaths(root, paths);
  if (stage)
    return {
      output: await run(
        "git",
        ["--literal-pathspecs", "add", "--", ...expanded],
        root,
      ),
    };
  let hasHead = true;
  try {
    await run("git", ["rev-parse", "--verify", "HEAD"], root);
  } catch {
    hasHead = false;
  }
  return {
    output: await run(
      "git",
      hasHead
        ? ["--literal-pathspecs", "restore", "--staged", "--", ...expanded]
        : ["--literal-pathspecs", "rm", "--cached", "-r", "--", ...expanded],
      root,
    ),
  };
}
