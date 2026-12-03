import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { installStyleShim } from './style-shim'

/*
 * jsdom has no constructable stylesheets, so a minimal stand-in is used: it records what is
 * written into a sheet. What matters is that setting a style element's text goes into an adopted
 * sheet and not into the element, and that the sheet follows the element in and out of the page.
 */
class FakeSheet {
  text = ''
  replaceSync(text: string) {
    this.text = text
  }
}

beforeAll(() => {
  ;(globalThis as unknown as { CSSStyleSheet: unknown }).CSSStyleSheet = FakeSheet
  Object.defineProperty(document, 'adoptedStyleSheets', {
    value: [],
    writable: true,
    configurable: true,
  })
  installStyleShim()
})

const adopted = () => document.adoptedStyleSheets as unknown as FakeSheet[]
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(async () => {
  document.head.innerHTML = ''
  await tick()
})

describe('installStyleShim', () => {
  it('keeps the text out of the element and puts it into an adopted sheet', async () => {
    const style = document.createElement('style')
    style.textContent = '.a { color: red }'
    document.head.appendChild(style)
    await tick()

    expect(style.childNodes).toHaveLength(0)
    expect(adopted().map((sheet) => sheet.text)).toEqual(['.a { color: red }'])
  })

  it('reads back what was set', () => {
    const style = document.createElement('style')
    style.textContent = '.b { top: 1px }'
    expect(style.textContent).toBe('.b { top: 1px }')
  })

  it('changes the same sheet when the text is set again', async () => {
    const style = document.createElement('style')
    style.textContent = '.a { color: red }'
    document.head.appendChild(style)
    await tick()
    style.textContent = '.a { color: blue }'
    expect(adopted().map((sheet) => sheet.text)).toEqual(['.a { color: blue }'])
  })

  it('drops the sheet when the element leaves the page', async () => {
    const style = document.createElement('style')
    style.textContent = '.a {}'
    document.head.appendChild(style)
    await tick()
    expect(adopted()).toHaveLength(1)

    style.remove()
    await tick()
    expect(adopted()).toHaveLength(0)
  })

  it('also follows an element that is part of a container added or removed as a whole', async () => {
    const widget = document.createElement('div')
    const style = document.createElement('style')
    style.textContent = '.w {}'
    widget.appendChild(style)
    document.body.appendChild(widget)
    await tick()
    expect(adopted()).toHaveLength(1)

    widget.remove()
    await tick()
    expect(adopted()).toHaveLength(0)
  })

  it('does not touch the text of other elements', () => {
    const div = document.createElement('div')
    div.textContent = 'hello'
    expect(div.textContent).toBe('hello')
    expect(div.childNodes).toHaveLength(1)
  })

  it('can be installed twice without harm', () => {
    expect(() => installStyleShim()).not.toThrow()
  })
})
