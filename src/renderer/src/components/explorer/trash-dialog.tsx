import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { useExplorerStore } from '@renderer/stores/explorer-store'

/** Asks before something goes to the trash. It can be restored there, so this is only a safeguard against a slip. */
export function TrashDialog({ path, onClose }: { path: string | undefined; onClose: () => void }) {
  const { t } = useTranslation()
  const trash = useExplorerStore((state) => state.trash)
  const name = path?.split('/').pop() ?? ''

  return (
    <Dialog open={path !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="trash-dialog">
        <DialogTitle className="font-display text-lg">
          {t('explorer.dialog.trashTitle')}
        </DialogTitle>
        <DialogDescription>{t('explorer.dialog.trashText', { name })}</DialogDescription>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('explorer.dialog.cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (path !== undefined) void trash(path).then(onClose)
            }}
          >
            {t('explorer.dialog.trashAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
