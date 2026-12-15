/** Keep the same artwork when the note moves in the grid or opens in another view. */
export function NoteCover({ id }: { id: string }) {
  return <span className="notes-cover" data-art={id.charCodeAt(0) % 5} aria-hidden="true" />
}
