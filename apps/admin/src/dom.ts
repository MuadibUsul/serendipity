export interface ElementOptions {
  readonly className?: string;
  readonly id?: string;
  readonly text?: string;
  readonly hidden?: boolean;
  readonly attrs?: Readonly<Record<string, string>>;
}

export type ChildNodeInput = Node | string | null | undefined | false;

const FORBIDDEN_ATTR_PREFIX = /^on/i;

/**
 * Safe DOM element builder: uses `createElement` + `textContent` / `createTextNode`
 * only (never `innerHTML`), and refuses inline `style` or `on*` event attributes
 * so all rendered UI remains immune to DOM XSS and strict-CSP compliant.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options?: ElementOptions,
  children?: readonly ChildNodeInput[],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options !== undefined) {
    if (options.className !== undefined && options.className !== "") {
      node.className = options.className;
    }
    if (options.id !== undefined && options.id !== "") {
      node.id = options.id;
    }
    if (options.text !== undefined) {
      node.textContent = options.text;
    }
    if (options.hidden === true) {
      node.hidden = true;
    }
    if (options.attrs !== undefined) {
      for (const [key, val] of Object.entries(options.attrs)) {
        const lower = key.toLowerCase();
        if (lower === "style" || FORBIDDEN_ATTR_PREFIX.test(lower)) {
          throw new Error(`Forbidden inline attribute "${key}" in strict-CSP DOM builder.`);
        }
        node.setAttribute(key, val);
      }
    }
  }
  if (children !== undefined) {
    appendChildren(node, children);
  }
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl(
  tag: string,
  attrs?: Readonly<Record<string, string>>,
  children?: readonly (SVGElement | null | undefined)[],
): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs !== undefined) {
    for (const [key, val] of Object.entries(attrs)) {
      const lower = key.toLowerCase();
      if (lower === "style" || FORBIDDEN_ATTR_PREFIX.test(lower)) {
        throw new Error(`Forbidden inline attribute "${key}" in strict-CSP SVG builder.`);
      }
      node.setAttribute(key, val);
    }
  }
  if (children !== undefined) {
    for (const child of children) {
      if (child !== null && child !== undefined) {
        node.appendChild(child);
      }
    }
  }
  return node;
}

export function appendChildren(parent: HTMLElement, children: readonly ChildNodeInput[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string") {
      parent.appendChild(document.createTextNode(child));
    } else {
      parent.appendChild(child);
    }
  }
}

export function replaceContent(parent: HTMLElement, children: readonly ChildNodeInput[]): void {
  parent.replaceChildren();
  appendChildren(parent, children);
}
