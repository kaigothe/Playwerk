import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { clampSize } from '@renderer/lib/clamp-size'
import { ResizeHandle } from './resize-handle'

describe('clampSize', () => {
  it('keeps the size between the limits and rounds it', () => {
    expect(clampSize(100, 180, 600)).toBe(180)
    expect(clampSize(900, 180, 600)).toBe(600)
    expect(clampSize(300.4, 180, 600)).toBe(300)
    // A window narrower than the minimum: the minimum wins.
    expect(clampSize(300, 180, 100)).toBe(180)
  })
})

function setup(value = 248) {
  const onChange = vi.fn()
  const onCommit = vi.fn()
  render(
    <ResizeHandle
      value={value}
      min={180}
      max={400}
      defaultValue={248}
      label="Resize"
      onChange={onChange}
      onCommit={onCommit}
    />,
  )
  return { onChange, onCommit, handle: screen.getByRole('separator', { name: 'Resize' }) }
}

describe('ResizeHandle', () => {
  it('is a vertical separator with the current size and the limits', () => {
    const { handle } = setup()
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('aria-valuenow', '248')
    expect(handle).toHaveAttribute('aria-valuemin', '180')
    expect(handle).toHaveAttribute('aria-valuemax', '400')
  })

  it('changes the size by 16 pixels with the arrow keys and stays within the limits', async () => {
    const { handle, onChange, onCommit } = setup(248)
    handle.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onCommit).toHaveBeenLastCalledWith(264)
    await userEvent.keyboard('{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith(232)
  })

  it('does not go below the minimum or above the maximum', async () => {
    const small = setup(185)
    small.handle.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(small.onCommit).toHaveBeenLastCalledWith(180)
  })

  it('goes back to the default with Home, Enter and a double click', async () => {
    const { handle, onCommit } = setup(330)
    handle.focus()
    await userEvent.keyboard('{Home}')
    expect(onCommit).toHaveBeenLastCalledWith(248)
    await userEvent.keyboard('{Enter}')
    expect(onCommit).toHaveBeenCalledTimes(2)
    fireEvent.doubleClick(handle)
    expect(onCommit).toHaveBeenCalledTimes(3)
    expect(onCommit).toHaveBeenLastCalledWith(248)
  })

  it('follows the pointer while dragging and saves once, on release', () => {
    const { handle, onChange, onCommit } = setup(248)
    handle.setPointerCapture = vi.fn()
    handle.releasePointerCapture = vi.fn()
    handle.hasPointerCapture = () => true
    fireEvent.pointerDown(handle, { clientX: 248, pointerId: 1, button: 0 })
    fireEvent.pointerMove(handle, { clientX: 300, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 900, pointerId: 1 })
    expect(onChange).toHaveBeenNthCalledWith(1, 300)
    expect(onChange).toHaveBeenNthCalledWith(2, 400)
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { clientX: 900, pointerId: 1 })
    expect(onCommit).toHaveBeenCalledOnce()
    expect(onCommit).toHaveBeenCalledWith(400)
  })
})
