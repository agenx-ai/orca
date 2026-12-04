import {
  DESCRIBED_TAB_LABEL_WIDTH_CLASSES,
  TAB_LABEL_WIDTH_CLASSES
} from '../strip/tab-width-rules'

// With a folder suffix the name sizes to its text and the suffix gives up its width first, but
// keeps a few characters so same-named tabs stay distinguishable. The suffix truncates from the
// left (rtl box, isolated ltr text) because its last folders are the ones that differ.
const TAB_LABEL_DESCRIPTION_CLASSES =
  'min-w-8 grow shrink-[1000] truncate text-left text-[11px] text-muted-foreground'

/** An editor tab's name, followed by the parent-folder suffix that tells same-named tabs apart. */
export function EditorFileTabLabel({
  description,
  className,
  style,
  onDoubleClick,
  children
}: {
  description?: string
  className: string
  style?: React.CSSProperties
  onDoubleClick: (event: React.MouseEvent<HTMLSpanElement>) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <span
        className={`${description ? DESCRIBED_TAB_LABEL_WIDTH_CLASSES : TAB_LABEL_WIDTH_CLASSES}${className}`}
        style={style}
        onDoubleClick={onDoubleClick}
      >
        {children}
      </span>
      {description ? (
        <span className={TAB_LABEL_DESCRIPTION_CLASSES} dir="rtl">
          <bdi>{description}</bdi>
        </span>
      ) : null}
    </>
  )
}
