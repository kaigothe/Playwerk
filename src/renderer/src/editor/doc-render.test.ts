import { describe, expect, it, vi } from 'vitest'
import { renderDocMarkdown } from './doc-render'

const render = (markdown: string, open = vi.fn()) => {
  const root = renderDocMarkdown(markdown, open)
  const holder = document.createElement('div')
  holder.append(root)
  return { holder, open }
}

describe('a documentation block as rendered text', () => {
  it('formats Markdown', () => {
    const { holder } = render('# Port\nThe **web** server, see `80`.\n\n- one\n- two')
    expect(holder.querySelector('h1')?.textContent).toBe('Port')
    expect(holder.querySelector('strong')?.textContent).toBe('web')
    expect(holder.querySelector('code')?.textContent).toBe('80')
    expect(holder.querySelectorAll('li')).toHaveLength(2)
  })

  it('lets nothing of the author run: no scripts, no HTML of its own, no images, no other links', () => {
    const { holder } = render(
      [
        '<script>window.__pwned = true</script>',
        '<img src=x onerror="window.__pwned=true">',
        '<div onclick="window.__pwned=true" style="x">raw html</div>',
        '[click](javascript:window.__pwned=true)',
        '![pic](https://example.com/a.png)',
      ].join('\n\n'),
    )
    const root = holder.firstElementChild!
    expect(root.querySelector('script, img, div, [onclick], [onerror], [style]')).toBeNull()
    expect(holder.innerHTML).not.toContain('javascript:')
    expect(holder.querySelector('a[href]')).toBeNull()
  })

  it('opens an https link through the app, and never by navigating', () => {
    const { holder, open } = render('[the docs](https://example.com/docs)')
    const link = holder.querySelector('a')!
    expect(link.getAttribute('href')).toBeNull()
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith('https://example.com/docs')
  })
})
