import type { ComponentProps } from 'react'
import { ContextMenu as Primitive } from 'radix-ui'
import { cn } from '@renderer/lib/utils'

/*
 * A context menu on Radix. Like the dialog it runs with `modal={false}`: the modal mode of Radix
 * injects an inline <style> element for the scroll lock, which our Content-Security-Policy blocks.
 */

function ContextMenu(props: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root modal={false} {...props} />
}

const ContextMenuTrigger = Primitive.Trigger

function ContextMenuContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        className={cn(
          'z-50 min-w-48 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md outline-none',
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  )
}

function ContextMenuItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      className={cn(
        'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground',
        className,
      )}
      {...props}
    />
  )
}

function ContextMenuSeparator({ className, ...props }: ComponentProps<typeof Primitive.Separator>) {
  return <Primitive.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />
}

export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
}
