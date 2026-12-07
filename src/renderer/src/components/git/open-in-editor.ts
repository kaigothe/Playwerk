import { useEditorStore } from '@renderer/stores/editor-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'

/** Opens a file of the project in the editor and goes there. */
export function openInEditor(path: string): void {
  void useEditorStore.getState().openFile(path)
  useNavigationStore.getState().setSection('editor')
}
