import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { useEditorStore } from '@renderer/stores/editor-store'

/** Asked when a tab with unsaved changes is closed: save, discard, or keep editing. */
export function CloseDialog() {
  const { t } = useTranslation()
  const closing = useEditorStore((state) => state.closing)
  const tab = useEditorStore((state) =>
    state.tabs.find((candidate) => candidate.id === state.closing),
  )
  const save = useEditorStore((state) => state.save)
  const closeTab = useEditorStore((state) => state.closeTab)
  const cancelClose = useEditorStore((state) => state.cancelClose)

  return (
    <Dialog open={closing !== undefined} onOpenChange={(open) => !open && cancelClose()}>
      <DialogContent data-testid="close-dialog">
        <DialogTitle className="font-display text-lg">{t('editor.closeDialog.title')}</DialogTitle>
        <DialogDescription>
          {t('editor.closeDialog.text', { name: tab?.name ?? '' })}
        </DialogDescription>
        <DialogFooter>
          <Button variant="ghost" onClick={cancelClose}>
            {t('editor.closeDialog.cancel')}
          </Button>
          <Button variant="outline" onClick={() => closing !== undefined && closeTab(closing)}>
            {t('editor.closeDialog.discard')}
          </Button>
          <Button
            onClick={() => {
              if (closing === undefined) return
              // Only close when the save worked; otherwise the tab stays and shows why.
              void save(closing).then((saved) => saved && closeTab(closing))
              cancelClose()
            }}
          >
            {t('editor.closeDialog.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
