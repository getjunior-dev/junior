/**
 * A small YAML subset: maps, lists, flow `[a, b]` / `{ a: 1 }`, quoted or bare
 * scalars, `#` comments. Values stay strings; the schema converts them. Read
 * strictly by rules, learnings and repo contracts. Pure and browser-safe.
 */

export type YamlValue = string | YamlValue[] | { [key: string]: YamlValue }

type Line = { n: number; indent: number; text: string }

export class YamlError extends Error {}

const KEY_RE = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/

/** A quote opens a quoted scalar only where a value starts. The apostrophe in `it's` is just text. */
const opensQuote = (s: string, i: number): boolean => i === 0 || /[\s:,[{]/.test(s[i - 1])

/** Drop a trailing ` # comment` that sits outside quotes. */
function stripComment(s: string): string {
  let quote: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) quote = null
    } else if ((c === '"' || c === "'") && opensQuote(s, i)) quote = c
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd()
  }
  return s
}

export function parseYaml(src: string, firstLine = 1): YamlValue {
  const lines: Line[] = []
  src.split(/\r?\n/).forEach((raw, i) => {
    if (/^\s*\t/.test(raw)) throw new YamlError(`line ${i + firstLine}: indent with spaces, not tabs`)
    const text = stripComment(raw.trim())
    if (text) lines.push({ n: i + firstLine, indent: raw.length - raw.trimStart().length, text })
  })
  if (!lines.length) return {}
  const [value, next] = block(lines, 0, lines[0].indent)
  if (next < lines.length) throw new YamlError(`line ${lines[next].n}: unexpected indentation`)
  return value
}

const isItem = (l: Line) => l.text === '-' || l.text.startsWith('- ')

function block(lines: Line[], i: number, indent: number): [YamlValue, number] {
  return isItem(lines[i]) ? list(lines, i, indent) : map(lines, i, indent)
}

function map(lines: Line[], i: number, indent: number): [YamlValue, number] {
  const out: { [key: string]: YamlValue } = {}
  while (i < lines.length && lines[i].indent === indent && !isItem(lines[i])) {
    const l = lines[i]
    const m = KEY_RE.exec(l.text)
    if (!m) throw new YamlError(`line ${l.n}: expected "key: value"`)
    const key = m[1]
    if (key in out) throw new YamlError(`line ${l.n}: "${key}" appears twice`)
    i++
    if (m[2] !== undefined && m[2] !== '') out[key] = inline(m[2], l.n)
    else if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && isItem(lines[i])))) {
      ;[out[key], i] = block(lines, i, lines[i].indent)
    } else out[key] = ''
  }
  if (i < lines.length && lines[i].indent > indent) throw new YamlError(`line ${lines[i].n}: unexpected indentation`)
  return [out, i]
}

function list(lines: Line[], i: number, indent: number): [YamlValue, number] {
  const out: YamlValue[] = []
  while (i < lines.length && lines[i].indent === indent && isItem(lines[i])) {
    const l = lines[i]
    const content = l.text === '-' ? '' : l.text.slice(2).trimStart()
    if (!content) {
      i++
      if (i < lines.length && lines[i].indent > indent) {
        let v: YamlValue
        ;[v, i] = block(lines, i, lines[i].indent)
        out.push(v)
      } else out.push('')
    } else if (KEY_RE.test(content) && !/^["'[{]/.test(content)) {
      // `- id: build` starts a map whose keys line up with "id".
      const at = indent + (l.text.length - content.length)
      lines[i] = { n: l.n, indent: at, text: content }
      let v: YamlValue
      ;[v, i] = map(lines, i, at)
      out.push(v)
    } else {
      out.push(inline(content, l.n))
      i++
    }
  }
  return [out, i]
}

/** Split a flow collection's inside on top-level commas. */
function splitFlow(inner: string, n: number): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let cur = ''
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (quote) {
      if (c === '\\' && quote === '"') {
        cur += c + (inner[++i] ?? '')
        continue
      }
      if (c === quote) quote = null
    } else if ((c === '"' || c === "'") && opensQuote(inner, i)) quote = c
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) {
      parts.push(cur.trim())
      cur = ''
      continue
    }
    cur += c
  }
  if (quote || depth !== 0) throw new YamlError(`line ${n}: unclosed ${quote ? 'quote' : 'bracket'}`)
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function inline(raw: string, n: number): YamlValue {
  const s = raw.trim()
  if (s.startsWith('[')) {
    if (!s.endsWith(']')) throw new YamlError(`line ${n}: unclosed [`)
    return splitFlow(s.slice(1, -1), n).map((p) => inline(p, n))
  }
  if (s.startsWith('{')) {
    if (!s.endsWith('}')) throw new YamlError(`line ${n}: unclosed {`)
    const out: { [key: string]: YamlValue } = {}
    for (const p of splitFlow(s.slice(1, -1), n)) {
      const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(p)
      if (!m) throw new YamlError(`line ${n}: expected "key: value" in { }`)
      if (m[1] in out) throw new YamlError(`line ${n}: "${m[1]}" appears twice`)
      out[m[1]] = inline(m[2], n)
    }
    return out
  }
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n')
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'")
  return s
}

// File → recipe, strictly: an unknown key or a broken rule is an error, so a
