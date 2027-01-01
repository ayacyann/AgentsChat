export type CodeTokenKind = "plain" | "comment" | "string" | "number" | "keyword" | "type";

export type CodeToken = {
  kind: CodeTokenKind;
  value: string;
};

const KEYWORDS = new Set([
  // JS/TS
  "async", "await", "break", "case", "catch", "class", "const", "continue", "default",
  "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for",
  "from", "function", "if", "implements", "import", "in", "instanceof", "interface",
  "let", "new", "null", "of", "private", "protected", "public", "readonly", "return",
  "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof",
  "undefined", "var", "void", "while", "with", "yield",
  // Rust
  "as", "crate", "dyn", "fn", "impl", "loop", "match", "mod", "move", "mut", "pub",
  "ref", "self", "Self", "struct", "trait", "unsafe", "use", "where", "Some", "None", "Ok", "Err",
  // Python
  "and", "def", "elif", "except", "False", "global", "is", "lambda", "nonlocal", "not",
  "or", "pass", "raise", "True", "None",
  // SQL / Shell
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "UPDATE", "DELETE", "CREATE", "TABLE",
  "JOIN", "ORDER", "BY", "GROUP", "LIMIT", "VALUES", "SET", "AND", "OR", "NOT", "NULL",
  "select", "where", "insert", "update", "create", "table", "fi", "then", "done", "esac",
]);

const SUPPORTED = new Set([
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "javascript", "typescript",
  "rs", "rust", "py", "python", "json", "css", "scss", "html", "xml",
  "sh", "bash", "zsh", "powershell", "ps1", "sql", "toml", "yaml", "yml",
]);

const TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

export function supportsHighlight(lang: string): boolean {
  return SUPPORTED.has(lang.toLowerCase());
}

export function tokenizeCode(code: string, lang: string): CodeToken[] {
  const normalized = lang.toLowerCase();
  if (!supportsHighlight(normalized) || code.length > 80_000) {
    return [{ kind: "plain", value: code }];
  }
  const allowHashComment =
    normalized === "py" ||
    normalized === "python" ||
    normalized === "sh" ||
    normalized === "bash" ||
    normalized === "zsh" ||
    normalized === "powershell" ||
    normalized === "ps1" ||
    normalized === "toml" ||
    normalized === "yaml" ||
    normalized === "yml";

  const tokens: CodeToken[] = [];
  let cursor = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(code)) !== null) {
    if (match.index > cursor) {
      tokens.push({ kind: "plain", value: code.slice(cursor, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("//") || raw.startsWith("/*")) {
      tokens.push({ kind: "comment", value: raw });
    } else if (raw.startsWith("#")) {
      tokens.push({ kind: allowHashComment ? "comment" : "plain", value: raw });
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith("`")) {
      tokens.push({ kind: "string", value: raw });
    } else if (/^\d/.test(raw)) {
      tokens.push({ kind: "number", value: raw });
    } else if (KEYWORDS.has(raw)) {
      tokens.push({ kind: "keyword", value: raw });
    } else if (/^[A-Z][A-Za-z0-9_]+$/.test(raw)) {
      tokens.push({ kind: "type", value: raw });
    } else {
      tokens.push({ kind: "plain", value: raw });
    }
    cursor = match.index + raw.length;
  }
  if (cursor < code.length) {
    tokens.push({ kind: "plain", value: code.slice(cursor) });
  }
  return tokens;
}
