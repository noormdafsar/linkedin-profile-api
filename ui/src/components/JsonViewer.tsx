import { useMemo, useState } from 'react';

/**
 * Syntax-highlighted JSON.
 *
 * Tokenising with a regex over the serialised string, rather than walking the
 * object, keeps key order and formatting exactly as `JSON.stringify` produced
 * it — what the reader sees is byte-for-byte what the API returned, which is
 * the whole point of showing raw output next to the rendered view.
 */
function highlight(json: string): string {
  return json
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(
      /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
      (match) => {
        if (/^"/.test(match)) {
          return /:$/.test(match)
            ? `<span class="text-brand-700">${match}</span>`
            : `<span class="text-emerald-700">${match}</span>`;
        }
        if (/true|false/.test(match)) return `<span class="text-purple-700">${match}</span>`;
        if (/null/.test(match)) return `<span class="text-slate-400">${match}</span>`;
        return `<span class="text-orange-600">${match}</span>`;
      }
    );
}

export function JsonViewer({ value, filename }: { value: unknown; filename: string }) {
  const [copied, setCopied] = useState(false);

  const json = useMemo(() => JSON.stringify(value, null, 2), [value]);
  const html = useMemo(() => highlight(json), [json]);
  const lineCount = useMemo(() => json.split('\n').length, [json]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard access can be denied (insecure context, permissions).
      // The text is selectable on screen, so this is not worth an error state.
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
        <div className="flex items-center gap-2 font-mono text-xs text-slate-400">
          <span className="text-slate-500">{filename}</span>
          <span className="text-slate-600">·</span>
          <span>{lineCount} lines</span>
          <span className="text-slate-600">·</span>
          <span>{(new Blob([json]).size / 1024).toFixed(1)} KB</span>
        </div>

        <button
          type="button"
          onClick={copy}
          className="rounded-md border border-white/15 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-white/10"
        >
          {copied ? 'Copied' : 'Copy JSON'}
        </button>
      </div>

      <pre className="max-h-[32rem] overflow-auto p-4 text-xs leading-relaxed">
        <code
          className="font-mono text-slate-300"
          // Input is our own JSON.stringify output, HTML-escaped above before
          // any markup is added, so there is no untrusted markup path here.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </pre>
    </div>
  );
}
