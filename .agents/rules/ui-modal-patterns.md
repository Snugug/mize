# Modal Patterns (Mize)

- Reuse Mize's shared `ModalModeRail` + `modal-shell.css` for tabbed modals rather than inventing separate tab layouts or nesting bordered cards inside tab panels.
- Keep existing modal panes intact unless a layout change is explicitly requested.
- Only include a modal footer when it holds a real group of footer actions (for example `Cancel` alongside a primary commit button like `Import` or `Save`). Never add a footer whose only control is a lone `Close` / `Cancel` button when the dialog header already provides a close button.
