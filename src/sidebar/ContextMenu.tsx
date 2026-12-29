import { ParentComponent } from 'solid-js'

export interface MenuPosition { x: number; y: number }

interface MenuProps {
  position: MenuPosition
  onClose: () => void
}

// Clicks in the menu don't reach the row it belongs to, which would open the note or start a rename
export const ContextMenu: ParentComponent<MenuProps> = (props) => (
  <div onClick={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()}>
    <div class="context-menu-backdrop" onClick={props.onClose} />
    <div
      class="context-menu"
      style={{ '--x': `${props.position.x}px`, '--y': `${props.position.y}px` }}
      onKeyDown={(e) => { if (e.key === 'Escape') props.onClose() }}
    >
      {props.children}
    </div>
  </div>
)

// Opens a row's menu where there is no right-click. Styles show it on touch screens only.
export function MenuButton(props: { label: string; onOpen: (position: MenuPosition) => void }) {
  return (
    <button
      class="menu-button"
      aria-label={props.label}
      onClick={(e) => {
        e.stopPropagation()
        const { left, bottom } = e.currentTarget.getBoundingClientRect()
        props.onOpen({ x: left, y: bottom })
      }}
      onDblClick={(e) => e.stopPropagation()}
    >⋯</button>
  )
}
