// Minimal namespace-aware XML reader for BPMN files. Pure, no DOM.

import { decodeEntities } from "./entities";

export interface XmlElement {
  /** Tag name with any namespace prefix removed (`bpmn:task` → `task`). */
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    const name = match[1] ?? "";
    if (name.length === 0) continue;
    attrs[name] = decodeEntities(match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function localName(raw: string): string {
  const colon = raw.indexOf(":");
  return colon === -1 ? raw : raw.slice(colon + 1);
}

function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start + 1; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export class XmlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XmlParseError";
  }
}

/** Parses a well-formed XML document and returns its root element. Throws XmlParseError on garbage. */
export function parseXml(xml: string): XmlElement {
  const source = xml.replace(/^\ufeff/, "");
  const root: XmlElement = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  let i = 0;
  let sawElement = false;

  while (i < source.length) {
    const lt = source.indexOf("<", i);
    if (lt === -1) {
      appendText(stack, source.slice(i));
      break;
    }
    if (lt > i) appendText(stack, source.slice(i, lt));
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      i = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt + 9);
      if (end === -1) throw new XmlParseError("Unterminated CDATA section");
      const current = stack[stack.length - 1];
      if (current) current.text += source.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (source.startsWith("<!", lt)) {
      // DOCTYPE (possibly with an internal subset in brackets).
      let depth = 0;
      let end = -1;
      for (let j = lt + 2; j < source.length; j += 1) {
        const ch = source[j];
        if (ch === "[") depth += 1;
        else if (ch === "]") depth -= 1;
        else if (ch === ">" && depth <= 0) {
          end = j;
          break;
        }
      }
      if (end === -1) throw new XmlParseError("Unterminated declaration");
      i = end + 1;
      continue;
    }
    const gt = findTagEnd(source, lt);
    if (gt === -1) throw new XmlParseError("Unterminated tag");
    const inner = source.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (inner.length === 0) continue;

    if (inner.startsWith("/")) {
      const name = localName(inner.slice(1).trim());
      const top = stack[stack.length - 1];
      if (stack.length <= 1 || top?.name !== name) {
        throw new XmlParseError(top === undefined ? "Unexpected closing tag" : `Mismatched closing tag </${name}>`);
      }
      stack.pop();
      continue;
    }

    const selfClosing = /\/\s*$/.test(inner);
    const content = selfClosing ? inner.replace(/\/\s*$/, "") : inner;
    const nameMatch = /^([^\s/>]+)/.exec(content);
    if (!nameMatch?.[1]) continue;
    const element: XmlElement = {
      name: localName(nameMatch[1]),
      attrs: parseAttrs(content.slice(nameMatch[1].length)),
      children: [],
      text: "",
    };
    const parent = stack[stack.length - 1];
    if (!parent) throw new XmlParseError("Malformed document");
    parent.children.push(element);
    sawElement = true;
    if (!selfClosing) stack.push(element);
  }

  if (!sawElement) throw new XmlParseError("No XML elements found");
  if (stack.length !== 1) throw new XmlParseError(`Unclosed element <${stack[stack.length - 1]?.name}>`);
  const first = root.children[0];
  if (!first) throw new XmlParseError("No XML elements found");
  return first;
}

function appendText(stack: XmlElement[], chunk: string): void {
  if (chunk.length === 0) return;
  const current = stack[stack.length - 1];
  if (current) current.text += decodeEntities(chunk);
}

export function childrenNamed(parent: XmlElement, ...names: string[]): XmlElement[] {
  return parent.children.filter((child) => names.includes(child.name));
}

export function firstChild(parent: XmlElement, ...names: string[]): XmlElement | null {
  for (const child of parent.children) if (names.includes(child.name)) return child;
  return null;
}

/** Depth-first walk over the whole tree. */
export function walk(root: XmlElement, visit: (element: XmlElement) => void): void {
  visit(root);
  for (const child of root.children) walk(child, visit);
}

export function attrNumber(element: XmlElement, name: string): number | null {
  const raw = element.attrs[name];
  if (raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}
