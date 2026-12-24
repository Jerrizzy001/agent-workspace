import { useRef } from "react";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import CssWorker from "monaco-editor/language/css/css.worker.js?worker";
import { useAppearance } from "./appearance";
self.MonacoEnvironment = {
  // Each language service needs its own worker; the plain editor worker
  // answers their requests with errors.
  getWorker(_id: string, label: string) {
    if (label === "typescript" || label === "javascript")
      return new TypeScriptWorker();
    if (label === "json") return new JsonWorker();
    if (["css", "scss", "less"].includes(label)) return new CssWorker();
    return new EditorWorker();
  },
};
loader.config({ monaco });
// One file is open at a time, so its imports can't be resolved: check syntax
// only, instead of underlining every import.
for (const defaults of [
  monaco.typescript.typescriptDefaults,
  monaco.typescript.javascriptDefaults,
])
  defaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSuggestionDiagnostics: true,
  });
// Monaco has no patch language: colour whole lines by their first character.
monaco.languages.register({ id: "diff" });
monaco.languages.setMonarchTokensProvider("diff", {
  tokenizer: {
    root: [
      [
        /^(diff |index |--- |\+\+\+ |new file|deleted file|old mode|new mode|similarity|rename |copy |Binary ).*$/,
        "diff.meta",
      ],
      [/^@@.*$/, "diff.hunk"],
      [/^\+.*$/, "diff.added"],
      [/^-.*$/, "diff.removed"],
      [/^.*$/, ""],
    ],
  },
});
// Match the app's own surfaces (tokens.css).
monaco.editor.defineTheme("workspace-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "diff.added", foreground: "7ee787" },
    { token: "diff.removed", foreground: "ff9492" },
    { token: "diff.hunk", foreground: "79c0ff" },
    { token: "diff.meta", foreground: "a8a8a8" },
  ],
  colors: {
    "editor.background": "#1e1e1e",
    "editor.lineHighlightBackground": "#262626",
    "editor.lineHighlightBorder": "#26262600",
    "editorLineNumber.foreground": "#6e6e6e",
    "editorLineNumber.activeForeground": "#a8a8a8",
    "editorGutter.background": "#1e1e1e",
    "editor.selectionBackground": "#3f638b",
    "editorCursor.foreground": "#e6e6e6",
    "editorWidget.background": "#2c2c2c",
    "editorWidget.border": "#4a4a4a",
    "scrollbarSlider.background": "#4a4a4a80",
    "scrollbarSlider.hoverBackground": "#5a5a5a",
  },
});
monaco.editor.defineTheme("workspace-light", {
  base: "vs",
  inherit: true,
  rules: [
    { token: "diff.added", foreground: "116329" },
    { token: "diff.removed", foreground: "a40e26" },
    { token: "diff.hunk", foreground: "0550ae" },
    { token: "diff.meta", foreground: "5f5f5f" },
  ],
  colors: {
    "editor.background": "#ffffff",
    "editor.lineHighlightBackground": "#f5f5f5",
    "editor.lineHighlightBorder": "#f5f5f500",
    "editorLineNumber.foreground": "#8a8a8a",
    "editorLineNumber.activeForeground": "#1d1d1f",
    "editor.selectionBackground": "#b3d7ff",
    "editorCursor.foreground": "#1d1d1f",
  },
});
export default function CodeEditor({
  content,
  path,
  readOnly,
  onChange,
  onSave,
}: {
  content: string;
  path: string;
  readOnly: boolean;
  onChange: (v: string) => void;
  onSave?: () => void;
}) {
  const { resolved } = useAppearance();
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const extension = path.split(".").pop();
  const language =
    extension === "diff"
      ? "diff"
      : ["ts", "tsx"].includes(extension || "")
        ? "typescript"
        : ["js", "jsx"].includes(extension || "")
          ? "javascript"
          : extension === "json"
            ? "json"
            : extension === "md"
              ? "markdown"
              : extension === "css"
                ? "css"
                : "plaintext";
  return (
    <Editor
      onMount={(editor) => {
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () =>
          saveRef.current?.(),
        );
      }}
      height="100%"
      theme={resolved === "light" ? "workspace-light" : "workspace-dark"}
      language={language}
      key={path + String(readOnly)}
      path={path}
      defaultValue={content}
      value={readOnly ? content : undefined}
      onChange={(v) => onChange(v || "")}
      options={{
        readOnly,
        minimap: { enabled: false },
        fontSize: 13,
        fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace',
        padding: { top: 16 },
        scrollBeyondLastLine: false,
        automaticLayout: true,
      }}
    />
  );
}
