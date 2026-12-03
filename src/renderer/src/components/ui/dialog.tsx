import type { ComponentProps } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { cn } from '@renderer/lib/utils'

/*
 * shadcn/ui Dialog on Radix, with two deviations for our Content-Security-Policy:
 *
 * Radix's modal mode (react-remove-scroll) injects an inline <style> element, which
 * `style-src 'self'` blocks. So the dialog runs with `modal={false}` and draws its own overlay;
 * the page behind it is made inert by the caller (`inert` on the app root), which gives the
 * same behaviour as a modal: no focus, no clicks, hidden from screen readers.
 */

function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root modal={false} {...props} />
}
const DialogTitle = DialogPrimitive.Title
const DialogDescription = DialogPrimitive.Description

function DialogContent({
  className,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <div className="fixed inset-0 z-50 bg-black/60" aria-hidden />
      <DialogPrimitive.Content
        // The dialog is not modal (see above), so nothing keeps the focus inside. When the focus
        // moves elsewhere by itself (the editor finishing its start), the dialog must stay: it
        // is closed by its buttons and by Escape, not by a change of focus.
        onFocusOutside={(event) => event.preventDefault()}
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none',
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-wrap justify-end gap-2', className)} {...props} />
}

export { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle }
