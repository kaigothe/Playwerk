/*
 * Monaco writes CSS as text into <style> elements (the colours of the theme, the sizes of widgets).
 * The Content-Security-Policy forbids that (style-src without 'unsafe-inline'): only CSS that
 * comes from the app's own files or through the CSSOM is allowed.
 *
 * This makes the text go through the CSSOM: when something sets `textContent` of a <style>
 * element, the CSS is put into a constructable stylesheet and adopted by the document, which
 * the CSP does not restrict, and which styles the page exactly as the element would. A
 * MutationObserver keeps the sheets in step with the elements being added and removed.
 *
 * It is installed before Monaco loads, and only in the production build: the development server
 * injects its own <style> tags and its CSP allows them.
 */

let installed = false

const texts = new WeakMap<HTMLStyleElement, string>()
const sheets = new WeakMap<HTMLStyleElement, CSSStyleSheet>()

function supported(): boolean {
  return (
    typeof CSSStyleSheet !== 'undefined' &&
    'replaceSync' in CSSStyleSheet.prototype &&
    'adoptedStyleSheets' in document
  )
}

/** Makes the document use the sheet of an element while it is in the page, and not otherwise. */
function sync(element: HTMLStyleElement): void {
  const sheet = sheets.get(element)
  if (!sheet) return
  const adopted = document.adoptedStyleSheets
  const present = adopted.includes(sheet)
  if (element.isConnected && !present) document.adoptedStyleSheets = [...adopted, sheet]
  else if (!element.isConnected && present) {
    document.adoptedStyleSheets = adopted.filter((candidate) => candidate !== sheet)
  }
}

function styleElementsIn(node: Node): HTMLStyleElement[] {
  if (node instanceof HTMLStyleElement) return [node]
  return node instanceof Element ? [...node.querySelectorAll('style')] : []
}

export function installStyleShim(): void {
  if (installed || !supported()) return
  installed = true

  const nodeDescriptor = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')
  if (!nodeDescriptor?.get || !nodeDescriptor.set) return
  const readOriginal = nodeDescriptor.get

  Object.defineProperty(HTMLStyleElement.prototype, 'textContent', {
    configurable: true,
    get(this: HTMLStyleElement): string | null {
      return texts.get(this) ?? readOriginal.call(this)
    },
    set(this: HTMLStyleElement, value: string | null) {
      const text = value ?? ''
      texts.set(this, text)
      let sheet = sheets.get(this)
      if (!sheet) {
        sheet = new CSSStyleSheet()
        sheets.set(this, sheet)
      }
      sheet.replaceSync(text)
      sync(this)
    },
  })

  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) styleElementsIn(node).forEach(sync)
      for (const node of record.removedNodes) styleElementsIn(node).forEach(sync)
    }
  }).observe(document, { childList: true, subtree: true })
}
