import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

/** Copies a commit's hash, message, or URL and reports it by `label`. */
export async function copyCommitText(text: string, label: string): Promise<void> {
  try {
    await window.api.ui.writeClipboardText(text)
    toast.success(
      translate('auto.components.right.sidebar.SourceControl.bf5082de46', '{{value0}} copied', {
        value0: label
      })
    )
  } catch {
    toast.error(
      translate(
        'auto.components.right.sidebar.SourceControl.c06193ef57',
        'Failed to copy {{value0}}',
        { value0: label.toLowerCase() }
      )
    )
  }
}
