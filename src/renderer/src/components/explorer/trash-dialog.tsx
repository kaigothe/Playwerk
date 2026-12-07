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
export function TrashDialog({
  paths,
  onClose,
}: {
  paths: string[] | undefined
  onClose: () => void
}) {
  const { t } = useTranslation()
  const trashMany = useExplorerStore((state) => state.trashMany)
  const name = paths?.[0]?.split('/').pop() ?? ''

  return (
    <Dialog open={paths !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="trash-dialog">
        <DialogTitle className="font-display text-lg">
          {t('explorer.dialog.trashTitle')}
        </DialogTitle>
        <DialogDescription>
          {paths && paths.length > 1
            ? t('explorer.dialog.trashTextMany', { count: paths.length })
            : t('explorer.dialog.trashText', { name })}
        </DialogDescription>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('explorer.dialog.cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (paths !== undefined) void trashMany(paths).then(onClose)
            }}
          >
            {t('explorer.dialog.trashAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
