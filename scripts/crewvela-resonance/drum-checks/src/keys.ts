export function onKey(event: KeyboardEvent, play: () => void) {
  if (event.code !== "Space") return
  event.preventDefault()
  if (event.repeat) return
  play()
}

export function bind(button: HTMLButtonElement, play: () => void) {
  const keydown = (event: KeyboardEvent) => onKey(event, play)
  button.addEventListener("keydown", keydown)
  button.addEventListener("click", play)
  return () => {
    button.removeEventListener("keydown", keydown)
    button.removeEventListener("click", play)
  }
}
