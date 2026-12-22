import hljs from "highlight.js/lib/core";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";

hljs.registerLanguage("json", json);
hljs.registerLanguage("bash", bash);

const MAX_CACHE_ENTRIES = 64;
const highlightCache = new Map<string, string>();

interface CodeBlockProps {
  code: string;
  language?: "json" | "bash";
}

function dedent(str: string): string {
  const lines = str.split("\n");

  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

  if (!lines.length) return "";

  const minIndent = Math.min(
    ...lines
      .filter((line) => line.trim())
      .map((line) => line.match(/^\s*/)?.[0].length ?? 0),
  );

  return lines
    .map((line) => (line.trim() ? "  " + line.slice(minIndent) : ""))
    .join("\n");
}

function highlightCode(code: string, language: "json" | "bash"): string {
  const key = `${language}\0${code}`;
  const cached = highlightCache.get(key);
  if (cached !== undefined) return cached;

  const html = hljs.highlight(dedent(code), { language }).value;
  if (highlightCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = highlightCache.keys().next().value;
    if (oldestKey !== undefined) highlightCache.delete(oldestKey);
  }
  highlightCache.set(key, html);
  return html;
}

export default function CodeBlock({ code, language = "json" }: CodeBlockProps) {
  const html = highlightCode(code, language);

  return (
    <pre className="code">
      <code
        className={`hljs language-${language}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </pre>
  );
}
